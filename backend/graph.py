import os
import re
import html
import urllib.parse
import logging
from datetime import datetime, timedelta
from typing import Optional
import msal
import requests
import pytz
from itsdangerous import URLSafeTimedSerializer, BadSignature, SignatureExpired
from dotenv import dotenv_values, load_dotenv

logger = logging.getLogger("sync_internal.graph")

load_dotenv()

CLIENT_ID = os.getenv("CLIENT_ID")
TENANT_ID = os.getenv("TENANT_ID")
CLIENT_SECRET = os.getenv("CLIENT_SECRET")
AUTHORITY = f"https://login.microsoftonline.com/{TENANT_ID}"
GRAPH_BASE = "https://graph.microsoft.com/v1.0"
HARD_BUSY_STATUSES = {"busy", "oof", "workingelsewhere", "working elsewhere"}
SOFT_BUSY_STATUSES = {"tentative"}
MOCK_EVENT_IDS = {"mock-event-id", "mock-event-id-test"}
WINDOWS_TZ_MAP = {
    "India Standard Time": "Asia/Kolkata",
    "Pacific Standard Time": "America/Los_Angeles",
    "UTC": "UTC",
}

class GraphAPIError(Exception):
    """Raised when a Microsoft Graph call fails and we must not invent calendar data."""
    def __init__(self, message, status_code=None, body=None):
        super().__init__(message)
        self.status_code = status_code
        self.body = body

# Initialize MSAL Confidential Client only when Azure credentials look real
app = None
if CLIENT_ID and TENANT_ID and str(TENANT_ID).lower() not in ("dev", "test", "dummy"):
    try:
        app = msal.ConfidentialClientApplication(
            CLIENT_ID,
            authority=AUTHORITY,
            client_credential=CLIENT_SECRET,
        )
    except Exception as exc:
        logger.warning("MSAL client not initialized: %s", exc)


def get_app_only_token():
    """Gets an access token for the application (not a specific user)"""
    if app is None:
        raise Exception("Microsoft Graph is not configured")
    result = app.acquire_token_silent(["https://graph.microsoft.com/.default"], account=None)
    if not result:
        result = app.acquire_token_for_client(scopes=["https://graph.microsoft.com/.default"])
    
    if "access_token" in result:
        return result["access_token"]
    else:
        raise Exception(f"Failed to get app token: {result.get('error_description')}")

def fetch_organization_members():
    """Fetches all users in the organization using App-Only token"""
    try:
        token = get_app_only_token()
        
        response = requests.get(
            "https://graph.microsoft.com/v1.0/users?$select=id,displayName,mail,jobTitle",
            headers={"Authorization": f"Bearer {token}"},
            timeout=10
        )
        
        if response.status_code == 200:
            return response.json().get("value", [])
        else:
            print(f"Error fetching members: {response.text}")
            return []
    except Exception as e:
        print(f"Graph API Error: {e}")
        return []

def is_live_graph_token(token: str) -> bool:
    """Delegated tokens from real Microsoft login. Test impersonation tokens are not live."""
    if not token or not isinstance(token, str):
        return False
    t = token.strip()
    if not t or t in ("test_mock_token", "bearer_token"):
        return False
    if t.lower().startswith("mock"):
        return False
    # Real Graph tokens are JWTs (three base64 segments) or long opaque strings.
    if t.count(".") < 2 and len(t) < 80:
        return False
    return True


def is_real_graph_event_id(graph_event_id: str) -> bool:
    if not graph_event_id or not isinstance(graph_event_id, str):
        return False
    eid = graph_event_id.strip()
    if not eid or eid in MOCK_EVENT_IDS:
        return False
    # Unit-test placeholders look like AAMkAD-<uuid> and are not Outlook REST ids.
    if re.fullmatch(r"AAMkAD-[0-9a-fA-F-]{36}", eid):
        return False
    return True


def _encode_event_id(graph_event_id: str) -> str:
    return urllib.parse.quote(graph_event_id, safe="")


def _as_graph_utc_datetime(value: str) -> str:
    cleaned = (value or "").replace("Z", "")
    if "+" in cleaned:
        cleaned = cleaned.split("+")[0]
    if "." in cleaned:
        cleaned = cleaned.split(".")[0]
    return cleaned.strip()


def _vip_serializer() -> URLSafeTimedSerializer:
    secret = os.getenv("SESSION_SECRET", "super-secret-key-for-session")
    return URLSafeTimedSerializer(secret, salt="vip-meeting-respond")


def canonical_vip_action(action: str) -> str:
    a = (action or "").strip().lower()
    if a in ("confirm", "approve", "accept"):
        return "confirm"
    if a in ("reject", "decline", "cancel"):
        return "reject"
    return a


def sign_vip_respond_token(meeting_id: int, email: str, action: str) -> str:
    payload = {
        "m": int(meeting_id),
        "e": (email or "").strip().lower(),
        "a": canonical_vip_action(action),
    }
    return _vip_serializer().dumps(payload)


def verify_vip_respond_token(token: str, meeting_id: int, email: str, action: str, max_age: int = 60 * 60 * 24 * 14) -> bool:
    if not token:
        return False
    try:
        data = _vip_serializer().loads(token, max_age=max_age)
        return (
            int(data.get("m")) == int(meeting_id)
            and (data.get("e") or "") == (email or "").strip().lower()
            and (data.get("a") or "") == canonical_vip_action(action)
        )
    except (BadSignature, SignatureExpired, TypeError, ValueError):
        return False


def fetch_user_calendar(user_token: str, days_before: int = 14, days_after: int = 14):
    """Fetches calendar events for a rolling window around today (UTC)."""
    if not is_live_graph_token(user_token):
        return []
    try:
        start = (datetime.utcnow() - timedelta(days=days_before)).strftime("%Y-%m-%dT00:00:00")
        end = (datetime.utcnow() + timedelta(days=days_after)).strftime("%Y-%m-%dT23:59:59")
        url = (
            f"{GRAPH_BASE}/me/calendarView"
            f"?startDateTime={urllib.parse.quote(start)}"
            f"&endDateTime={urllib.parse.quote(end)}"
            f"&$top=100&$select=id,subject,start,end,isCancelled,showAs,attendees,responseStatus"
        )
        headers = {
            "Authorization": f"Bearer {user_token}",
            "Prefer": 'outlook.timezone="UTC"',
        }
        events = []
        while url:
            response = requests.get(url, headers=headers, timeout=15)
            if response.status_code != 200:
                logger.warning(f"Error fetching calendar: {response.status_code} {response.text}")
                if not events:
                    raise GraphAPIError(
                        "Failed to fetch calendar from Microsoft Graph. Re-consent Calendars.ReadWrite if this persists.",
                        status_code=response.status_code,
                        body=response.text,
                    )
                break
            data = response.json()
            events.extend(data.get("value", []))
            url = data.get("@odata.nextLink")
        return events
    except GraphAPIError:
        raise
    except Exception as e:
        logger.error(f"Graph API Error fetching calendar: {e}")
        raise GraphAPIError(f"Failed to fetch calendar from Microsoft Graph: {e}")


def get_graph_event(user_token: str, graph_event_id: str, organizer_email: str = None):
    """
    Fetch one event with the signed-in user's delegated token (GET /me/events/{id}).

    App-only GET /users/{organizer}/events/{id} is not used: this app does not have
    application Calendars.Read, so that path 403s on every poll.

    404/403 here usually means an attendee token + organizer event id — not a cancel.
    """
    if not is_real_graph_event_id(graph_event_id):
        return None
    if not is_live_graph_token(user_token):
        return None
    encoded_id = _encode_event_id(graph_event_id)
    select = "$select=id,subject,start,end,isCancelled,showAs,attendees,responseStatus"
    try:
        response = requests.get(
            f"{GRAPH_BASE}/me/events/{encoded_id}?{select}",
            headers={"Authorization": f"Bearer {user_token}"},
            timeout=15,
        )
    except Exception as e:
        logger.warning(f"Graph GET event exception: {e}")
        return None
    if response.status_code == 200:
        return response.json()
    if response.status_code == 400 and "ErrorInvalidIdMalformed" in (response.text or ""):
        logger.info("Graph GET skipped: stored event id is not a valid Outlook id")
        return None
    if response.status_code not in (403, 404):
        logger.warning(f"Graph GET event failed ({response.status_code}): {response.text}")
    return None


def find_meeting_times(user_token: str, attendees: list, duration: str, protect_lunch: bool):
    """
    Calls Microsoft Graph findMeetingTimes API to find free slots.
    attendees is a list of dicts: [{"email": "...", "is_vip": True/False}]
    """
    if not is_live_graph_token(user_token):
        raise GraphAPIError("No live Microsoft Graph token; cannot look up free/busy.")
    try:
        graph_attendees = []
        for a in attendees:
            graph_attendees.append({
                "type": "required" if a.get("is_vip") else "optional",
                "emailAddress": {
                    "address": a["email"]
                }
            })

        ist = pytz.timezone("Asia/Kolkata")
        now_ist = datetime.now(ist)
        window_end = now_ist + timedelta(days=7)
        payload = {
            "attendees": graph_attendees,
            "meetingDuration": duration,
            "minimumAttendeePercentage": 100,
            "returnSuggestionReasons": True,
            "timeConstraint": {
                "activityDomain": "work",
                "timeslots": [
                    {
                        "start": {
                            "dateTime": now_ist.strftime("%Y-%m-%dT09:00:00"),
                            "timeZone": "India Standard Time"
                        },
                        "end": {
                            "dateTime": window_end.strftime("%Y-%m-%dT18:00:00"),
                            "timeZone": "India Standard Time"
                        }
                    }
                ]
            }
        }

        response = requests.post(
            f"{GRAPH_BASE}/me/findMeetingTimes",
            headers={"Authorization": f"Bearer {user_token}", "Content-Type": "application/json"},
            json=payload,
            timeout=15
        )

        if response.status_code == 200:
            return response.json()
        raise GraphAPIError(
            "Microsoft Graph findMeetingTimes failed. Confirm Calendars.ReadWrite / Calendars.Read.Shared consent.",
            status_code=response.status_code,
            body=response.text,
        )
    except GraphAPIError:
        raise
    except Exception as e:
        raise GraphAPIError(f"Exception in find_meeting_times: {e}")


def create_meeting_event(user_token: str, title: str, start_time: str, end_time: str, attendees: list, reminder_minutes: int = 15, prep_tasks: list = None, show_as: str = "busy"):
    """
    Calls Microsoft Graph POST /me/events to schedule the meeting and generate Teams link.
    show_as: 'busy' for confirmed meetings, 'tentative' for pending VIP holds.
    Never returns a mock event id — callers must treat failure as failure.
    """
    if not is_live_graph_token(user_token):
        raise GraphAPIError("No live Microsoft Graph token; cannot create a Teams meeting.")
    try:
        graph_attendees = [{"emailAddress": {"address": a["email"]}, "type": "required"} for a in attendees]
        body_content = "<h2>Meeting Overview</h2>"
        if prep_tasks and any(pt.get("task") for pt in prep_tasks):
            body_content += "<h3>Assigned Preparation Tasks</h3><ul>"
            for pt in prep_tasks:
                if pt.get("task"):
                    body_content += f"<li><strong>{pt['email']}</strong>: {pt['task']}</li>"
            body_content += "</ul>"

        # Teams still shows Accept/Decline on invites. Only *request* a response when a VIP is present.
        response_requested = any(bool(a.get("is_vip")) for a in (attendees or []))
        payload = {
            "subject": title,
            "start": {"dateTime": _as_graph_utc_datetime(start_time), "timeZone": "UTC"},
            "end": {"dateTime": _as_graph_utc_datetime(end_time), "timeZone": "UTC"},
            "attendees": graph_attendees,
            "isOnlineMeeting": True,
            "onlineMeetingProvider": "teamsForBusiness",
            "isReminderOn": True,
            "reminderMinutesBeforeStart": reminder_minutes,
            "showAs": show_as or "busy",
            "responseRequested": response_requested,
            "body": {
                "contentType": "HTML",
                "content": body_content
            }
        }

        response = requests.post(
            f"{GRAPH_BASE}/me/events",
            headers={"Authorization": f"Bearer {user_token}", "Content-Type": "application/json"},
            json=payload,
            timeout=15
        )

        if response.status_code == 201:
            data = response.json()
            event_id = data.get("id")
            if not is_real_graph_event_id(event_id):
                raise GraphAPIError("Graph created an event without a usable id.")
            return data
        raise GraphAPIError(
            f"Failed to create Teams meeting ({response.status_code}).",
            status_code=response.status_code,
            body=response.text,
        )
    except GraphAPIError:
        raise
    except Exception as e:
        raise GraphAPIError(f"Exception creating event: {e}")


def cancel_graph_event(token: str, organizer_email: str, graph_event_id: str, comment: str = "Cancelled from Sync Hub") -> bool:
    """
    Cancels a Teams/Outlook event. Tries the current user's delegated token first,
    then app-only POST /users/{organizer}/events/{id}/cancel.
    """
    if not is_real_graph_event_id(graph_event_id):
        return False
    encoded_id = _encode_event_id(graph_event_id)
    payload = {"comment": comment or "Cancelled from Sync Hub"}
    json_headers = {"Content-Type": "application/json"}

    if is_live_graph_token(token):
        try:
            response = requests.post(
                f"{GRAPH_BASE}/me/events/{encoded_id}/cancel",
                headers={**json_headers, "Authorization": f"Bearer {token}"},
                json=payload,
                timeout=15,
            )
            if response.status_code in (202, 204):
                return True
            if response.status_code == 404:
                return True
            logger.warning(f"Delegated Graph cancel failed ({response.status_code}): {response.text}")
        except Exception as e:
            logger.warning(f"Delegated Graph cancel exception: {e}")

    if organizer_email:
        try:
            app_token = get_app_only_token()
            response = requests.post(
                f"{GRAPH_BASE}/users/{urllib.parse.quote(organizer_email)}/events/{encoded_id}/cancel",
                headers={**json_headers, "Authorization": f"Bearer {app_token}"},
                json=payload,
                timeout=15,
            )
            if response.status_code in (202, 204, 404):
                return True
            logger.warning(f"App-only Graph cancel failed ({response.status_code}): {response.text}")
        except Exception as e:
            logger.warning(f"App-only Graph cancel exception: {e}")

    # Last resort: delete so the event leaves the calendar if /cancel is blocked.
    delete_urls = []
    if is_live_graph_token(token):
        delete_urls.append((token, f"{GRAPH_BASE}/me/events/{encoded_id}"))
    if organizer_email:
        try:
            app_token = get_app_only_token()
            delete_urls.append((
                app_token,
                f"{GRAPH_BASE}/users/{urllib.parse.quote(organizer_email)}/events/{encoded_id}",
            ))
        except Exception as e:
            logger.warning(f"App-only token for Graph delete failed: {e}")
    for auth_token, url in delete_urls:
        try:
            response = requests.delete(
                url,
                headers={"Authorization": f"Bearer {auth_token}"},
                timeout=15,
            )
            if response.status_code in (202, 204, 404):
                return True
            logger.warning(f"Graph DELETE event failed ({response.status_code}): {response.text}")
        except Exception as e:
            logger.warning(f"Graph DELETE event exception: {e}")

    return False


def patch_graph_event(token: str, organizer_email: str, graph_event_id: str, start_time: str = None, end_time: str = None, show_as: str = None) -> bool:
    """PATCH start/end and/or showAs on an existing Graph event."""
    if not is_real_graph_event_id(graph_event_id):
        return False
    body = {}
    if start_time:
        body["start"] = {"dateTime": _as_graph_utc_datetime(start_time), "timeZone": "UTC"}
    if end_time:
        body["end"] = {"dateTime": _as_graph_utc_datetime(end_time), "timeZone": "UTC"}
    if show_as:
        body["showAs"] = show_as
    if not body:
        return False

    encoded_id = _encode_event_id(graph_event_id)
    json_headers = {"Content-Type": "application/json"}

    def _do_patch(auth_token: str, url: str) -> bool:
        response = requests.patch(
            url,
            headers={**json_headers, "Authorization": f"Bearer {auth_token}"},
            json=body,
            timeout=15,
        )
        if response.status_code in (200, 204):
            return True
        logger.warning(f"Graph PATCH failed ({response.status_code}): {response.text}")
        return False

    if is_live_graph_token(token):
        try:
            if _do_patch(token, f"{GRAPH_BASE}/me/events/{encoded_id}"):
                return True
        except Exception as e:
            logger.warning(f"Delegated Graph PATCH exception: {e}")

    if organizer_email:
        try:
            app_token = get_app_only_token()
            if _do_patch(app_token, f"{GRAPH_BASE}/users/{urllib.parse.quote(organizer_email)}/events/{encoded_id}"):
                return True
        except Exception as e:
            logger.warning(f"App-only Graph PATCH exception: {e}")

    return False

def generate_meeting_approval_html(meeting_id: int, title: str, vip_email: str, base_url: str = None) -> str:
    """
    Generates a valid, well-formed HTML5 email template with actionable approval/rejection links for VIPs.
    Compatible across email clients (Outlook, Gmail, Apple Mail, etc.).
    """
    if not base_url:
        base_url = os.getenv("BACKEND_PUBLIC_URL", os.getenv("BACKEND_URL", "http://localhost:8000")).strip().rstrip("/")
    else:
        base_url = base_url.strip().rstrip("/")

    safe_title = html.escape(title or "Untitled Meeting")
    encoded_email = urllib.parse.quote(vip_email or "")
    confirm_token = urllib.parse.quote(sign_vip_respond_token(meeting_id, vip_email, "confirm"), safe="")
    reject_token = urllib.parse.quote(sign_vip_respond_token(meeting_id, vip_email, "reject"), safe="")

    confirm_url = f"{base_url}/api/meetings/{meeting_id}/respond?email={encoded_email}&action=confirm&token={confirm_token}"
    reject_url = f"{base_url}/api/meetings/{meeting_id}/respond?email={encoded_email}&action=reject&token={reject_token}"
    safe_confirm_url = html.escape(confirm_url)
    safe_reject_url = html.escape(reject_url)

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>VIP Meeting Approval: {safe_title}</title>
</head>
<body style="margin: 0; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; color: #1e293b; line-height: 1.6;">
    <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; padding: 32px; border: 1px solid #e2e8f0; border-radius: 16px; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.05);">
        <div style="margin-bottom: 24px;">
            <span style="display: inline-block; padding: 4px 12px; background-color: #ffedd5; color: #c2410c; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; border-radius: 9999px;">
                Action Required · VIP Approval
            </span>
        </div>
        <h1 style="margin: 0 0 16px 0; font-size: 24px; font-weight: 800; color: #0f172a; line-height: 1.3;">
            VIP Meeting Request: {safe_title}
        </h1>
        <p style="margin: 0 0 16px 0; font-size: 15px; color: #475569;">
            Hello,
        </p>
        <p style="margin: 0 0 24px 0; font-size: 15px; color: #475569;">
            You have been requested as a VIP attendee for the meeting <strong>{safe_title}</strong>. Please confirm your attendance or decline this meeting request below:
        </p>
        <table role="presentation" border="0" cellpadding="0" cellspacing="0" style="margin: 32px 0;">
            <tr>
                <td style="padding-right: 12px;">
                    <a href="{safe_confirm_url}" style="display: inline-block; background-color: #16a34a; color: #ffffff; padding: 14px 28px; text-decoration: none; border-radius: 8px; font-weight: 700; font-size: 14px; text-align: center;">
                        Confirm Meeting
                    </a>
                </td>
                <td>
                    <a href="{safe_reject_url}" style="display: inline-block; background-color: #dc2626; color: #ffffff; padding: 14px 28px; text-decoration: none; border-radius: 8px; font-weight: 700; font-size: 14px; text-align: center;">
                        Reject Meeting
                    </a>
                </td>
            </tr>
        </table>
        <div style="border-top: 1px solid #e2e8f0; margin-top: 32px; padding-top: 20px;">
            <p style="margin: 0; font-size: 12px; color: #94a3b8;">
                This is an automated notification from the Sync Internal Hub. If you cannot click the buttons above, copy and paste this link to confirm: <br>
                <a href="{safe_confirm_url}" style="color: #2563eb; word-break: break-all;">{safe_confirm_url}</a>
            </p>
        </div>
    </div>
</body>
</html>"""

def send_vip_confirmation_email(user_token: str, vip_email: str, meeting_id: int, title: str):
    """
    Sends a custom HTML email to VIPs requesting confirmation for the meeting.
    Uses Microsoft Graph /me/sendMail API.
    """
    try:
        html_content = generate_meeting_approval_html(meeting_id, title, vip_email)
        logger.info(f"Generated VIP approval email for meeting_id={meeting_id}, vip_email='{vip_email}', title='{title}'")
        
        payload = {
            "message": {
                "subject": f"Action Required: Confirm your attendance for {title}",
                "body": {
                    "contentType": "HTML",
                    "content": html_content
                },
                "toRecipients": [
                    {
                        "emailAddress": {
                            "address": vip_email
                        }
                    }
                ]
            },
            "saveToSentItems": "true"
        }
        
        response = requests.post(
            "https://graph.microsoft.com/v1.0/me/sendMail",
            headers={"Authorization": f"Bearer {user_token}", "Content-Type": "application/json"},
            json=payload,
            timeout=10
        )
        
        if response.status_code == 202:
            logger.info(f"Successfully sent VIP confirmation email to {vip_email} for meeting {meeting_id}")
        else:
            logger.warning(f"Graph API returned status {response.status_code} sending VIP email: {response.text}")
            
    except Exception as e:
        logger.error(f"Exception in send_vip_confirmation_email for {vip_email}, meeting {meeting_id}: {e}")


ALLOWED_TEST_EMAILS = {"intern3@example.org", "events@example.org", "event@example.org"}
CAMPAIGN_EMAIL_TEST_MODE = os.getenv("CAMPAIGN_EMAIL_TEST_MODE", "false").lower() in ("true", "1", "yes")


def classify_graph_failure(status_code: int, body: str) -> dict:
    """One sentence for the screen, plus whether this mailbox should pause."""
    low = (body or "").lower()
    if status_code == 429 or "incomingbytes" in low or "applicationthrottled" in low:
        return {
            "pause": "throttle",
            "error": "This mailbox uploaded too much file data in 5 minutes. Sync will continue when there is room.",
        }
    if "invalidauthenticationtoken" in low or "invalid token" in low or "token lifetime" in low:
        return {
            "pause": "signin",
            "error": "Microsoft signed this mailbox out. That person needs to sign in again. Unsent people stay in the queue.",
        }
    if status_code in (401, 403) and ("mail.send" in low or "erroraccessdenied" in low or "accessdenied" in low):
        return {
            "pause": "permission",
            "error": "This Microsoft login is not allowed to send mail for the app.",
        }
    if status_code in (401, 403):
        return {
            "pause": "signin",
            "error": "Microsoft signed this mailbox out. That person needs to sign in again. Unsent people stay in the queue.",
        }
    return {
        "pause": None,
        "error": "Microsoft did not accept this message. It was not sent.",
    }


def send_campaign_outreach_email(
    to_email: Optional[str] = None,
    recipient_email: Optional[str] = None,
    lead_name: str = "Lead",
    organization: str = "",
    subject: str = "",
    html_content: Optional[str] = None,
    body_html: Optional[str] = None,
    user_token: Optional[str] = None,
    token: Optional[str] = None,
    sender_email: Optional[str] = None,
    power_automate_url: Optional[str] = None,
    test_recipient: Optional[str] = None,
    attachment_name: Optional[str] = None,
    attachment_base64: Optional[str] = None,
    attachment_content_type: Optional[str] = None,
    extra_attachments: Optional[list] = None,
    body_content_type: Optional[str] = None,
    require_user_mailbox: bool = False,
) -> dict:
    """
    Sends an outreach email for Step 2 or Step 4 of the campaign pipeline.
    Supports attachments, custom body, subject, survey links, and Power Automate / Graph API.

    SAFETY LOCK:
    When CAMPAIGN_EMAIL_TEST_MODE is active (default in testing), the recipient is locked strictly
    to internal test inboxes (intern3@example.org / events@example.org).
    No external contacts are emailed.
    """
    def _graph_attachments():
        items = []
        if attachment_name and attachment_base64:
            items.append({
                "@odata.type": "#microsoft.graph.fileAttachment",
                "name": attachment_name,
                "contentType": attachment_content_type or "application/octet-stream",
                "contentBytes": attachment_base64,
            })
        for item in extra_attachments or []:
            if not item.get("contentBytes") and not item.get("content_bytes"):
                continue
            row = {
                "@odata.type": "#microsoft.graph.fileAttachment",
                "name": item.get("name") or "file",
                "contentType": item.get("contentType") or item.get("content_type") or "application/octet-stream",
                "contentBytes": item.get("contentBytes") or item.get("content_bytes"),
            }
            if item.get("isInline") or item.get("is_inline"):
                row["isInline"] = True
                row["contentId"] = item.get("contentId") or item.get("content_id") or row["name"]
            items.append(row)
        return items

    actual_recipient = (to_email or recipient_email or "intern3@example.org").strip()
    effective_html = html_content or body_html or ""
    graph_body_type = "Text" if str(body_content_type or "").lower() == "text" else "HTML"
    effective_token = user_token or token
    is_test_redirected = False

    _mode = dotenv_values(os.path.join(os.path.dirname(__file__), ".env")).get("CAMPAIGN_EMAIL_TEST_MODE")
    if str(_mode or "false").lower() in ("true", "1", "yes"):
        target = (test_recipient or "intern3@example.org").strip().lower()
        if target not in ALLOWED_TEST_EMAILS:
            target = "intern3@example.org"
        actual_recipient = target
        is_test_redirected = True
        logger.info(
            f"[TEST SAFETY LOCK] Outreach email for '{lead_name}' ({to_email or recipient_email}) redirected to internal test inbox '{actual_recipient}'"
        )

    # 1. Power Automate Flow Webhook (Uses internal Office 365 Outlook connector)
    if power_automate_url and power_automate_url.strip():
        url = power_automate_url.strip()
        host = (urllib.parse.urlparse(url).hostname or "").lower()
        allowed_host = host.endswith(".logic.azure.com") or host.endswith(".powerplatform.com") or host.endswith(".flow.microsoft.com") or host.endswith(".powerautomate.com")
        if urllib.parse.urlparse(url).scheme != "https" or not allowed_host:
            return {
                "status": "failed",
                "method": "power_automate",
                "error": "The Power Automate address must be an https Microsoft flow URL.",
                "actual_recipient": actual_recipient,
            }
        payload = {
            "to": actual_recipient,
            "recipient_email": actual_recipient,
            "simulated_for": to_email or recipient_email,
            "lead_name": lead_name,
            "organization": organization,
            "subject": subject,
            "body": effective_html,
            "html_content": effective_html,
            "body_format": "text" if graph_body_type == "Text" else "html",
            "timestamp": datetime.utcnow().isoformat(),
        }
        graph_files = _graph_attachments()
        if graph_files:
            payload["attachments"] = [
                {
                    "name": item["name"],
                    "content_type": item["contentType"],
                    "content_bytes": item["contentBytes"],
                    "is_inline": bool(item.get("isInline")),
                    "content_id": item.get("contentId") or "",
                }
                for item in graph_files
            ]

        try:
            resp = requests.post(url, json=payload, timeout=15)
            if resp.status_code in (200, 201, 202):
                logger.info(f"[PowerAutomate] Sent email to {actual_recipient} for {lead_name} (HTTP {resp.status_code})")
                return {
                    "status": "success",
                    "method": "power_automate",
                    "actual_recipient": actual_recipient,
                    "test_redirected": is_test_redirected,
                    "attachment_sent": bool(attachment_name and attachment_base64),
                    "attachment_name": attachment_name,
                    "http_status": resp.status_code,
                }
            else:
                logger.warning(f"[PowerAutomate] Returned {resp.status_code}: {resp.text[:200]}")
                return {
                    "status": "failed",
                    "method": "power_automate",
                    "error": f"HTTP {resp.status_code}: {resp.text[:200]}",
                    "actual_recipient": actual_recipient,
                }
        except Exception as e:
            logger.error(f"[PowerAutomate] Webhook error: {e}")
            return {
                "status": "failed",
                "method": "power_automate",
                "error": str(e),
                "actual_recipient": actual_recipient,
            }

    # 2. Microsoft Graph Direct API (/me/sendMail with delegated user token)
    if effective_token and is_live_graph_token(effective_token):
        msg_obj = {
            "subject": subject,
            "body": {"contentType": graph_body_type, "content": effective_html},
            "toRecipients": [{"emailAddress": {"address": actual_recipient}}],
        }
        graph_files = _graph_attachments()
        if graph_files:
            msg_obj["attachments"] = graph_files
        payload = {
            "message": msg_obj,
            "saveToSentItems": "true",
        }
        try:
            resp = requests.post(
                "https://graph.microsoft.com/v1.0/me/sendMail",
                headers={"Authorization": f"Bearer {effective_token}", "Content-Type": "application/json"},
                json=payload,
                timeout=60,
            )
            if resp.status_code in (200, 202):
                logger.info(f"[Graph /me/sendMail] Successfully sent to {actual_recipient}")
                return {
                    "status": "success",
                    "method": "microsoft_graph_me",
                    "actual_recipient": actual_recipient,
                    "test_redirected": is_test_redirected,
                    "attachment_sent": bool(graph_files),
                    "attachment_name": attachment_name or (graph_files[0]["name"] if graph_files else None),
                }
            detail = (resp.text or "")[:300]
            logger.warning(f"[Graph /me/sendMail] Status {resp.status_code}: {detail}")
            plain = classify_graph_failure(resp.status_code, detail)
            return {
                "status": "failed",
                "method": "microsoft_graph_me",
                "actual_recipient": actual_recipient,
                "test_redirected": is_test_redirected,
                "error": plain["error"],
                "pause": plain["pause"],
                "detail": detail,
            }
        except Exception as e:
            logger.error(f"[Graph /me/sendMail] Exception: {e}")
            return {
                "status": "failed",
                "method": "microsoft_graph_me",
                "actual_recipient": actual_recipient,
                "test_redirected": is_test_redirected,
                "error": f"Microsoft Graph send failed: {e}",
            }

    if effective_token and not is_live_graph_token(effective_token):
        return {
            "status": "failed",
            "method": "microsoft_graph_me",
            "actual_recipient": actual_recipient,
            "test_redirected": is_test_redirected,
            "pause": "signin" if require_user_mailbox else None,
            "error": "Microsoft signed this mailbox out. That person needs to sign in again. Unsent people stay in the queue."
            if require_user_mailbox
            else "Sign in with your Microsoft account before sending. This session has no mailbox token, so Graph cannot send the mail.",
        }

    if require_user_mailbox:
        return {
            "status": "failed",
            "method": "microsoft_graph_me",
            "actual_recipient": actual_recipient,
            "test_redirected": is_test_redirected,
            "pause": "signin",
            "error": "Microsoft signed this mailbox out. That person needs to sign in again. Unsent people stay in the queue.",
        }

    # 3. Microsoft Graph App-Only Token (/users/{sender}/sendMail)
    try:
        app_token = get_app_only_token()
        from_box = sender_email or "events@example.org"
        msg_obj = {
            "subject": subject,
            "body": {"contentType": graph_body_type, "content": effective_html},
            "toRecipients": [{"emailAddress": {"address": actual_recipient}}],
        }
        graph_files = _graph_attachments()
        if graph_files:
            msg_obj["attachments"] = graph_files
        payload = {
            "message": msg_obj,
            "saveToSentItems": "true",
        }
        resp = requests.post(
            f"https://graph.microsoft.com/v1.0/users/{from_box}/sendMail",
            headers={"Authorization": f"Bearer {app_token}", "Content-Type": "application/json"},
            json=payload,
            timeout=12,
        )
        if resp.status_code in (200, 202):
            logger.info(f"[Graph App Token] Successfully sent from {from_box} to {actual_recipient}")
            return {
                "status": "success",
                "method": "microsoft_graph_app",
                "sender": from_box,
                "actual_recipient": actual_recipient,
                "test_redirected": is_test_redirected,
                "attachment_sent": bool(attachment_name and attachment_base64),
                "attachment_name": attachment_name,
            }
        else:
            detail = (resp.text or "")[:300]
            logger.warning(f"[Graph App Token] SendMail status {resp.status_code} as {from_box}: {detail[:200]}")
            plain = classify_graph_failure(resp.status_code, detail)
            return {
                "status": "failed",
                "method": "microsoft_graph_app",
                "sender": from_box,
                "actual_recipient": actual_recipient,
                "test_redirected": is_test_redirected,
                "error": plain["error"],
                "pause": plain["pause"],
                "detail": detail,
            }
    except Exception as e:
        logger.error(f"[Graph App Token] Exception: {e}")
        return {
            "status": "failed",
            "method": "microsoft_graph_app",
            "actual_recipient": actual_recipient,
            "test_redirected": is_test_redirected,
            "error": str(e),
        }

def _parse_graph_datetime(dt_obj):
    """Parse Graph dateTimeTimeZone into a UTC-aware datetime."""
    if not dt_obj:
        return None
    raw = (dt_obj.get("dateTime") or "").replace("Z", "")
    if "+" in raw:
        raw = raw.split("+")[0]
    if "." in raw:
        raw = raw.split(".")[0]
    if not raw:
        return None
    try:
        naive = datetime.strptime(raw[:19], "%Y-%m-%dT%H:%M:%S")
    except ValueError:
        try:
            naive = datetime.fromisoformat(raw)
            if naive.tzinfo:
                return naive.astimezone(pytz.utc)
        except ValueError:
            return None
    tz_name = dt_obj.get("timeZone") or "UTC"
    iana = WINDOWS_TZ_MAP.get(tz_name, tz_name)
    try:
        tz = pytz.timezone(iana) if iana != "UTC" else pytz.utc
    except Exception:
        tz = pytz.utc
    if tz == pytz.utc:
        return pytz.utc.localize(naive)
    return tz.localize(naive).astimezone(pytz.utc)


def _to_utc_aware(value):
    if value is None or value == "":
        return None
    if isinstance(value, str):
        raw = value.replace("Z", "+00:00")
        try:
            parsed = datetime.fromisoformat(raw)
        except ValueError:
            return None
        value = parsed
    if value.tzinfo is None:
        return pytz.utc.localize(value)
    return value.astimezone(pytz.utc)


def fetch_graph_schedule(user_token: str, schedules: list, date: str):
    """
    POST /me/calendar/getSchedule for organizer + attendees on the selected IST day.
    Returns a list of {start, end, soft, reason} UTC-aware blocks.
    Tentative / not-yet-accepted holds are tagged soft=True so they stay bookable.
    """
    if not is_live_graph_token(user_token):
        return []
    emails = []
    seen = set()
    for s in schedules:
        if not s:
            continue
        e = s.strip().lower()
        if e and e not in seen:
            seen.add(e)
            emails.append(e)
    if not emails:
        return []

    payload = {
        "schedules": emails,
        "startTime": {"dateTime": f"{date}T00:00:00", "timeZone": "India Standard Time"},
        "endTime": {"dateTime": f"{date}T23:59:59", "timeZone": "India Standard Time"},
        "availabilityViewInterval": 30,
    }
    response = requests.post(
        f"{GRAPH_BASE}/me/calendar/getSchedule",
        headers={"Authorization": f"Bearer {user_token}", "Content-Type": "application/json"},
        json=payload,
        timeout=15,
    )
    if response.status_code != 200:
        raise GraphAPIError(
            "Microsoft Graph getSchedule failed. Grant Calendars.Read.Shared and re-consent, or check the access token.",
            status_code=response.status_code,
            body=response.text,
        )

    busy = []
    for schedule in response.json().get("value", []):
        for item in schedule.get("scheduleItems") or []:
            status = (item.get("status") or item.get("showAs") or "").strip().lower()
            start = _parse_graph_datetime(item.get("start"))
            end = _parse_graph_datetime(item.get("end"))
            if not start or not end:
                continue
            if status in SOFT_BUSY_STATUSES:
                busy.append({
                    "start": start,
                    "end": end,
                    "soft": True,
                    "reason": "Tentative hold on Microsoft calendar — conflict can happen",
                })
            elif status in HARD_BUSY_STATUSES:
                busy.append({"start": start, "end": end, "soft": False})
        availability = schedule.get("availabilityView") or ""
        if availability and not schedule.get("scheduleItems"):
            ist = pytz.timezone("Asia/Kolkata")
            try:
                day = datetime.strptime(date, "%Y-%m-%d")
            except ValueError:
                continue
            cursor = ist.localize(datetime(day.year, day.month, day.day, 0, 0))
            for ch in availability:
                slot_end = cursor + timedelta(minutes=30)
                # Graph availabilityView: 0 free, 1 tentative, 2 busy, 3 oof, 4 working elsewhere
                if ch == "1":
                    busy.append({
                        "start": cursor.astimezone(pytz.utc),
                        "end": slot_end.astimezone(pytz.utc),
                        "soft": True,
                        "reason": "Tentative hold on Microsoft calendar — conflict can happen",
                    })
                elif ch in ("2", "3", "4"):
                    busy.append({
                        "start": cursor.astimezone(pytz.utc),
                        "end": slot_end.astimezone(pytz.utc),
                        "soft": False,
                    })
                cursor = slot_end
    return busy


def calculate_custom_meeting_times(user_token: str, attendees: list, duration: str, protect_lunch: bool, date: str, time: str, mode: str, pending_meetings: list, organizer_email: str = ""):
    """
    IST work-hours engine: Graph getSchedule + SQLite busy merge.
    Hard-busy slots are omitted. Pending / tentative holds stay in the list with
    softConflict=True so the organizer can still book, with a conflict warning.
    pending_meetings: list of {start, end, title?, soft?} ISO strings.
    """
    ist = pytz.timezone("Asia/Kolkata")

    duration_mins = 60
    if duration == "PT30M":
        duration_mins = 30
    elif duration == "PT2H":
        duration_mins = 120

    try:
        base_date_ist = datetime.strptime(date, "%Y-%m-%d")
    except ValueError:
        base_date_ist = datetime.now(ist)

    start_of_day = ist.localize(datetime(base_date_ist.year, base_date_ist.month, base_date_ist.day, 9, 0))
    end_of_day = ist.localize(datetime(base_date_ist.year, base_date_ist.month, base_date_ist.day, 18, 0))

    preferred_time_ist = None
    if time:
        try:
            h, m = map(int, time.split(":"))
            preferred_time_ist = ist.localize(datetime(base_date_ist.year, base_date_ist.month, base_date_ist.day, h, m))
        except ValueError:
            pass

    candidates = []
    current = start_of_day
    while current + timedelta(minutes=duration_mins) <= end_of_day:
        slot_end = current + timedelta(minutes=duration_mins)

        if protect_lunch:
            lunch_start = ist.localize(datetime(base_date_ist.year, base_date_ist.month, base_date_ist.day, 12, 0))
            lunch_end = ist.localize(datetime(base_date_ist.year, base_date_ist.month, base_date_ist.day, 13, 0))
            if current < lunch_end and slot_end > lunch_start:
                current += timedelta(minutes=30)
                continue

        if preferred_time_ist:
            if mode == "exact" and current != preferred_time_ist:
                current += timedelta(minutes=30)
                continue
            if mode == "after" and current < preferred_time_ist:
                current += timedelta(minutes=30)
                continue
            if mode == "before" and current > preferred_time_ist:
                current += timedelta(minutes=30)
                continue

        candidates.append({"start": current, "end": slot_end})
        current += timedelta(minutes=30)

    if mode == "nearest" and preferred_time_ist:
        candidates.sort(key=lambda x: abs((x["start"] - preferred_time_ist).total_seconds()))

    schedules = []
    if organizer_email:
        schedules.append(organizer_email)
    for a in attendees or []:
        if a.get("email"):
            schedules.append(a["email"])

    hard_blocked = []
    soft_blocks = []
    if is_live_graph_token(user_token):
        for block in fetch_graph_schedule(user_token, schedules, date):
            if block.get("soft"):
                soft_blocks.append({
                    "start": block["start"],
                    "end": block["end"],
                    "reason": block.get("reason") or "Tentative hold — conflict can happen",
                })
            else:
                hard_blocked.append({"start": block["start"], "end": block["end"]})

    for p in pending_meetings or []:
        p_start = _to_utc_aware(p.get("start"))
        p_end = _to_utc_aware(p.get("end"))
        if not p_start or not p_end:
            continue
        title = p.get("title") or "meeting"
        if p.get("soft"):
            soft_blocks.append({
                "start": p_start,
                "end": p_end,
                "reason": f"Pending (not yet accepted): {title} — conflict can happen",
            })
        else:
            hard_blocked.append({"start": p_start, "end": p_end})

    final_slots = []
    for cand in candidates:
        c_start = cand["start"].astimezone(pytz.utc)
        c_end = cand["end"].astimezone(pytz.utc)
        conflicted = False
        for block in hard_blocked:
            if c_start < block["end"] and c_end > block["start"]:
                conflicted = True
                break
        if conflicted:
            continue
        reasons = []
        for block in soft_blocks:
            if c_start < block["end"] and c_end > block["start"]:
                reason = block.get("reason")
                if reason and reason not in reasons:
                    reasons.append(reason)
        slot = {
            "meetingTimeSlot": {
                "start": {"dateTime": c_start.replace(tzinfo=None).isoformat()},
                "end": {"dateTime": c_end.replace(tzinfo=None).isoformat()}
            }
        }
        if reasons:
            slot["softConflict"] = True
            slot["conflictReason"] = "; ".join(reasons)
        final_slots.append(slot)

    return {"meetingTimeSuggestions": final_slots[:10]}

def get_or_create_chat(user_token: str, my_email: str, target_email: str):
    """Helper to get or create a 1-on-1 chat in Graph API."""
    payload = {
        "chatType": "oneOnOne",
        "members": [
            {
                "@odata.type": "#microsoft.graph.aadUserConversationMember",
                "roles": ["owner"],
                "user@odata.bind": f"https://graph.microsoft.com/v1.0/users('{my_email}')"
            },
            {
                "@odata.type": "#microsoft.graph.aadUserConversationMember",
                "roles": ["owner"],
                "user@odata.bind": f"https://graph.microsoft.com/v1.0/users('{target_email}')"
            }
        ]
    }
    response = requests.post(
        "https://graph.microsoft.com/v1.0/chats",
        headers={"Authorization": f"Bearer {user_token}", "Content-Type": "application/json"},
        json=payload,
        timeout=10
    )
    if response.status_code in [200, 201]:
        return response.json().get("id")
    print(f"Error creating/fetching chat: {response.text}")
    return None

def get_chat_messages(user_token: str, my_email: str, target_email: str):
    """
    Fetches real chat messages between my_email and target_email from Microsoft Teams using Graph API.
    """
    try:
        chat_id = get_or_create_chat(user_token, my_email, target_email)
        if not chat_id:
            return []
            
        response = requests.get(
            f"https://graph.microsoft.com/v1.0/chats/{chat_id}/messages?$top=50&$orderBy=createdDateTime desc",
            headers={"Authorization": f"Bearer {user_token}"},
            timeout=10
        )
        
        if response.status_code == 200:
            data = response.json().get("value", [])
            messages = []
            for msg in reversed(data): # Reverse to get chronological order
                sender_email = msg.get("from", {}).get("user", {}).get("id") # Graph often returns IDs here or displayName
                # Sometimes it's in email address format, let's try to extract cleanly:
                sender_display = msg.get("from", {}).get("user", {}).get("displayName", "Unknown")
                
                # Check if it's sent by me
                # A simple check: if the sender display name isn't exactly the target email's name, or we can check my_email in id
                # For simplicity, we can pass back the displayName as sender
                content = msg.get("body", {}).get("content", "")
                
                # Clean basic HTML if present
                content = content.replace("<div>", "").replace("</div>", "").replace("<p>", "").replace("</p>", "")
                
                messages.append({
                    "sender": msg.get("from", {}).get("user", {}).get("id") if msg.get("from") else "system", 
                    "displayName": sender_display,
                    "content": content,
                    "timestamp": msg.get("createdDateTime")
                })
            return messages
        else:
            print(f"Error fetching chat messages: {response.text}")
            return []
    except Exception as e:
        print(f"Graph Chat Fetch Error: {e}")
        return []

def send_chat_message(user_token: str, my_email: str, target_email: str, message: str):
    """
    Sends a real chat message to target_email via Microsoft Teams.
    """
    try:
        chat_id = get_or_create_chat(user_token, my_email, target_email)
        if not chat_id:
            return False
            
        payload = {
            "body": {
                "contentType": "html",
                "content": message
            }
        }
        
        response = requests.post(
            f"https://graph.microsoft.com/v1.0/chats/{chat_id}/messages",
            headers={"Authorization": f"Bearer {user_token}", "Content-Type": "application/json"},
            json=payload,
            timeout=10
        )
        
        if response.status_code == 201:
            return True
            
        print(f"Error sending chat message: {response.text}")
        return False
    except Exception as e:
        print(f"Graph Chat Send Error: {e}")
        return False
