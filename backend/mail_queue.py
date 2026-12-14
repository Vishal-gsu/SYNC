"""Paced mailbox queue. One worker sends. The browser can close."""
from __future__ import annotations

import base64
import hashlib
import json
import logging
import os
import threading
from datetime import datetime, timedelta
from typing import Optional

import requests
from sqlalchemy.orm import Session

import models
from database import SessionLocal

logger = logging.getLogger("sync_internal.mail_queue")

PER_MINUTE = 30
PER_DAY = 10000
FIVE_MIN_BYTES = 150 * 1024 * 1024
OPEN_STATUSES = ("queued", "sending", "waiting_for_signin")

_worker_started = False
_worker_lock = threading.Lock()


def _fernet():
    from cryptography.fernet import Fernet

    secret = os.getenv("SESSION_SECRET") or "sync-dev-session"
    key = base64.urlsafe_b64encode(hashlib.sha256(secret.encode("utf-8")).digest())
    return Fernet(key)


def encrypt_secret(value: str) -> str:
    if not value:
        return ""
    return _fernet().encrypt(value.encode("utf-8")).decode("ascii")


def decrypt_secret(value: Optional[str]) -> str:
    if not value:
        return ""
    try:
        return _fernet().decrypt(value.encode("ascii")).decode("utf-8")
    except Exception:
        logger.warning("[MailQueue] Stored mailbox secret could not be read")
        return ""


def _b64_len(value: Optional[str]) -> int:
    if not value:
        return 0
    raw = value
    if "," in raw and raw.strip().lower().startswith("data:"):
        raw = raw.split(",", 1)[1]
    pad = len(raw) - len(raw.rstrip("="))
    return max(0, (len(raw) * 3) // 4 - pad)


def letter_bytes(html: str, assets, attachment_b64: Optional[str] = None, attachment_name: Optional[str] = None) -> int:
    total = len((html or "").encode("utf-8"))
    names = set()
    for item in assets or []:
        if not isinstance(item, dict):
            continue
        total += _b64_len(item.get("base64") or item.get("contentBytes") or "")
        names.add(item.get("name") or "")
    if attachment_b64 and (attachment_name or "") not in names:
        total += _b64_len(attachment_b64)
    return total


def format_bytes(n: int) -> str:
    if n >= 1024 * 1024:
        return f"{n / (1024 * 1024):.1f} MB"
    if n >= 1024:
        return f"{round(n / 1024)} KB"
    return f"{n} B"


def _norm(email: Optional[str]) -> str:
    return (email or "").strip().lower()


def sender_emails(db: Session, project) -> set:
    found = set()
    if project is not None and project.organizer_email:
        found.add(_norm(project.organizer_email))
    if project is None:
        return found
    for row in db.query(models.ProjectRole).filter(models.ProjectRole.project_id == project.id).all():
        if row.email:
            found.add(_norm(row.email))
    for row in db.query(models.OutreachGrant).filter(models.OutreachGrant.project_id == project.id).all():
        if row.email:
            found.add(_norm(row.email))
    return found


def _display_name(db: Session, email: str) -> str:
    user = db.query(models.User).filter(models.User.email.ilike(email)).first()
    if user:
        return user.display_name or user.name or email
    return email


def list_senders(db: Session, project, actor: str) -> list:
    emails = sender_emails(db, project)
    if actor:
        emails.add(_norm(actor))
    rows = []
    for email in sorted(emails):
        if not email:
            continue
        cred = db.query(models.MailboxCredential).filter(models.MailboxCredential.email == email).first()
        rows.append({
            "email": email,
            "name": _display_name(db, email),
            "signed_in": bool(cred and cred.refresh_token),
        })
    return rows


def save_mailbox_token(db: Session, email: str, token: dict) -> None:
    """Keep the refresh token. A later login that omits it does not wipe the old one."""
    email = _norm(email)
    if not email or email == "unknown" or not isinstance(token, dict):
        return
    access = token.get("access_token") or ""
    refresh = token.get("refresh_token") or ""
    if not access and not refresh:
        return
    row = db.query(models.MailboxCredential).filter(models.MailboxCredential.email == email).first()
    if not row:
        row = models.MailboxCredential(email=email)
        db.add(row)
    if refresh:
        row.refresh_token = encrypt_secret(refresh)
    if access:
        row.access_token = encrypt_secret(access)
    if token.get("expires_in"):
        try:
            row.expires_at = datetime.utcnow() + timedelta(seconds=int(token["expires_in"]))
        except (TypeError, ValueError):
            row.expires_at = None
    elif token.get("expires_at"):
        try:
            row.expires_at = datetime.utcfromtimestamp(float(token["expires_at"]))
        except (TypeError, ValueError, OSError):
            row.expires_at = None
    row.updated_at = datetime.utcnow()
    db.commit()
    resumed = resume_mailbox(db, email)
    if resumed:
        logger.info("[MailQueue] %s signed in. %s queued people resumed.", email, resumed)


def resume_mailbox(db: Session, email: str) -> int:
    email = _norm(email)
    items = (
        db.query(models.MailDispatchItem)
        .filter(
            models.MailDispatchItem.sender_email == email,
            models.MailDispatchItem.status == "waiting_for_signin",
        )
        .all()
    )
    if not items:
        return 0
    job_ids = set()
    for item in items:
        item.status = "queued"
        item.error_text = None
        item.claimed_at = None
        job_ids.add(item.job_id)
    for job_id in job_ids:
        job = db.query(models.MailDispatchJob).filter(models.MailDispatchJob.id == job_id).first()
        if job and job.status in ("waiting_for_signin", "paused"):
            job.status = "running"
            job.message = f"{email} signed in. Sync is sending the rest of this list."
            job.updated_at = datetime.utcnow()
    db.commit()
    return len(items)


def _oauth_settings() -> tuple:
    tenant = (os.getenv("TENANT_ID") or "").strip()
    client_id = (os.getenv("CLIENT_ID") or "").strip()
    secret = os.getenv("CLIENT_SECRET") or ""
    scopes = os.getenv(
        "MICROSOFT_OAUTH_SCOPES",
        "openid email profile offline_access User.Read Calendars.ReadWrite Calendars.ReadWrite.Shared Mail.Send",
    ).strip()
    return tenant, client_id, secret, scopes


def access_token_for(db: Session, email: str) -> tuple:
    """Return (access_token, plain_error). Refreshes when the stored access token is near expiry."""
    email = _norm(email)
    row = db.query(models.MailboxCredential).filter(models.MailboxCredential.email == email).first()
    if not row or not row.refresh_token:
        return None, f"Microsoft signed {email} out. {email} needs to sign in again. Unsent people stay in the queue."
    now = datetime.utcnow()
    if row.access_token and row.expires_at and row.expires_at > now + timedelta(seconds=90):
        token = decrypt_secret(row.access_token)
        if token:
            return token, None
    refresh = decrypt_secret(row.refresh_token)
    if not refresh:
        return None, f"Microsoft signed {email} out. {email} needs to sign in again. Unsent people stay in the queue."
    tenant, client_id, secret, scopes = _oauth_settings()
    if not tenant or not client_id or not secret:
        return None, "Microsoft sign-in is not configured on this server, so this mailbox cannot send."
    try:
        resp = requests.post(
            f"https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token",
            data={
                "client_id": client_id,
                "client_secret": secret,
                "grant_type": "refresh_token",
                "refresh_token": refresh,
                "scope": scopes,
            },
            timeout=20,
        )
    except Exception as exc:
        logger.warning("[MailQueue] Token refresh request failed for %s: %s", email, exc)
        return None, "Sync could not reach Microsoft to refresh this mailbox. It will try again."
    if resp.status_code != 200:
        logger.warning("[MailQueue] Token refresh refused for %s (HTTP %s)", email, resp.status_code)
        return None, f"Microsoft signed {email} out. {email} needs to sign in again. Unsent people stay in the queue."
    body = resp.json()
    save_mailbox_token(db, email, body)
    access = body.get("access_token") or ""
    if not access:
        return None, f"Microsoft signed {email} out. {email} needs to sign in again. Unsent people stay in the queue."
    return access, None


def _sent_query(db: Session, sender: str):
    return db.query(models.MailDispatchItem).filter(
        models.MailDispatchItem.sender_email == sender,
        models.MailDispatchItem.status == "sent",
        models.MailDispatchItem.sent_at.isnot(None),
    )


def mailbox_budget(db: Session, sender: str, next_bytes: int, now: Optional[datetime] = None) -> tuple:
    now = now or datetime.utcnow()
    sent = _sent_query(db, sender)
    minute = sent.filter(models.MailDispatchItem.sent_at >= now - timedelta(minutes=1)).count()
    if minute >= PER_MINUTE:
        return "minute", "This mailbox has sent 30 messages in the last minute. Sync will continue in a moment."
    day = sent.filter(models.MailDispatchItem.sent_at >= now - timedelta(hours=24)).count()
    if day >= PER_DAY:
        return "day", "This mailbox has sent 10,000 people in the last 24 hours. Sync will continue when that day rolls forward."
    if next_bytes > FIVE_MIN_BYTES:
        return "too_big", "This letter is larger than 150 MB, so Microsoft will not accept it in one send."
    window = sent.filter(models.MailDispatchItem.sent_at >= now - timedelta(minutes=5)).all()
    used = sum(int(row.byte_count or 0) for row in window)
    if used + max(next_bytes, 0) > FIVE_MIN_BYTES:
        return "bytes", "Microsoft paused this mailbox because the files were too large for this 5-minute window. Sync will continue when there is room."
    return "ok", ""


def _used_bytes(db: Session, sender: str, now: datetime) -> int:
    rows = (
        _sent_query(db, sender)
        .filter(models.MailDispatchItem.sent_at >= now - timedelta(minutes=5))
        .all()
    )
    return sum(int(row.byte_count or 0) for row in rows)


def _sent_today(db: Session, sender: str, now: datetime) -> int:
    return (
        _sent_query(db, sender)
        .filter(models.MailDispatchItem.sent_at >= now - timedelta(hours=24))
        .count()
    )


def _mark_waiting(db: Session, sender: str, sentence: str) -> None:
    items = (
        db.query(models.MailDispatchItem)
        .filter(
            models.MailDispatchItem.sender_email == sender,
            models.MailDispatchItem.status.in_(("queued", "sending")),
        )
        .all()
    )
    job_ids = set()
    for item in items:
        item.status = "waiting_for_signin"
        item.error_text = sentence
        item.claimed_at = None
        job_ids.add(item.job_id)
    now = datetime.utcnow()
    for job_id in job_ids:
        job = db.query(models.MailDispatchJob).filter(models.MailDispatchJob.id == job_id).first()
        if not job:
            continue
        still_open = (
            db.query(models.MailDispatchItem)
            .filter(
                models.MailDispatchItem.job_id == job.id,
                models.MailDispatchItem.status.in_(("queued", "sending")),
            )
            .count()
        )
        if still_open == 0:
            job.status = "waiting_for_signin"
            job.message = sentence
            job.updated_at = now
    db.commit()


def _refresh_job(db: Session, job: models.MailDispatchJob) -> None:
    rows = db.query(models.MailDispatchItem).filter(models.MailDispatchItem.job_id == job.id).all()
    if not rows:
        job.status = "done"
        job.updated_at = datetime.utcnow()
        return
    statuses = {row.status for row in rows}
    if statuses <= {"sent", "failed"}:
        sent = sum(1 for row in rows if row.status == "sent")
        failed = sum(1 for row in rows if row.status == "failed")
        job.status = "done"
        job.message = f"Sent {sent}. {failed} could not be sent."
    elif "queued" not in statuses and "sending" not in statuses and "waiting_for_signin" in statuses:
        job.status = "waiting_for_signin"
    elif "queued" in statuses or "sending" in statuses:
        if job.status == "waiting_for_signin":
            job.status = "running"
    job.updated_at = datetime.utcnow()


def _lead_open(db: Session, project_id: int, step_number: int, lead_id: int):
    """Someone already queued, still sending, waiting for sign-in, or already sent on this step."""
    return (
        db.query(models.MailDispatchItem)
        .join(models.MailDispatchJob, models.MailDispatchJob.id == models.MailDispatchItem.job_id)
        .filter(
            models.MailDispatchItem.project_id == project_id,
            models.MailDispatchItem.lead_id == lead_id,
            models.MailDispatchJob.step_number == step_number,
            models.MailDispatchItem.status.in_(OPEN_STATUSES + ("sent",)),
        )
        .first()
    )


def enqueue_mail(
    db: Session,
    *,
    project,
    step_number: int,
    kind: str,
    sender_email: str,
    created_by: str,
    leads: list,
    spec: dict,
    source_node_id: Optional[int],
    target_node_id: Optional[int],
    attachment_column: str,
) -> dict:
    sender = _norm(sender_email)
    needs_mailbox = not (spec.get("power_automate_url") or "").strip()
    cred = db.query(models.MailboxCredential).filter(models.MailboxCredential.email == sender).first()
    signed_in = bool(cred and cred.refresh_token) or not needs_mailbox
    shared = letter_bytes(
        spec.get("template_html") or "",
        spec.get("assets") or [],
        spec.get("attachment_base64"),
        spec.get("attachment_filename"),
    )
    import pipeline_routes as routes

    catalog = routes._library_catalog(project.id) if attachment_column else None
    job = models.MailDispatchJob(
        project_id=project.id,
        step_number=step_number,
        kind=kind,
        sender_email=sender,
        created_by=_norm(created_by),
        status="running" if signed_in else "waiting_for_signin",
        message="",
        bytes_each=shared,
        source_node_id=source_node_id,
        target_node_id=target_node_id,
        payload_json=json.dumps(spec),
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(job)
    db.flush()
    queued = 0
    failed = 0
    already = 0
    batch_bytes = 0
    hold = (
        f"Microsoft signed {sender} out. {sender} needs to sign in again. Unsent people stay in the queue."
        if needs_mailbox and not signed_in
        else None
    )
    for lead in leads:
        if (lead.node_status or "") == "dumped":
            continue
        if _lead_open(db, project.id, step_number, lead.id):
            already += 1
            continue
        personal = None
        skip = None
        if attachment_column:
            personal, skip = routes._personal_file_part(lead, attachment_column, catalog)
        size = shared
        if personal and personal.get("contentBytes"):
            size += _b64_len(personal.get("contentBytes"))
        item = models.MailDispatchItem(
            job_id=job.id,
            project_id=project.id,
            lead_id=lead.id,
            sender_email=sender,
            byte_count=size,
            created_at=datetime.utcnow(),
        )
        if skip:
            item.status = "failed"
            reason = skip.get("reason") if isinstance(skip, dict) else str(skip)
            item.error_text = reason or "This person's file was not in the library."
            failed += 1
        elif not (lead.email or "").strip():
            item.status = "failed"
            item.error_text = "This person has no email address."
            failed += 1
        elif hold:
            item.status = "waiting_for_signin"
            item.error_text = hold
            queued += 1
            batch_bytes += size
        else:
            item.status = "queued"
            queued += 1
            batch_bytes += size
        db.add(item)
    if queued == 0 and failed == 0 and already:
        job.status = "done"
        job.message = "Those people are already queued, or this step was already sent to them."
    elif hold:
        job.message = hold
    else:
        room = max(0, FIVE_MIN_BYTES - _used_bytes(db, sender, datetime.utcnow()))
        if batch_bytes > room and queued:
            job.message = (
                f"This batch is {format_bytes(batch_bytes)}. "
                f"Microsoft allows 150 MB from one mailbox every 5 minutes, and {format_bytes(room)} fits right now. "
                "Sync will send a safe portion, then continue on its own."
            )
        else:
            job.message = f"Queued {queued} for {sender}. Sync will send them and keep the result for each person."
    job.updated_at = datetime.utcnow()
    db.commit()
    now = datetime.utcnow()
    used = _used_bytes(db, sender, now)
    room = max(0, FIVE_MIN_BYTES - used)
    fits = queued if shared <= 0 else min(queued, room // max(shared, 1))
    remaining = max(0, PER_DAY - _sent_today(db, sender, now))
    return {
        "status": "queued" if queued or already else "warning",
        "job_id": job.id,
        "queued": queued,
        "failed": failed,
        "already_queued": already,
        "total_sent": 0,
        "letter_bytes": shared,
        "batch_bytes": batch_bytes,
        "window_bytes": FIVE_MIN_BYTES,
        "window_used_bytes": used,
        "window_room_bytes": room,
        "fits_now": fits,
        "daily_limit": PER_DAY,
        "daily_remaining": remaining,
        "sender_email": sender,
        "signed_in": signed_in,
        "message": job.message,
    }


def run_dispatch_item(db: Session, job: models.MailDispatchJob, item: models.MailDispatchItem, access_token: Optional[str]) -> dict:
    import pipeline_routes as routes
    from graph import send_campaign_outreach_email

    lead = db.query(models.ProjectLead).filter(models.ProjectLead.id == item.lead_id).first()
    if not lead or (lead.node_status or "") == "dumped":
        return {"status": "failed", "pause": None, "error": "This person was dumped before the mail went out."}
    if not (lead.email or "").strip():
        return {"status": "failed", "pause": None, "error": "This person has no email address."}
    project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == job.project_id).first()
    if not project:
        return {"status": "failed", "pause": None, "error": "This project is no longer available."}
    spec = {}
    try:
        spec = json.loads(job.payload_json or "{}")
    except Exception:
        spec = {}
    column = (spec.get("attachment_column") or "").strip()
    personal = None
    if column:
        catalog = routes._library_catalog(project.id)
        personal, skip = routes._personal_file_part(lead, column, catalog)
        if skip:
            reason = skip.get("reason") if isinstance(skip, dict) else str(skip)
            return {"status": "failed", "pause": None, "error": reason or "This person's file was not in the library."}
    frontend_url = os.getenv("FRONTEND_URL", "http://localhost:3000").rstrip("/")
    base_path = os.getenv("NEXT_PUBLIC_BASE_PATH", "/sync").rstrip("/")
    form_id = spec.get("form_id")
    survey_pattern = spec.get("survey_url") or ""
    if form_id:
        link = routes._campaign_form_url(project.id, int(form_id), lead)
    elif survey_pattern.strip():
        link = survey_pattern.replace("{lead_id}", str(lead.id)).replace("{project_id}", str(project.id))
        if "{lead_id}" not in survey_pattern and "lead_id=" not in link:
            link = f"{link}&lead_id={lead.id}" if "?" in link else f"{link}?lead_id={lead.id}"
        if job.kind == "survey":
            link = routes._with_survey_token(link, routes._ensure_survey_token(db, lead))
    else:
        link = f"{frontend_url}{base_path}/survey-intent?project_id={project.id}&lead_id={lead.id}"
    merge_values = routes._lead_merge_map(lead, project.title or "", link)
    body_html = routes._apply_merge(spec.get("template_html") or "", merge_values)
    subject = routes._apply_merge(spec.get("subject") or "", merge_values)
    body_format = (spec.get("body_format") or "html").lower()
    marker = f"\n\nsync-lead:{lead.id}" if body_format == "text" else f'<p style="display:none">sync-lead:{lead.id}</p>'
    assets = spec.get("assets") or []
    parts = routes._asset_parts(assets)
    if personal:
        parts.append(personal)
    names = {(row.get("name") or "") for row in assets if isinstance(row, dict)}
    named = spec.get("attachment_filename") if spec.get("attachment_filename") and spec.get("attachment_filename") not in names else None
    power_url = (spec.get("power_automate_url") or "").strip() or None
    result = send_campaign_outreach_email(
        to_email=lead.email,
        lead_name=f"{lead.first_name or ''} {lead.last_name or ''}".strip() or lead.email,
        organization=lead.organization or "",
        subject=subject,
        html_content=(body_html or "") + marker,
        user_token=access_token,
        sender_email=job.sender_email,
        power_automate_url=power_url,
        test_recipient=spec.get("test_recipient") or None,
        attachment_name=named,
        attachment_base64=spec.get("attachment_base64") if named else None,
        attachment_content_type=spec.get("attachment_content_type") if named else None,
        extra_attachments=parts,
        body_content_type="text" if body_format == "text" else "html",
        require_user_mailbox=not bool(power_url),
    )
    if result.get("status") != "success":
        return {
            "status": "failed",
            "pause": result.get("pause"),
            "error": result.get("error") or "Microsoft did not accept this message. It was not sent.",
            "detail": result.get("detail") or "",
        }
    now = datetime.utcnow()
    if job.kind == "blast" and job.target_node_id and lead.current_node_id == job.source_node_id:
        lead.current_node_id = job.target_node_id
        lead.node_status = "in_progress"
        lead.updated_at = now
    elif job.kind == "blast" and job.target_node_id and not job.source_node_id:
        lead.current_node_id = job.target_node_id
        lead.node_status = "in_progress"
        lead.updated_at = now
    file_note = (personal or {}).get("name") if personal else named
    attachment_note = f" (Attachment: {file_note})" if file_note else ""
    action = "step4_survey_blasted" if job.kind == "survey" else "email_blast_sent"
    db.add(models.LeadCommunication(
        lead_id=lead.id,
        project_id=project.id,
        channel="email",
        direction="outbound",
        actor_email=job.created_by or job.sender_email,
        disposition=result.get("status") or "sent",
        summary=f"Sent from {job.sender_email} to {result.get('actual_recipient')} ({result.get('method')}){attachment_note}",
        content=body_html,
        duration_seconds=0,
        created_at=now,
    ))
    db.add(models.LeadAuditLog(
        lead_id=lead.id,
        project_id=project.id,
        actor_email=job.created_by or job.sender_email,
        action=action,
        from_state=str(job.source_node_id or ""),
        to_state=str(job.target_node_id or ""),
        details_json=json.dumps({
            "method": result.get("method"),
            "delivery_to": result.get("actual_recipient"),
            "sender": job.sender_email,
            "attachment": file_note,
            "test_mode": result.get("test_redirected", False),
            "job_id": job.id,
        }),
        created_at=now,
    ))
    return {
        "status": "sent",
        "pause": None,
        "method": result.get("method"),
        "bytes": item.byte_count or job.bytes_each or letter_bytes(body_html, assets, spec.get("attachment_base64") if named else None, named),
    }


def _release_stale_claims(db: Session) -> None:
    cutoff = datetime.utcnow() - timedelta(minutes=3)
    stale = (
        db.query(models.MailDispatchItem)
        .filter(
            models.MailDispatchItem.status == "sending",
            models.MailDispatchItem.claimed_at.isnot(None),
            models.MailDispatchItem.claimed_at < cutoff,
        )
        .all()
    )
    for item in stale:
        item.status = "queued"
        item.claimed_at = None
    if stale:
        db.commit()


def process_tick(db: Session) -> int:
    """Send at most one message per mailbox. Returns how many were attempted."""
    _release_stale_claims(db)
    now = datetime.utcnow()
    senders = [
        row[0]
        for row in db.query(models.MailDispatchItem.sender_email)
        .filter(models.MailDispatchItem.status == "queued")
        .distinct()
        .all()
        if row[0]
    ]
    attempted = 0
    for sender in senders:
        cred = db.query(models.MailboxCredential).filter(models.MailboxCredential.email == sender).first()
        if cred and cred.pause_until and cred.pause_until > now:
            continue
        item = (
            db.query(models.MailDispatchItem)
            .filter(
                models.MailDispatchItem.sender_email == sender,
                models.MailDispatchItem.status == "queued",
            )
            .order_by(models.MailDispatchItem.id.asc())
            .first()
        )
        if not item:
            continue
        job = db.query(models.MailDispatchJob).filter(models.MailDispatchJob.id == item.job_id).first()
        if not job:
            item.status = "failed"
            item.error_text = "This batch is no longer available."
            db.commit()
            continue
        verdict, sentence = mailbox_budget(db, sender, int(item.byte_count or job.bytes_each or 0), now)
        if verdict == "too_big":
            item.status = "failed"
            item.error_text = sentence
            _refresh_job(db, job)
            db.commit()
            continue
        if verdict != "ok":
            job.message = sentence
            job.updated_at = now
            db.commit()
            continue
        claimed = (
            db.query(models.MailDispatchItem)
            .filter(models.MailDispatchItem.id == item.id, models.MailDispatchItem.status == "queued")
            .update({"status": "sending", "claimed_at": now}, synchronize_session=False)
        )
        db.commit()
        if claimed != 1:
            continue
        db.refresh(item)
        spec = {}
        try:
            spec = json.loads(job.payload_json or "{}")
        except Exception:
            spec = {}
        power_url = (spec.get("power_automate_url") or "").strip()
        token = None
        if not power_url:
            token, token_error = access_token_for(db, sender)
            db.refresh(item)
            db.refresh(job)
            if not token:
                if token_error and token_error.startswith("Sync could not reach"):
                    item.status = "queued"
                    item.claimed_at = None
                    job.message = token_error
                    job.updated_at = datetime.utcnow()
                    db.commit()
                    continue
                sentence = token_error or f"Microsoft signed {sender} out. {sender} needs to sign in again. Unsent people stay in the queue."
                item.status = "queued"
                db.commit()
                _mark_waiting(db, sender, sentence)
                continue
        attempted += 1
        try:
            outcome = run_dispatch_item(db, job, item, token)
        except Exception as exc:
            logger.exception("[MailQueue] Send failed for item %s", item.id)
            db.rollback()
            item = db.query(models.MailDispatchItem).filter(models.MailDispatchItem.id == item.id).first()
            job = db.query(models.MailDispatchJob).filter(models.MailDispatchJob.id == job.id).first() if job else None
            if item:
                item.attempt_count = int(item.attempt_count or 0) + 1
                if item.attempt_count >= 3:
                    item.status = "failed"
                    item.error_text = "Sync could not finish this send. It was not marked as sent."
                else:
                    item.status = "queued"
                    item.claimed_at = None
            if job:
                _refresh_job(db, job)
            db.commit()
            continue
        pause = outcome.get("pause")
        if outcome.get("status") == "sent":
            item.status = "sent"
            item.error_text = None
            item.sent_at = datetime.utcnow()
            item.graph_method = outcome.get("method")
            item.byte_count = int(outcome.get("bytes") or item.byte_count or 0)
            item.claimed_at = None
            _refresh_job(db, job)
            db.commit()
            continue
        if pause == "throttle":
            item.status = "queued"
            item.claimed_at = None
            if cred is None:
                cred = db.query(models.MailboxCredential).filter(models.MailboxCredential.email == sender).first()
            if cred is None:
                cred = models.MailboxCredential(email=sender)
                db.add(cred)
            cred.pause_until = datetime.utcnow() + timedelta(minutes=5)
            job.message = outcome.get("error") or "This mailbox uploaded too much file data in 5 minutes. Sync will continue when there is room."
            job.updated_at = datetime.utcnow()
            db.commit()
            continue
        if pause in ("signin", "permission"):
            sentence = outcome.get("error") or f"Microsoft signed {sender} out. {sender} needs to sign in again. Unsent people stay in the queue."
            if pause == "signin":
                sentence = f"Microsoft signed {sender} out. {sender} needs to sign in again. Unsent people stay in the queue."
            item.status = "queued"
            db.commit()
            _mark_waiting(db, sender, sentence)
            continue
        item.status = "failed"
        item.error_text = (outcome.get("error") or "Microsoft did not accept this message. It was not sent.")[:500]
        item.claimed_at = None
        _refresh_job(db, job)
        db.commit()
    return attempted


def _loop() -> None:
    while True:
        try:
            db = SessionLocal()
            try:
                process_tick(db)
            finally:
                db.close()
        except Exception:
            logger.exception("[MailQueue] Pacer tick failed")
        threading.Event().wait(2)


def start_worker() -> None:
    global _worker_started
    with _worker_lock:
        if _worker_started:
            return
        _worker_started = True
    thread = threading.Thread(target=_loop, name="mail-pacer", daemon=True)
    thread.start()
    logger.info("[MailQueue] Pacer started")


def _person_row(db: Session, item: models.MailDispatchItem) -> dict:
    lead = db.query(models.ProjectLead).filter(models.ProjectLead.id == item.lead_id).first()
    name = ""
    email = ""
    if lead:
        name = f"{lead.first_name or ''} {lead.last_name or ''}".strip()
        email = lead.email or ""
    return {
        "id": item.id,
        "lead_id": item.lead_id,
        "job_id": item.job_id,
        "name": name or email or f"Person {item.lead_id}",
        "email": email,
        "status": item.status,
        "error": item.error_text or "",
        "sender_email": item.sender_email,
        "sent_at": item.sent_at.isoformat() + "Z" if item.sent_at else None,
    }


def project_dispatch(db: Session, project_id: int) -> dict:
    now = datetime.utcnow()
    jobs = (
        db.query(models.MailDispatchJob)
        .filter(models.MailDispatchJob.project_id == project_id)
        .order_by(models.MailDispatchJob.id.desc())
        .limit(12)
        .all()
    )
    job_ids = [job.id for job in jobs]
    items = []
    if job_ids:
        items = (
            db.query(models.MailDispatchItem)
            .filter(models.MailDispatchItem.job_id.in_(job_ids))
            .order_by(models.MailDispatchItem.id.desc())
            .limit(300)
            .all()
        )
    counts = {"queued": 0, "sending": 0, "sent": 0, "failed": 0, "waiting_for_signin": 0}
    for item in items:
        if item.status in counts:
            counts[item.status] += 1
    sent_today = (
        db.query(models.MailDispatchItem)
        .filter(
            models.MailDispatchItem.project_id == project_id,
            models.MailDispatchItem.status == "sent",
            models.MailDispatchItem.sent_at.isnot(None),
            models.MailDispatchItem.sent_at >= now - timedelta(hours=24),
        )
        .count()
    )
    senders = sorted({job.sender_email for job in jobs if job.sender_email})
    mailboxes = []
    for sender in senders:
        used = _used_bytes(db, sender, now)
        today = _sent_today(db, sender, now)
        cred = db.query(models.MailboxCredential).filter(models.MailboxCredential.email == sender).first()
        mailboxes.append({
            "email": sender,
            "name": _display_name(db, sender),
            "signed_in": bool(cred and cred.refresh_token),
            "paused": bool(cred and cred.pause_until and cred.pause_until > now),
            "window_used_bytes": used,
            "window_room_bytes": max(0, FIVE_MIN_BYTES - used),
            "window_bytes": FIVE_MIN_BYTES,
            "sent_today": today,
            "daily_remaining": max(0, PER_DAY - today),
            "daily_limit": PER_DAY,
        })
    people = [_person_row(db, item) for item in items[:120]]
    active = next((job for job in jobs if job.status != "done"), None)
    return {
        "counts": counts,
        "sent_today": sent_today,
        "queued": counts["queued"] + counts["sending"],
        "failed": counts["failed"],
        "waiting_for_signin": counts["waiting_for_signin"],
        "mailboxes": mailboxes,
        "jobs": [
            {
                "id": job.id,
                "status": job.status,
                "message": job.message or "",
                "sender_email": job.sender_email,
                "step_number": job.step_number,
                "kind": job.kind,
                "created_at": job.created_at.isoformat() + "Z" if job.created_at else None,
            }
            for job in jobs
        ],
        "message": (active.message if active else (jobs[0].message if jobs else "")) or "",
        "people": people,
        "limits": {"per_minute": PER_MINUTE, "per_day": PER_DAY, "five_min_bytes": FIVE_MIN_BYTES},
    }
