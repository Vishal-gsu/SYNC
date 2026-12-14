import os
import io
import html
import urllib.parse
import json
import logging
import asyncio
import uuid
from typing import List, Optional, Dict, Any
from fastapi import FastAPI, Depends, HTTPException, Request, File, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, StreamingResponse
from starlette.middleware.sessions import SessionMiddleware
from starlette.responses import RedirectResponse
from authlib.integrations.starlette_client import OAuth
from authlib.integrations.base_client.errors import OAuthError
from sqlalchemy.orm import Session
from database import engine, Base, SessionLocal, is_sqlite
from pydantic import BaseModel
import models
from datetime import datetime, timedelta, time as dt_time
from auth import get_current_user, get_current_admin, is_admin_email, _test_auth_allowed
from powers import (
    DEFAULT_LEAF_POWERS,
    DEFAULT_MANAGER_POWERS,
    DEFAULT_OWNER_POWERS,
    LOCKED_ORG_ROLE,
    ORG_GLOBAL_POWERS,
    SEAT_POWERS,
    SEED_ORG_ROLES,
    dump_powers,
    index_seats,
    is_accepted_member,
    org_role_powers,
    parse_powers,
    peer_emails,
    reports_emails,
    seat_power_set,
    seats_for_email,
    union_seat_powers,
)
from dotenv import load_dotenv
from pathlib import Path

# Backend .env first; frontend .env.local fills missing keys (e.g. NEXT_PUBLIC_BASE_PATH)
# so OAuth redirect matches the running Next.js basePath without a hardcoded fallback.
_BACKEND_DIR = Path(__file__).resolve().parent
load_dotenv(_BACKEND_DIR / ".env")
_FRONTEND_ENV_LOCAL = _BACKEND_DIR.parent / "frontend" / ".env.local"
if _FRONTEND_ENV_LOCAL.exists():
    load_dotenv(_FRONTEND_ENV_LOCAL, override=False)

from graph import (
    fetch_user_calendar,
    fetch_organization_members,
    generate_meeting_approval_html,
    GraphAPIError,
    is_live_graph_token,
    is_real_graph_event_id,
    create_meeting_event,
    cancel_graph_event,
    patch_graph_event,
    get_graph_event,
    calculate_custom_meeting_times,
    verify_vip_respond_token,
    canonical_vip_action,
    _parse_graph_datetime,
)

# Setup structured production logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] [%(name)s] %(message)s"
)
logger = logging.getLogger("sync_internal.api")

# Create all database tables
Base.metadata.create_all(bind=engine)

def _ensure_sqlite_columns():
    """SQLite create_all will not add columns to existing tables."""
    from sqlalchemy import inspect, text
    try:
        inspector = inspect(engine)
        tables = inspector.get_table_names()
        stmts = []
        bool_yes = "1" if is_sqlite else "TRUE"
        bool_no = "0" if is_sqlite else "FALSE"
        if "meeting_events" in tables:
            existing = {col["name"] for col in inspector.get_columns("meeting_events")}
            if "graph_event_id" not in existing:
                stmts.append("ALTER TABLE meeting_events ADD COLUMN graph_event_id VARCHAR")
            if "teams_join_url" not in existing:
                stmts.append("ALTER TABLE meeting_events ADD COLUMN teams_join_url VARCHAR")
        if "task_assignments" in tables:
            existing = {col["name"] for col in inspector.get_columns("task_assignments")}
            if "rsvp_status" not in existing:
                stmts.append("ALTER TABLE task_assignments ADD COLUMN rsvp_status VARCHAR DEFAULT 'pending'")
            if "credit_share" not in existing:
                stmts.append("ALTER TABLE task_assignments ADD COLUMN credit_share FLOAT DEFAULT 1")
            if "role" not in existing:
                stmts.append("ALTER TABLE task_assignments ADD COLUMN role VARCHAR DEFAULT 'original'")
            if "left_at" not in existing:
                stmts.append("ALTER TABLE task_assignments ADD COLUMN left_at DATETIME")
        if "users" in tables:
            existing = {col["name"] for col in inspector.get_columns("users")}
            if "org_role_id" not in existing:
                stmts.append("ALTER TABLE users ADD COLUMN org_role_id INTEGER")
            if "bio" not in existing:
                stmts.append("ALTER TABLE users ADD COLUMN bio VARCHAR")
            if "job_title" not in existing:
                stmts.append("ALTER TABLE users ADD COLUMN job_title VARCHAR")
            if "display_name" not in existing:
                stmts.append("ALTER TABLE users ADD COLUMN display_name VARCHAR")
            if "real_name" not in existing:
                stmts.append("ALTER TABLE users ADD COLUMN real_name VARCHAR")
        if "notifications" in tables:
            existing = {col["name"] for col in inspector.get_columns("notifications")}
            if "kind" not in existing:
                stmts.append("ALTER TABLE notifications ADD COLUMN kind VARCHAR")
            if "link" not in existing:
                stmts.append("ALTER TABLE notifications ADD COLUMN link VARCHAR")
        if "tasks" in tables:
            existing = {col["name"] for col in inspector.get_columns("tasks")}
            if "help_kind" not in existing:
                stmts.append("ALTER TABLE tasks ADD COLUMN help_kind VARCHAR")
            if "blocked_by_task_id" not in existing:
                stmts.append("ALTER TABLE tasks ADD COLUMN blocked_by_task_id INTEGER")
            if "official_status" not in existing:
                stmts.append("ALTER TABLE tasks ADD COLUMN official_status VARCHAR DEFAULT 'personal'")
        if "task_assignment_events" in tables:
            existing = {col["name"] for col in inspector.get_columns("task_assignment_events")}
            if "action" not in existing:
                stmts.append("ALTER TABLE task_assignment_events ADD COLUMN action VARCHAR")
            if "subject_email" not in existing:
                stmts.append("ALTER TABLE task_assignment_events ADD COLUMN subject_email VARCHAR")
            if "detail" not in existing:
                stmts.append("ALTER TABLE task_assignment_events ADD COLUMN detail VARCHAR")
        if "project_pipelines" in tables:
            existing = {col["name"] for col in inspector.get_columns("project_pipelines")}
            if "is_active" not in existing:
                stmts.append(f"ALTER TABLE project_pipelines ADD COLUMN is_active BOOLEAN DEFAULT {bool_yes}")
        if "pipeline_nodes" in tables:
            existing = {col["name"] for col in inspector.get_columns("pipeline_nodes")}
            if "assigned_to" not in existing:
                stmts.append("ALTER TABLE pipeline_nodes ADD COLUMN assigned_to VARCHAR")
        if "project_leads" in tables:
            existing = {col["name"] for col in inspector.get_columns("project_leads")}
            if "survey_access_token" not in existing:
                stmts.append("ALTER TABLE project_leads ADD COLUMN survey_access_token VARCHAR")
            if "in_calling_queue" not in existing:
                stmts.append(f"ALTER TABLE project_leads ADD COLUMN in_calling_queue BOOLEAN DEFAULT {bool_no}")
            if "queue_done" not in existing:
                stmts.append(f"ALTER TABLE project_leads ADD COLUMN queue_done BOOLEAN DEFAULT {bool_no}")
            if "assigned_form_id" not in existing:
                stmts.append("ALTER TABLE project_leads ADD COLUMN assigned_form_id INTEGER")
        if "mail_approvals" in tables:
            existing = {col["name"] for col in inspector.get_columns("mail_approvals")}
            if "preview_html" not in existing:
                stmts.append("ALTER TABLE mail_approvals ADD COLUMN preview_html TEXT")
            if "assets_json" not in existing:
                stmts.append("ALTER TABLE mail_approvals ADD COLUMN assets_json TEXT")
            if "template_id" not in existing:
                stmts.append("ALTER TABLE mail_approvals ADD COLUMN template_id INTEGER")
        if stmts:
            with engine.begin() as conn:
                for s in stmts:
                    conn.execute(text(s))
            logger.info("[DB] Added missing columns: %s", stmts)
    except Exception as e:
        logger.warning(f"[DB] Could not ensure sqlite columns: {e}")

_ensure_sqlite_columns()

def _backfill_survey_tokens():
    """Give every existing lead a secret survey code."""
    import secrets as _secrets
    db = SessionLocal()
    try:
        missing = db.query(models.ProjectLead).filter(
            (models.ProjectLead.survey_access_token == None) | (models.ProjectLead.survey_access_token == "")
        ).all()
        for lead in missing:
            lead.survey_access_token = _secrets.token_urlsafe(32)
        if missing:
            db.commit()
            logger.info("[DB] Assigned survey access tokens to %s leads", len(missing))
    except Exception as e:
        db.rollback()
        logger.warning("[DB] Could not backfill survey tokens: %s", e)
    finally:
        db.close()

_backfill_survey_tokens()


def _seed_org_roles():
    db = SessionLocal()
    try:
        existing = { (r.name or "").strip().lower(): r for r in db.query(models.OrgRole).all() }
        for spec in SEED_ORG_ROLES:
            key = spec["name"].lower()
            if key in existing:
                continue
            db.add(models.OrgRole(
                name=spec["name"],
                global_powers=dump_powers(spec["global_powers"]),
                locked=bool(spec.get("locked")),
            ))
        db.commit()
        by_name = { (r.name or "").strip().lower(): r for r in db.query(models.OrgRole).all() }
        standard = by_name.get("standard")
        admin_role = by_name.get("admin")
        for u in db.query(models.User).all():
            if getattr(u, "org_role_id", None):
                continue
            wanted = (u.role or "Standard").strip().lower()
            if is_admin_email(u.email) or wanted == "admin":
                role = admin_role or standard
            else:
                role = by_name.get(wanted) or standard
            if role:
                u.org_role_id = role.id
                u.role = role.name
        db.commit()
    except Exception as e:
        logger.warning(f"[DB] Could not seed org roles: {e}")
    finally:
        db.close()


_seed_org_roles()

app = FastAPI(title="sync-internal API")

# Local profile photo storage
UPLOAD_DIR = os.getenv("UPLOAD_DIR", os.path.join(os.path.dirname(os.path.abspath(__file__)), "uploads", "avatars"))
os.makedirs(UPLOAD_DIR, exist_ok=True)
from fastapi.staticfiles import StaticFiles
uploads_mount_dir = os.path.dirname(UPLOAD_DIR) if os.path.basename(UPLOAD_DIR) == "avatars" else UPLOAD_DIR
app.mount("/uploads", StaticFiles(directory=uploads_mount_dir), name="uploads")

from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

def _trusted_proxy_hosts() -> list:
    """Hosts allowed to tell us the public address via X-Forwarded-* headers."""
    configured = [h.strip() for h in (os.getenv("TRUSTED_PROXY_HOSTS") or "").split(",") if h.strip()]
    if configured:
        return configured
    hosts = ["localhost", "127.0.0.1", "testserver"]
    for key in ("FRONTEND_URL", "BACKEND_PUBLIC_URL", "ALLOWED_ORIGINS"):
        for raw in (os.getenv(key) or "").split(","):
            raw = raw.strip()
            if not raw:
                continue
            parsed = urllib.parse.urlparse(raw if "://" in raw else f"https://{raw}")
            if parsed.hostname and parsed.hostname not in hosts:
                hosts.append(parsed.hostname)
    return hosts

app.add_middleware(ProxyHeadersMiddleware, trusted_hosts=_trusted_proxy_hosts())

_INSECURE_SESSION_SECRETS = {
    "",
    "super-secret-key-for-session",
    "your-secure-random-session-secret-here",
}

def _require_session_secret() -> str:
    secret = (os.getenv("SESSION_SECRET") or "").strip()
    if secret in _INSECURE_SESSION_SECRETS or len(secret) < 32:
        raise RuntimeError(
            "SESSION_SECRET is missing or still the public default. "
            "Set a random value of at least 32 characters in backend/.env before starting the API."
        )
    return secret

session_https_only = os.getenv("SESSION_HTTPS_ONLY", "").strip().lower() in ("true", "1")
if not session_https_only:
    # Auto-detect if production frontend or backend public URL is HTTPS
    frontend_env = (os.getenv("FRONTEND_URL", "") + " " + os.getenv("BACKEND_PUBLIC_URL", "")).lower()
    session_https_only = "https://" in frontend_env

same_site_setting = os.getenv("SESSION_SAME_SITE", "none" if session_https_only else "lax")

app.add_middleware(
    SessionMiddleware,
    secret_key=_require_session_secret(),
    max_age=86400,
    same_site=same_site_setting,
    https_only=session_https_only,
)

@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "SAMEORIGIN"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()"
    if session_https_only:
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return response

oauth = OAuth()
MICROSOFT_OAUTH_ENABLED = False
_tenant_id = (os.getenv("TENANT_ID") or "").strip()
_client_id = (os.getenv("CLIENT_ID") or "").strip()
_oauth_scopes = os.getenv(
    "MICROSOFT_OAUTH_SCOPES",
    "openid email profile offline_access User.Read Calendars.ReadWrite Calendars.ReadWrite.Shared Mail.Send"
).strip()

if _client_id and _tenant_id and _tenant_id.lower() not in ("dev", "test", "dummy"):
    try:
        oauth.register(
            name="microsoft",
            client_id=_client_id,
            client_secret=os.getenv("CLIENT_SECRET"),
            server_metadata_url=f"https://login.microsoftonline.com/{_tenant_id}/v2.0/.well-known/openid-configuration",
            client_kwargs={
                "scope": _oauth_scopes,
                "trust_env": True,
                "code_challenge_method": "S256",
            },
        )
        MICROSOFT_OAUTH_ENABLED = True
    except Exception as exc:
        logger.warning("Microsoft OAuth disabled: %s", exc)
else:
    logger.warning("Microsoft OAuth skipped (missing or dummy CLIENT_ID/TENANT_ID)")

# Helpers for dynamic environment variable configuration (no hardcoding)
def get_frontend_base_path() -> str:
    """Resolve frontend basePath from env only (FRONTEND_BASE_PATH, NEXT_PUBLIC_BASE_PATH, BASE_PATH)."""
    for key in ["FRONTEND_BASE_PATH", "NEXT_PUBLIC_BASE_PATH", "BASE_PATH"]:
        val = os.getenv(key)
        if val is not None:
            clean = val.strip().strip("/")
            if not clean:
                return ""
            return f"/{clean}"
    return ""

def get_backend_public_url() -> str:
    """Gets the public URL for backend API links."""
    url = os.getenv("BACKEND_PUBLIC_URL") or os.getenv("BACKEND_URL") or "http://localhost:8000"
    return url.strip().rstrip("/")

def get_frontend_url(subpath: str = "") -> str:
    """Builds a full frontend URL including dynamic basePath and auto-detected public domain."""
    base_url = (os.getenv("FRONTEND_URL") or "").strip().rstrip("/")
    if not base_url:
        # If BACKEND_PUBLIC_URL is a real production domain, prefer it for public links
        backend_public = get_backend_public_url()
        if backend_public and "localhost" not in backend_public and "127.0.0.1" not in backend_public and not _test_auth_allowed():
            p = urllib.parse.urlparse(backend_public)
            if p.scheme and p.netloc:
                base_url = f"{p.scheme}://{p.netloc}"
            else:
                base_url = backend_public.rstrip("/")
        else:
            base_url = "http://localhost:3000"
    
    # Enforce HTTPS for any public domain
    if not base_url.startswith("http://localhost") and not base_url.startswith("http://127.0.0.1") and base_url.startswith("http://"):
        base_url = "https://" + base_url[7:]

    base_path = get_frontend_base_path()
    if subpath:
        clean_subpath = "/" + subpath.strip().lstrip("/")
    else:
        clean_subpath = ""
    full_url = f"{base_url}{base_path}{clean_subpath}"
    return full_url

def resolve_oauth_redirect_uri(request: Optional[Request] = None, subpath: str = "/api/auth/callback") -> str:
    """
    Dynamically and accurately resolves the OAuth callback redirect URI.
    Works behind reverse proxies (Nginx, Apache, Cloudflare), Next.js rewrites,
    inside and outside organisation campus, and on local dev.
    Priority:
    1. Explicit OAUTH_REDIRECT_URI in env (if specified)
    2. Incoming request's forwarded headers (X-Forwarded-Proto, X-Forwarded-Host)
    3. BACKEND_PUBLIC_URL / FRONTEND_URL in env
    4. http://localhost:3000
    """
    explicit = (os.getenv("OAUTH_REDIRECT_URI") or "").strip()
    if explicit:
        return explicit

    base_path = get_frontend_base_path()
    clean_subpath = "/" + subpath.strip().lstrip("/") if subpath else ""

    if request:
        proto = request.headers.get("x-forwarded-proto")
        host = request.headers.get("x-forwarded-host") or request.headers.get("host")
        if host:
            host_clean = host.split(",")[0].strip()
            # If not an internal loopback, it's a public domain — always use HTTPS!
            if not host_clean.startswith("127.0.0.1") and not host_clean.startswith("localhost"):
                if not proto or proto == "http":
                    proto = "https"
                full_url = f"{proto}://{host_clean}{base_path}{clean_subpath}"
                logger.info(f"[Auth] Resolved dynamic redirect_uri from request headers: {full_url}")
                return full_url

    return get_frontend_url(subpath)

# Realtime SSE Event Hub for multi-user real-time task propagation
class RealtimeEventHub:
    def __init__(self):
        self.subscribers: Dict[asyncio.Queue, Dict[str, Any]] = {}
        self._lock = asyncio.Lock()

    async def register(self, email: Optional[str] = None, project_id: Optional[int] = None) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=200)
        clean_email = email.strip().lower() if (email and isinstance(email, str) and email.strip()) else None
        async with self._lock:
            self.subscribers[q] = {
                "email": clean_email,
                "project_id": project_id
            }
        logger.info(f"[RealtimeEventHub] Client registered (email={clean_email}, project_id={project_id}). Active connections: {len(self.subscribers)}")
        return q

    async def unregister(self, q: asyncio.Queue):
        async with self._lock:
            meta = self.subscribers.pop(q, None)
        logger.info(f"[RealtimeEventHub] Client unregistered (meta={meta}). Remaining connections: {len(self.subscribers)}")

    async def emit_task_event(self, event_type: str, task_data: dict, target_emails: Optional[List[str]] = None, project_id: Optional[int] = None):
        target_emails_set = {e.strip().lower() for e in (target_emails or []) if (e and isinstance(e, str) and e.strip())}
        payload = json.dumps({
            "event": event_type,
            "task": task_data,
            "timestamp": datetime.utcnow().isoformat() + "Z"
        })
        
        async with self._lock:
            active_subs = list(self.subscribers.items())
            
        notified_count = 0
        for q, meta in active_subs:
            sub_email = meta.get("email")
            sub_project_id = meta.get("project_id")
            
            email_match = (sub_email is None) or (not target_emails_set) or (sub_email in target_emails_set)
            project_match = (sub_project_id is None) or (project_id is not None and str(sub_project_id) == str(project_id))
            
            if email_match and project_match:
                try:
                    q.put_nowait(payload)
                    notified_count += 1
                except asyncio.QueueFull:
                    logger.warning(f"[RealtimeEventHub] Queue full for subscriber {meta}, dropping event")
                except Exception as e:
                    logger.error(f"[RealtimeEventHub] Error delivering event to subscriber {meta}: {e}")

        task_id = task_data.get("id") if isinstance(task_data, dict) else None
        logger.info(f"[RealtimeEventHub] Dispatched event '{event_type}' for task id={task_id} to {notified_count}/{len(active_subs)} subscribers (targets={target_emails_set}, project={project_id})")

event_hub = RealtimeEventHub()

# Setup CORS to allow the Next.js frontend to connect
frontend_origin = os.getenv("FRONTEND_URL", "http://localhost:3000")
parsed_url = urllib.parse.urlparse(frontend_origin)
base_origin = f"{parsed_url.scheme}://{parsed_url.netloc}"

allowed_origins = [
    frontend_origin, 
    base_origin,
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:3001",
    "http://127.0.0.1:3001",
    "https://syncstaging.example.org"
]

backend_public = (os.getenv("BACKEND_PUBLIC_URL") or "").strip()
if backend_public:
    p = urllib.parse.urlparse(backend_public)
    if p.scheme and p.netloc:
        bp_origin = f"{p.scheme}://{p.netloc}"
        if bp_origin not in allowed_origins:
            allowed_origins.append(bp_origin)

# Read any additional production domains from env (comma-separated)
extra_origins = [o.strip() for o in (os.getenv("ALLOWED_ORIGINS") or os.getenv("CORS_ORIGINS") or "").split(",") if o.strip()]
for orig in extra_origins:
    if orig not in allowed_origins:
        allowed_origins.append(orig)

cors_regex = os.getenv("CORS_ORIGIN_REGEX", r"^https?://(localhost|127\.0\.0\.1|.*\.organisation\.ac\.in|.*\.trycloudflare\.com)(:\d+)?$")

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_origin_regex=cors_regex,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# REACH 2026 Conclave Pipeline Router
import pipeline_routes
import form_routes
import mail_queue
app.include_router(pipeline_routes.router)
app.include_router(form_routes.router)
mail_queue.start_worker()

# Dependency to get DB session
def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _is_admin_user(user: dict) -> bool:
    email = (user.get("username") or "").lower()
    if is_admin_email(email):
        return True
    return False


def _notify(db: Session, email: str, message: str, kind: Optional[str] = None, link: Optional[str] = None):
    target = _norm_email(email)
    if not target:
        return
    db.add(models.Notification(
        email=target,
        message=message,
        kind=(kind or _infer_notif_kind(message)),
        link=link or _infer_notif_link(message, kind),
        is_read=False,
        created_at=datetime.utcnow().isoformat() + "Z",
    ))


def _infer_notif_kind(message: str) -> str:
    m = (message or "").lower()
    if "calendar" in m:
        return "calendar"
    if "invited" in m or "joined project" in m:
        return "invite"
    if "help" in m or "official" in m or "approval" in m or "approved" in m or "rejected" in m:
        return "approval"
    if "task" in m or "marked as done" in m:
        return "task"
    if "meeting" in m or "teams" in m:
        return "meeting"
    if m.startswith("["):
        return "system"
    return "system"


def _infer_notif_link(message: str, kind: Optional[str] = None) -> str:
    k = (kind or _infer_notif_kind(message) or "").lower()
    if k == "calendar":
        return "/team"
    if k == "invite":
        return "/notifications?tab=actions"
    if k == "approval":
        return "/notifications?tab=actions"
    if k == "task":
        return "/tasks"
    if k == "meeting":
        return "/meetings"
    return "/notifications"


def _org_role_for_email(db: Session, email: str):
    user_row = db.query(models.User).filter(models.User.email.ilike(_norm_email(email))).first()
    if user_row and getattr(user_row, "org_role_id", None):
        return db.query(models.OrgRole).filter(models.OrgRole.id == user_row.org_role_id).first()
    name = (user_row.role if user_row else None) or "Standard"
    return db.query(models.OrgRole).filter(models.OrgRole.name.ilike(name)).first()


def _global_powers_for_user(db: Session, user: dict) -> set:
    if _is_admin_user(user):
        return set(ORG_GLOBAL_POWERS)
    role = _org_role_for_email(db, user.get("username") or "")
    return org_role_powers(role)


def _has_global_power(db: Session, user: dict, power: str) -> bool:
    return _is_admin_user(user) or power in _global_powers_for_user(db, user)


def _project_seats(db: Session, project_id: int):
    return db.query(models.ProjectSeat).filter(models.ProjectSeat.project_id == project_id).all()


def _ensure_seats_for_project(db: Session, project) -> list:
    seats = _project_seats(db, project.id)
    if seats:
        return seats
    roles = db.query(models.ProjectRole).filter(models.ProjectRole.project_id == project.id).all()
    owner_email = _norm_email(project.organizer_email)
    owner_seat = None
    if owner_email:
        owner_seat = models.ProjectSeat(
            project_id=project.id,
            parent_id=None,
            email=owner_email,
            label="Owner",
            powers=dump_powers(DEFAULT_OWNER_POWERS),
            invite_status="accepted",
        )
        db.add(owner_seat)
        db.flush()
    for role in roles:
        email = _norm_email(role.email)
        if not email or email == owner_email:
            continue
        label = role.role or "Member"
        low = label.lower()
        if low in ("owner", "po", "project owner"):
            powers = DEFAULT_OWNER_POWERS
        elif low in ("pm", "manager"):
            powers = DEFAULT_MANAGER_POWERS
        else:
            powers = DEFAULT_LEAF_POWERS
        db.add(models.ProjectSeat(
            project_id=project.id,
            parent_id=owner_seat.id if owner_seat else None,
            email=email,
            label=label,
            powers=dump_powers(powers),
            invite_status=role.status or "accepted",
        ))
    db.commit()
    return _project_seats(db, project.id)


def _is_project_member(db: Session, project, email: str) -> bool:
    target = _norm_email(email)
    if not target:
        return False
    if _norm_email(project.organizer_email) == target:
        return True
    seats = _ensure_seats_for_project(db, project)
    if is_accepted_member(seats, target):
        return True
    role = db.query(models.ProjectRole).filter(
        models.ProjectRole.project_id == project.id,
        models.ProjectRole.email.ilike(target),
        models.ProjectRole.status == "accepted",
    ).first()
    return bool(role)


def _seat_powers_for_user(db: Session, project_id: int, email: str) -> set:
    project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == project_id).first()
    if not project:
        return set()
    seats = _ensure_seats_for_project(db, project)
    return union_seat_powers(seats, email)


def _has_seat_power(db: Session, user: dict, project_id: Optional[int], power: str) -> bool:
    if _is_admin_user(user):
        return True
    if not project_id:
        return False
    return power in _seat_powers_for_user(db, project_id, user.get("username") or "")


def _can_view_all_projects(db: Session, user: dict) -> bool:
    return _has_global_power(db, user, "view_all_projects")


def _user_can_see_project(db: Session, user: dict, project) -> bool:
    if not project:
        return False
    if _is_admin_user(user) or _can_view_all_projects(db, user):
        return True
    return _is_project_member(db, project, user.get("username") or "")


def _sanitize_powers(raw, allowed: List[str]) -> List[str]:
    allow = set(allowed)
    return [p for p in parse_powers(raw) if p in allow]


def _get_project_or_404(db: Session, project_id: int):
    project = db.query(models.MeetingEvent).filter(
        models.MeetingEvent.id == project_id,
        models.MeetingEvent.is_project == True,
    ).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


def _require_project_visible(db: Session, user: dict, project):
    if not _user_can_see_project(db, user, project):
        raise HTTPException(status_code=403, detail="Access denied")


def _user_can_edit_hierarchy(db: Session, user: dict, project) -> bool:
    if _is_admin_user(user):
        return True
    if _norm_email(project.organizer_email) == _norm_email(user.get("username")):
        return True
    return _has_seat_power(db, user, project.id, "edit_hierarchy")


def _user_can_invite(db: Session, user: dict, project) -> bool:
    if _user_can_edit_hierarchy(db, user, project):
        return True
    return _has_global_power(db, user, "invite_to_any_project")


def _upsert_project_role(db: Session, project_id: int, email: str, role: str = "Team Member", status: str = "pending"):
    email = _norm_email(email)
    if not email:
        return None
    row = db.query(models.ProjectRole).filter(
        models.ProjectRole.project_id == project_id,
        models.ProjectRole.email.ilike(email),
    ).first()
    if row:
        if role:
            row.role = role
        if status == "accepted" or (row.status or "") != "accepted":
            row.status = status
        return row
    row = models.ProjectRole(project_id=project_id, email=email, role=role or "Team Member", status=status)
    db.add(row)
    db.flush()
    return row


def _serialize_seat(seat) -> dict:
    return {
        "id": seat.id,
        "projectId": seat.project_id,
        "parentId": seat.parent_id,
        "email": _norm_email(seat.email) or None,
        "label": seat.label or "",
        "powers": parse_powers(seat.powers),
        "inviteStatus": seat.invite_status or "pending",
    }


def _invite_message(project_title: str) -> str:
    return f"You were invited to join project '{project_title}'"


def _has_project_invite_notification(db: Session, email: str, project_title: str) -> bool:
    target = _norm_email(email)
    if not target:
        return False
    needle = _invite_message(project_title)
    return db.query(models.Notification).filter(
        models.Notification.email == target,
        models.Notification.message == needle,
    ).first() is not None


def _apply_seat_assignment(db: Session, project, seat, email, user: dict, notify: bool = True):
    next_email = _norm_email(email) or None
    prev = _norm_email(seat.email)
    actor = _norm_email(user.get("username"))
    organizer = _norm_email(project.organizer_email)
    seat.email = next_email
    if not next_email:
        return seat
    auto_accept = next_email == actor or next_email == organizer
    if next_email != prev:
        seat.invite_status = "accepted" if auto_accept else "pending"
        _upsert_project_role(
            db, project.id, next_email,
            role=seat.label or "Team Member",
            status="accepted" if seat.invite_status == "accepted" else "pending",
        )
        if notify and seat.invite_status == "pending":
            _notify(db, next_email, _invite_message(project.title))
    else:
        _upsert_project_role(
            db, project.id, next_email,
            role=seat.label or "Team Member",
            status=seat.invite_status or "pending",
        )
    return seat


def _upsert_login_user(db: Session, email: str, name: Optional[str] = None):
    email = _norm_email(email)
    if not email:
        return None
    now_str = datetime.utcnow().isoformat() + "Z"
    incoming_real = (name or "").strip() or email.split("@")[0].replace(".", " ").title()
    db_user = db.query(models.User).filter(models.User.email.ilike(email)).first()
    if db_user:
        db_user.last_login = now_str
        # Always record the verified real name from SSO / OAuth
        if incoming_real:
            db_user.real_name = incoming_real
        # Never overwrite custom display name if already set!
        if not getattr(db_user, "display_name", None):
            db_user.display_name = incoming_real
        # Keep name in sync with display_name
        db_user.name = db_user.display_name or db_user.real_name
    else:
        db_user = models.User(
            email=email,
            name=incoming_real,
            display_name=incoming_real,
            real_name=incoming_real,
            created_at=now_str,
            last_login=now_str,
        )
        db.add(db_user)
    db.commit()
    return db_user


def _mint_browser_session(request: Request, email: str, name: Optional[str] = None, real_name: Optional[str] = None) -> str:
    from auth import server_sessions
    email = _norm_email(email)
    display = name or (email.split("@")[0].capitalize() if email else "User")
    session_id = str(uuid.uuid4())
    is_admin = is_admin_email(email)
    server_sessions[session_id] = {
        "user": {
            "preferred_username": email,
            "email": email,
            "name": display,
            "displayName": display,
            "display_name": display,
            "real_name": real_name or display,
            "role": "admin" if is_admin else "Standard",
        },
        "token": "dev_mock_token",
    }
    request.session["session_id"] = session_id
    return session_id


XLSX_TASK_COLUMNS = [
    "title",
    "description",
    "assignee_email",
    "start_date",
    "target_date",
    "hard_deadline",
    "estimated_hours",
    "priority",
    "status",
    "parent_title",
]


def _xlsx_template_bytes() -> bytes:
    from openpyxl import Workbook
    wb = Workbook()
    ws = wb.active
    ws.title = "Tasks"
    ws.append(XLSX_TASK_COLUMNS)
    ws.append([
        "Example kickoff",
        "Optional notes",
        "member@example.org",
        "2026-09-01",
        "2026-09-10",
        "2026-09-15",
        4,
        "medium",
        "todo",
        "",
    ])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _cell_str(value) -> str:
    if value is None:
        return ""
    return str(value).strip()


def _serialize_org_role(role) -> dict:
    return {
        "id": role.id,
        "name": role.name,
        "globalPowers": parse_powers(role.global_powers),
        "allowedPages": parse_powers(role.allowed_pages),
        "locked": bool(role.locked),
    }


def _require_manage_org_roles(db: Session, user: dict):
    if not _has_global_power(db, user, "manage_org_roles"):
        raise HTTPException(status_code=403, detail="Forbidden: You cannot manage org titles")


def _apply_task_status(db: Session, user: dict, task, new_status: str):
    wanted = (new_status or "").strip()
    if not wanted:
        return
    low = wanted.lower()
    if low in ("in-progress", "done") and _open_blockers(db, task) and not _can_bypass_deps(db, user, task):
        raise HTTPException(status_code=400, detail="This task is waiting on unfinished work")
    old = (task.status or "")
    task.status = wanted
    if old.lower() != "done" and low == "done":
        waiting = db.query(models.Task).filter(models.Task.blocked_by_task_id == task.id).all()
        for parent in waiting:
            parent.blocked_by_task_id = None
            if (parent.status or "").lower() == "blocked":
                parent.status = "in-progress"


def _priority_rank(value: Optional[str]) -> int:
    return {"high": 0, "medium": 1, "low": 2}.get((value or "").strip().lower(), 9)


def _emails_who_can_approve_help(db: Session, req) -> set:
    emails = set()
    for role in db.query(models.OrgRole).all():
        if "approve_help_requests" in parse_powers(role.global_powers):
            for u in db.query(models.User).filter(models.User.org_role_id == role.id).all():
                if u.email:
                    emails.add(_norm_email(u.email))
    if not req.project_id:
        return emails
    project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == req.project_id).first()
    if not project:
        return emails
    seats = _ensure_seats_for_project(db, project)
    by_id = index_seats(seats)
    requester = _norm_email(req.requester_email)
    for seat in seats_for_email(seats, requester):
        parent_id = seat.parent_id
        seen = set()
        while parent_id and parent_id not in seen:
            seen.add(parent_id)
            parent = by_id.get(parent_id)
            if not parent:
                break
            if (parent.invite_status or "accepted") == "accepted" and "approve_requests" in seat_power_set(parent):
                if parent.email:
                    emails.add(_norm_email(parent.email))
            parent_id = parent.parent_id
    return emails


def _user_can_resolve_approval(db: Session, user: dict, req) -> bool:
    if _is_admin_user(user):
        return True
    email = _norm_email(user.get("username"))
    kind = (req.kind or "").strip().lower()
    if kind == "official_list":
        return _has_global_power(db, user, "approve_official_lists")
    if kind == "help":
        if _has_global_power(db, user, "approve_help_requests"):
            return True
        return email in _emails_who_can_approve_help(db, req)
    if kind == "calendar_view":
        payload = _as_payload_dict(req.payload)
        owner = _norm_email(payload.get("owner_email") or payload.get("ownerEmail"))
        return bool(owner) and email == owner
    if kind == "deadline_extension":
        task = db.query(models.Task).filter(models.Task.id == req.task_id).first()
        if task and task.assignor_email and _norm_email(task.assignor_email) == email:
            return True
        return _has_global_power(db, user, "approve_help_requests")
    if kind in ("task_assignment", "blocker_link"):
        return _has_global_power(db, user, "approve_help_requests")
    return False


def _parse_iso_dt(value) -> Optional[datetime]:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.replace(tzinfo=None) if value.tzinfo else value
    s = str(value).strip()
    if not s:
        return None
    try:
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        dt = datetime.fromisoformat(s)
        return dt.replace(tzinfo=None) if dt.tzinfo else dt
    except ValueError:
        return None


def _calendar_grant_for(db: Session, requester: str, owner: str):
    """Return the latest calendar_view approval row for requester→owner, if any."""
    requester = _norm_email(requester)
    owner = _norm_email(owner)
    if not requester or not owner:
        return None
    rows = (
        db.query(models.ApprovalRequest)
        .filter(
            models.ApprovalRequest.kind == "calendar_view",
            models.ApprovalRequest.requester_email == requester,
        )
        .order_by(models.ApprovalRequest.id.desc())
        .all()
    )
    for row in rows:
        payload = _as_payload_dict(row.payload)
        if _norm_email(payload.get("owner_email") or payload.get("ownerEmail")) == owner:
            return row
    return None


def _calendar_grant_active(row) -> bool:
    if not row or (row.status or "").lower() != "approved":
        return False
    payload = _as_payload_dict(row.payload)
    expires = _parse_iso_dt(payload.get("expires_at") or payload.get("expiresAt"))
    if expires and datetime.utcnow() > expires:
        return False
    return True


def _calendar_access_status(db: Session, requester: str, owner: str) -> dict:
    row = _calendar_grant_for(db, requester, owner)
    if not row:
        return {"status": "none"}
    payload = _as_payload_dict(row.payload)
    days = payload.get("days")
    expires_at = payload.get("expires_at") or payload.get("expiresAt")
    status = (row.status or "pending").lower()
    if status == "approved" and not _calendar_grant_active(row):
        status = "expired"
    return {
        "status": status,
        "days": days,
        "expires_at": expires_at,
        "request_id": row.id,
        "rejection_reason": row.rejection_reason,
    }


def _serialize_approval(db: Session, row) -> dict:
    payload = {}
    try:
        payload = json.loads(row.payload or "{}")
    except (TypeError, json.JSONDecodeError):
        payload = {}
    task_title = None
    if row.task_id:
        t = db.query(models.Task).filter(models.Task.id == row.task_id).first()
        task_title = t.title if t else None
    project_title = None
    if row.project_id:
        p = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == row.project_id).first()
        project_title = p.title if p else None
    return {
        "id": row.id,
        "kind": row.kind,
        "status": row.status,
        "requesterEmail": _norm_email(row.requester_email),
        "projectId": row.project_id,
        "projectTitle": project_title,
        "taskId": str(row.task_id) if row.task_id else None,
        "taskTitle": task_title,
        "payload": payload,
        "rejectionReason": row.rejection_reason,
        "resolvedBy": _norm_email(row.resolved_by) or None,
        "resolvedAt": _iso_utc(row.resolved_at) if row.resolved_at else None,
        "createdAt": _iso_utc(row.created_at) if row.created_at else None,
    }


def _is_cancelled_status(status: str) -> bool:
    if not status:
        return False
    s = status.lower()
    return "cancelled" in s or s == "declined"


def _is_pending_meeting_status(status: str) -> bool:
    """VIP / not-yet-accepted holds: still bookable, but flagged as a possible conflict."""
    if not status:
        return False
    s = status.lower()
    return "pending" in s


def _mark_meeting_tasks_cancelled(db: Session, meeting_id: int):
    """Hide attend/prep work when the parent meeting is cancelled or declined."""
    if not meeting_id:
        return []
    linked = db.query(models.Task).filter(models.Task.meeting_id == meeting_id).all()
    updated = []
    for t in linked:
        current = (t.status or "").lower()
        if "cancel" in current:
            continue
        t.status = "cancelled"
        updated.append(t)
    return updated


def _restore_meeting_tasks(db: Session, meeting_id: int):
    """Re-open attend/prep tasks that were cancelled only because the meeting was."""
    if not meeting_id:
        return []
    linked = db.query(models.Task).filter(models.Task.meeting_id == meeting_id).all()
    updated = []
    for t in linked:
        if "cancel" not in (t.status or "").lower():
            continue
        t.status = "todo"
        updated.append(t)
    return updated


def _apply_graph_event_times(meeting, ev) -> bool:
    changed = False
    ns = _parse_graph_datetime(ev.get("start")) if ev else None
    ne = _parse_graph_datetime(ev.get("end")) if ev else None
    if ns:
        naive_s = ns.replace(tzinfo=None)
        if meeting.start_time != naive_s:
            meeting.start_time = naive_s
            changed = True
    if ne:
        naive_e = ne.replace(tzinfo=None)
        if meeting.end_time != naive_e:
            meeting.end_time = naive_e
            changed = True
    return changed


def _live_status_for_graph_event(db: Session, meeting, ev) -> str:
    """Status to use when Graph still has a live (not isCancelled) event."""
    show_as = ((ev or {}).get("showAs") or "").strip().lower()
    has_vip = any(
        (t.priority or "").lower() == "high"
        for t in db.query(models.Task).filter(models.Task.meeting_id == meeting.id).all()
    )
    if has_vip and show_as == "tentative":
        return "Pending VIP Approval"
    return "Scheduled"


def _match_graph_event_by_title_time(meeting, graph_events):
    """calendarView ids often differ from the stored organizer id (attendee copy)."""
    title = (meeting.title or "").strip().lower()
    if not title or not meeting.start_time or not graph_events:
        return None
    for ev in graph_events:
        subject = (ev.get("subject") or "").strip().lower()
        if subject != title:
            continue
        ns = _parse_graph_datetime(ev.get("start"))
        if not ns:
            continue
        delta = abs((ns.replace(tzinfo=None) - meeting.start_time).total_seconds())
        if delta <= 120:
            return ev
    return None


def _normalize_graph_rsvp(resp: str) -> str:
    r = (resp or "").strip().lower()
    if r == "declined":
        return "declined"
    if r in ("accepted", "organizer"):
        return "accepted"
    if r in ("tentativelyaccepted", "tentative"):
        return "tentative"
    return "pending"


def _graph_attendee_responses(ev):
    rows = []
    if not ev:
        return rows, ""
    my = ((ev.get("responseStatus") or {}).get("response") or "").strip()
    for a in ev.get("attendees") or []:
        email = ((a.get("emailAddress") or {}).get("address") or "").strip().lower()
        resp = ((a.get("status") or {}).get("response") or "").strip()
        if email:
            rows.append((email, resp))
    return rows, my


def _set_assignment_rsvp(db: Session, meeting_id: int, email: str, resp: str) -> bool:
    if not meeting_id or not email:
        return False
    target = email.strip().lower()
    canonical = _normalize_graph_rsvp(resp)
    changed = False
    tasks = db.query(models.Task).filter(models.Task.meeting_id == meeting_id).all()
    for t in tasks:
        assigns = db.query(models.TaskAssignment).filter(models.TaskAssignment.task_id == t.id).all()
        for a in assigns:
            if a.email and a.email.lower() == target:
                current = getattr(a, "rsvp_status", None) or "pending"
                if current != canonical:
                    a.rsvp_status = canonical
                    changed = True
    return changed


def _apply_teams_rsvps(db: Session, meeting, ev, current_user_email: str):
    """Record Teams Accept/Decline on attendees. VIP decline cancels the whole meeting."""
    pairs, my_resp = _graph_attendee_responses(ev)
    changed = False
    vip_declined = False
    for email, resp in pairs:
        if _set_assignment_rsvp(db, meeting.id, email, resp):
            changed = True
        if _normalize_graph_rsvp(resp) == "declined" and _is_vip_attendee_email(db, meeting.id, email):
            vip_declined = True
    if current_user_email and my_resp:
        if _set_assignment_rsvp(db, meeting.id, current_user_email, my_resp):
            changed = True
        if _normalize_graph_rsvp(my_resp) == "declined" and _is_vip_attendee_email(db, meeting.id, current_user_email):
            vip_declined = True
    return changed, vip_declined


def _resolve_graph_event(meeting, graph_by_id, graph_events, token):
    """Prefer this user's calendarView (id, then title+time). GET by stored id last."""
    ev = graph_by_id.get(meeting.graph_event_id)
    if ev is None:
        ev = _match_graph_event_by_title_time(meeting, graph_events)
    if ev is None:
        ev = get_graph_event(token, meeting.graph_event_id, meeting.organizer_email)
    return ev


def _iso_utc(dt) -> str:
    if dt is None:
        return None
    iso = dt.isoformat()
    if iso.endswith("Z") or "+" in iso:
        return iso.replace("+00:00", "Z")
    return iso + "Z"


def _join_url_from_graph(graph_event: dict):
    if not graph_event:
        return None
    online = graph_event.get("onlineMeeting") or {}
    return online.get("joinUrl") or graph_event.get("onlineMeetingUrl")


def _persist_graph_event(meeting, graph_event: dict):
    event_id = (graph_event or {}).get("id")
    if not is_real_graph_event_id(event_id):
        raise HTTPException(status_code=502, detail="Teams event was not created (no Graph event id).")
    meeting.graph_event_id = event_id
    join_url = _join_url_from_graph(graph_event)
    if join_url:
        meeting.teams_join_url = join_url


def _create_or_skip_graph_event(token: str, title: str, start_time: str, end_time: str, attendees_list: list, prep_tasks: list = None, show_as: str = "busy"):
    if not is_live_graph_token(token):
        return None
    return create_meeting_event(token, title, start_time, end_time, attendees_list, 15, prep_tasks, show_as=show_as)


def _cancel_graph_for_meeting(meeting, user: dict = None, comment: str = "Cancelled from Sync Hub"):
    if not meeting or not is_real_graph_event_id(getattr(meeting, "graph_event_id", None)):
        return False
    token = (user or {}).get("token") if user else None
    ok = cancel_graph_event(token, meeting.organizer_email, meeting.graph_event_id, comment=comment)
    if not ok:
        logger.warning(
            "[Graph] Cancel did not land for meeting %s event %s — Sync will keep Cancelled and retry on next sync",
            getattr(meeting, "id", None),
            meeting.graph_event_id,
        )
    return ok


def _patch_graph_for_meeting(meeting, user: dict = None, start_time: str = None, end_time: str = None, show_as: str = None):
    if not meeting or not is_real_graph_event_id(getattr(meeting, "graph_event_id", None)):
        return
    token = (user or {}).get("token") if user else None
    patch_graph_event(token, meeting.organizer_email, meeting.graph_event_id, start_time=start_time, end_time=end_time, show_as=show_as)


def _meeting_attendee_emails(db: Session, meeting_id: int):
    tasks = db.query(models.Task).filter(models.Task.meeting_id == meeting_id).all()
    emails = []
    for t in tasks:
        if t.email:
            emails.append(t.email.lower())
        assignments = db.query(models.TaskAssignment).filter(models.TaskAssignment.task_id == t.id).all()
        for a in assignments:
            if a.email:
                emails.append(a.email.lower())
    return tasks, list(set(emails))


def _is_vip_attendee_email(db: Session, meeting_id: int, email: str) -> bool:
    if not email:
        return False
    target = email.strip().lower()
    tasks = db.query(models.Task).filter(models.Task.meeting_id == meeting_id).all()
    for t in tasks:
        if (t.priority or "").lower() == "high" and t.email and t.email.lower() == target:
            return True
        assignments = db.query(models.TaskAssignment).filter(models.TaskAssignment.task_id == t.id).all()
        for a in assignments:
            if a.is_vip and a.email and a.email.lower() == target:
                return True
    return False


def _norm_email(value: Optional[str]) -> str:
    if not value or not isinstance(value, str):
        return ""
    return value.strip().lower()


def _normalize_email_list(emails: Optional[List[str]]) -> List[str]:
    out: List[str] = []
    seen = set()
    for raw in emails or []:
        email = _norm_email(raw)
        if email and email not in seen:
            seen.add(email)
            out.append(email)
    return out


def _is_live_assignment(row) -> bool:
    return getattr(row, "left_at", None) is None


def _assignment_role(row) -> str:
    return (getattr(row, "role", None) or "original").strip().lower() or "original"


def _assignment_credit(row) -> float:
    share = getattr(row, "credit_share", None)
    if share is None:
        return 1.0
    try:
        return float(share)
    except (TypeError, ValueError):
        return 0.0


def _task_assignments(db: Session, task_id: int):
    return db.query(models.TaskAssignment).filter(models.TaskAssignment.task_id == task_id).all()


def _live_assignments(db: Session, task_id: int):
    return [a for a in _task_assignments(db, task_id) if _is_live_assignment(a)]


def _live_assignee_emails(db: Session, task_id: int) -> List[str]:
    return _normalize_email_list([a.email for a in _live_assignments(db, task_id)])


def _credited_emails(db: Session, task_id: int) -> List[str]:
    rows = _task_assignments(db, task_id)
    return _normalize_email_list([a.email for a in rows if a.email and _assignment_credit(a) > 0])


def _credit_entries(db: Session, task_id: int) -> List[dict]:
    entries = []
    seen = set()
    for row in _task_assignments(db, task_id):
        email = _norm_email(row.email)
        if not email or email in seen:
            continue
        seen.add(email)
        entries.append({
            "email": email,
            "role": _assignment_role(row),
            "creditShare": _assignment_credit(row),
            "leftAt": _iso_utc(row.left_at) if row.left_at else None,
        })
    return entries


def _task_assignment_fields(db: Session, task) -> dict:
    return {
        "assigneeIds": _live_assignee_emails(db, task.id),
        "creditedEmails": _credited_emails(db, task.id),
        "assignorEmail": _norm_email(task.assignor_email) or None,
        "credits": _credit_entries(db, task.id),
    }


def _user_is_current_assignee(db: Session, task_id: int, email: str) -> bool:
    target = _norm_email(email)
    if not target:
        return False
    return any(_norm_email(a.email) == target for a in _live_assignments(db, task_id))


def _user_can_mutate_task(user: dict, task, db: Session) -> bool:
    if _is_admin_user(user):
        return True
    email = _norm_email(user.get("username"))
    if task.assignor_email and _norm_email(task.assignor_email) == email:
        return True
    if _user_is_current_assignee(db, task.id, email):
        return True
    if task.project_id and (
        _has_seat_power(db, user, task.project_id, "assign_any_in_project")
        or _has_seat_power(db, user, task.project_id, "assign_in_subtree")
        or _has_seat_power(db, user, task.project_id, "see_all_project_tasks")
    ):
        return True
    return False


def _user_can_allocate_task(user: dict, task, db: Session) -> bool:
    if _is_admin_user(user):
        return True
    email = _norm_email(user.get("username"))
    if not task.project_id:
        return bool(task.assignor_email and _norm_email(task.assignor_email) == email)
    if _has_seat_power(db, user, task.project_id, "assign_any_in_project"):
        return True
    if _has_seat_power(db, user, task.project_id, "assign_in_subtree"):
        return True
    return False


def _user_can_request_help(user: dict, task, db: Session) -> bool:
    if _is_admin_user(user):
        return True
    if _has_global_power(db, user, "request_help"):
        if _user_is_current_assignee(db, task.id, user.get("username") or "") or (
            task.assignor_email and _norm_email(task.assignor_email) == _norm_email(user.get("username"))
        ):
            return True
    if task.project_id and _has_seat_power(db, user, task.project_id, "request_help"):
        return _user_is_current_assignee(db, task.id, user.get("username") or "") or (
            task.assignor_email and _norm_email(task.assignor_email) == _norm_email(user.get("username"))
        )
    return False


def _depends_on_ids(task) -> List[str]:
    raw = getattr(task, "depends_on", None) or ""
    return [p.strip() for p in str(raw).split(",") if p.strip()]


def _open_blockers(db: Session, task) -> List[models.Task]:
    blockers = []
    blocked_by = getattr(task, "blocked_by_task_id", None)
    ids = set(_depends_on_ids(task))
    if blocked_by:
        ids.add(str(blocked_by))
    for raw in ids:
        try:
            tid = int(raw)
        except (TypeError, ValueError):
            continue
        other = db.query(models.Task).filter(models.Task.id == tid).first()
        if other and (other.status or "").lower() != "done":
            blockers.append(other)
    return blockers


def _can_bypass_deps(db: Session, user: dict, task) -> bool:
    if _is_admin_user(user):
        return True
    if task.project_id and _has_seat_power(db, user, task.project_id, "bypass_task_dependencies"):
        return True
    return False


def _timeline_segments(db: Session, task) -> List[dict]:
    children = db.query(models.Task).filter(models.Task.parent_id == task.id).all()
    help_children = [c for c in children if getattr(c, "help_kind", None) in ("help", "major")]
    if not help_children:
        return []
    help_children.sort(key=lambda c: c.id)
    start = task.start_date or ""
    end = task.hard_deadline or task.target_date or ""
    segments = []
    me = _norm_email(task.assignor_email) or (_live_assignee_emails(db, task.id) or [""])[0]
    segments.append({
        "kind": "self",
        "email": me,
        "label": me.split("@")[0] if me else "me",
        "start": start,
        "end": help_children[0].start_date or help_children[0].hard_deadline or start,
    })
    for child in help_children:
        emails = _live_assignee_emails(db, child.id)
        who = emails[0] if emails else ""
        kind = child.help_kind or "help"
        segments.append({
            "kind": kind,
            "email": who,
            "label": ("Help · " + who.split("@")[0]) if kind == "help" and who else (who.split("@")[0] if who else "Help"),
            "taskId": str(child.id),
            "start": child.start_date or "",
            "end": child.hard_deadline or child.target_date or "",
        })
    last = help_children[-1]
    segments.append({
        "kind": "self",
        "email": me,
        "label": me.split("@")[0] if me else "me",
        "start": last.hard_deadline or last.target_date or last.start_date or "",
        "end": end,
    })
    return segments


def _serialize_task(db: Session, t, *, readonly: bool = False, user: dict = None) -> dict:
    assignment_fields = _task_assignment_fields(db, t)
    if readonly:
        return {
            "id": str(t.id),
            "title": t.title,
            "status": t.status,
            "assigneeIds": assignment_fields["assigneeIds"],
            "creditedEmails": assignment_fields["creditedEmails"],
            "assignorEmail": assignment_fields["assignorEmail"],
            "credits": assignment_fields["credits"],
            "is_dependency_readonly": True,
            "projectId": str(t.project_id) if t.project_id else None,
            "meetingId": str(t.meeting_id) if t.meeting_id else None,
        }
    meeting_title = "Manual Task"
    if t.meeting_id and t.meeting_id > 0:
        meeting = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == t.meeting_id).first()
        meeting_title = meeting.title if meeting else "Unknown Meeting"
    can_allocate = _user_can_allocate_task(user, t, db) if user else False
    can_help = _user_can_request_help(user, t, db) if user else False
    waiting = None
    blocked_by = getattr(t, "blocked_by_task_id", None)
    if blocked_by:
        child = db.query(models.Task).filter(models.Task.id == blocked_by).first()
        if child and (child.status or "").lower() != "done":
            names = _live_assignee_emails(db, child.id)
            waiting = names[0] if names else child.title
    return {
        "id": str(t.id),
        "projectId": str(t.project_id) if t.project_id else None,
        "meetingId": str(t.meeting_id) if t.meeting_id else None,
        "meeting": meeting_title,
        "title": t.title,
        "description": t.description,
        "status": t.status,
        "start": t.start_date or "",
        "targetDate": t.target_date or "",
        "due": t.hard_deadline or t.target_date or "",
        "hardDeadline": t.hard_deadline or "",
        "estimatedHours": t.estimated_hours,
        "priority": t.priority,
        "dependsOn": _depends_on_ids(t),
        "weight": t.weight,
        "assigneeIds": assignment_fields["assigneeIds"],
        "creditedEmails": assignment_fields["creditedEmails"],
        "assignorEmail": assignment_fields["assignorEmail"],
        "credits": assignment_fields["credits"],
        "sourceType": t.source_type,
        "sourceId": t.source_id,
        "parentId": str(t.parent_id) if t.parent_id else None,
        "helpKind": getattr(t, "help_kind", None),
        "blockedByTaskId": str(blocked_by) if blocked_by else None,
        "waitingOn": waiting,
        "officialStatus": getattr(t, "official_status", None) or "personal",
        "timelineSegments": _timeline_segments(db, t),
        "canAllocate": can_allocate,
        "canRequestHelp": can_help,
    }


def _user_can_see_task(db: Session, user: dict, t, assignee_emails: List[str], *, as_email: str) -> str:
    """Return 'full', 'readonly', or ''."""
    if (t.status or "").lower().find("cancel") >= 0:
        return ""
    official = (getattr(t, "official_status", None) or "personal").lower()
    email = _norm_email(as_email)
    is_assignee = email in [_norm_email(a) for a in assignee_emails]
    is_assignor = _norm_email(t.assignor_email) == email
    if official in ("draft", "pending_coo") and not (
        is_assignor or _is_admin_user(user) or _has_global_power(db, user, "approve_official_lists")
        or _has_global_power(db, user, "approve_help_requests")
    ):
        return ""
    if _is_admin_user(user):
        return "full"
    if is_assignee or is_assignor:
        return "full"
    if t.project_id and _can_view_all_projects(db, user):
        return "full"
    if t.project_id:
        project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == t.project_id).first()
        if not project:
            return ""
        if not _user_can_see_project(db, user, project):
            return ""
        powers = _seat_powers_for_user(db, t.project_id, email)
        seats = _project_seats(db, t.project_id)
        if "see_all_project_tasks" in powers:
            return "full"
        if "see_reports_tasks" in powers:
            reports = reports_emails(seats, email)
            if any(_norm_email(a) in reports for a in assignee_emails):
                return "full"
        if "see_peer_tasks" in powers:
            peers = peer_emails(seats, email)
            if any(_norm_email(a) in peers for a in assignee_emails):
                return "full"
        if "see_own_tasks" in powers and is_assignee:
            return "full"
        return ""
    return ""


def _log_assignment_event(
    db: Session,
    task_id: int,
    actor_email: str,
    action: str,
    subject_email: Optional[str] = None,
    detail: Optional[str] = None,
):
    db.add(models.TaskAssignmentEvent(
        task_id=task_id,
        actor_email=_norm_email(actor_email) or None,
        action=action,
        subject_email=_norm_email(subject_email) or None,
        detail=detail,
        created_at=datetime.utcnow(),
    ))


def _add_initial_assignees(db: Session, task_id: int, emails: Optional[List[str]], actor_email: str, is_vip: bool = False) -> List[str]:
    normalized = _normalize_email_list(emails)
    for i, email in enumerate(normalized):
        role = "original" if i == 0 else "helper"
        share = 1.0 if i == 0 else 0.0
        db.add(models.TaskAssignment(
            task_id=task_id,
            email=email,
            is_vip=is_vip if i == 0 else False,
            role=role,
            credit_share=share,
            rsvp_status="pending",
        ))
        _log_assignment_event(db, task_id, actor_email, "created" if i == 0 else "added", email)
    return normalized


def _apply_live_assignees(db: Session, task_id: int, new_emails: Optional[List[str]], actor_email: str) -> List[str]:
    """Replace the live assignee list without deleting history/credit rows."""
    desired = _normalize_email_list(new_emails)
    now = datetime.utcnow()
    rows = _task_assignments(db, task_id)
    current_by_email = {}
    all_by_email = {}
    for row in rows:
        email = _norm_email(row.email)
        if not email:
            continue
        if email not in all_by_email or (all_by_email[email].left_at is not None and row.left_at is None):
            all_by_email[email] = row
        if row.left_at is None:
            current_by_email[email] = row

    current_set = set(current_by_email)
    desired_set = set(desired)
    leaving = [email for email in current_by_email if email not in desired_set]
    joining = [email for email in desired if email not in current_set]
    is_transfer = bool(leaving) and bool(joining)

    for email in leaving:
        current_by_email[email].left_at = now
        _log_assignment_event(
            db, task_id, actor_email,
            "transferred_from" if is_transfer else "removed",
            email,
        )

    has_original = any(_assignment_role(row) == "original" for row in rows)
    for email in joining:
        existing = all_by_email.get(email)
        if existing is not None:
            existing.left_at = None
        else:
            role = "helper" if has_original else "original"
            share = 0.0 if has_original else 1.0
            db.add(models.TaskAssignment(
                task_id=task_id,
                email=email,
                role=role,
                credit_share=share,
                rsvp_status="pending",
            ))
            has_original = True
        _log_assignment_event(
            db, task_id, actor_email,
            "transferred_to" if is_transfer else "added",
            email,
        )
    db.flush()
    return desired


def _assignment_by_email(rows, email: str):
    target = _norm_email(email)
    live = None
    any_row = None
    for row in rows:
        if _norm_email(row.email) != target:
            continue
        any_row = row
        if row.left_at is None:
            live = row
    return live or any_row


def _add_helper_assignees(db: Session, task_id: int, emails: Optional[List[str]], actor_email: str) -> List[str]:
    desired = _normalize_email_list(emails)
    live = set(_live_assignee_emails(db, task_id))
    rows = _task_assignments(db, task_id)
    added = []
    for email in desired:
        if email in live:
            continue
        existing = _assignment_by_email(rows, email)
        if existing is not None:
            existing.left_at = None
            if _assignment_role(existing) != "original":
                existing.role = "helper"
        else:
            db.add(models.TaskAssignment(
                task_id=task_id,
                email=email,
                role="helper",
                credit_share=0.0,
                rsvp_status="pending",
            ))
        _log_assignment_event(db, task_id, actor_email, "added", email)
        added.append(email)
        live.add(email)
    db.flush()
    return added


def _transfer_task(db: Session, task_id: int, from_email: Optional[str], to_emails: Optional[List[str]], actor_email: str) -> List[str]:
    rows = _task_assignments(db, task_id)
    live_rows = [r for r in rows if r.left_at is None]
    source = None
    from_email = _norm_email(from_email)
    if from_email:
        source = next((r for r in live_rows if _norm_email(r.email) == from_email), None)
    if source is None:
        source = next((r for r in live_rows if _assignment_role(r) == "original"), None)
    if source is None and live_rows:
        source = live_rows[0]
    if source is not None:
        source.left_at = datetime.utcnow()
        _log_assignment_event(db, task_id, actor_email, "transferred_from", source.email)

    rows = _task_assignments(db, task_id)
    live = set(_live_assignee_emails(db, task_id))
    joined = []
    for email in _normalize_email_list(to_emails):
        if email in live:
            continue
        existing = _assignment_by_email(rows, email)
        if existing is not None:
            existing.left_at = None
            if _assignment_role(existing) != "original":
                existing.role = "helper"
        else:
            db.add(models.TaskAssignment(
                task_id=task_id,
                email=email,
                role="helper",
                credit_share=0.0,
                rsvp_status="pending",
            ))
        _log_assignment_event(db, task_id, actor_email, "transferred_to", email)
        joined.append(email)
        live.add(email)
    db.flush()
    return joined


def _as_payload_dict(payload) -> dict:
    if payload is None:
        return {}
    if isinstance(payload, str):
        try:
            parsed = json.loads(payload)
        except json.JSONDecodeError:
            return {"raw": payload}
        payload = parsed
    if isinstance(payload, list):
        return {"items": payload}
    if isinstance(payload, dict):
        return payload
    return {}


def _payload_emails(payload) -> List[str]:
    data = _as_payload_dict(payload)
    emails: List[str] = []
    for key in ("emails", "assignees", "people", "to", "to_emails"):
        val = data.get(key)
        if isinstance(val, str):
            emails.append(val)
        elif isinstance(val, list):
            emails.extend([item.get("email") if isinstance(item, dict) else item for item in val])
    for key in ("email", "to_email"):
        if data.get(key):
            emails.append(data.get(key))
    for item in data.get("items") or []:
        if isinstance(item, str) and "@" in item:
            emails.append(item)
        elif isinstance(item, dict) and item.get("email"):
            emails.append(item.get("email"))
    return _normalize_email_list(emails)


def _payload_titles(payload) -> List[str]:
    data = _as_payload_dict(payload)
    titles: List[str] = []
    for key in ("titles", "tasks", "children"):
        val = data.get(key)
        if isinstance(val, str) and val.strip():
            titles.append(val.strip())
        elif isinstance(val, list):
            for item in val:
                if isinstance(item, str) and item.strip():
                    titles.append(item.strip())
                elif isinstance(item, dict) and (item.get("title") or "").strip():
                    titles.append(item.get("title").strip())
    for item in data.get("items") or []:
        if isinstance(item, str) and item.strip() and "@" not in item:
            titles.append(item.strip())
        elif isinstance(item, dict) and (item.get("title") or "").strip():
            titles.append(item.get("title").strip())
    seen = set()
    out = []
    for title in titles:
        if title not in seen:
            seen.add(title)
            out.append(title)
    return out


def _serialize_allocation_request(row) -> dict:
    payload = row.payload
    if isinstance(payload, str) and payload:
        try:
            payload = json.loads(payload)
        except json.JSONDecodeError:
            pass
    return {
        "id": row.id,
        "taskId": row.task_id,
        "requesterEmail": row.requester_email,
        "kind": row.kind,
        "payload": payload,
        "note": row.note,
        "status": row.status,
        "resolvedBy": row.resolved_by,
        "resolvedAt": _iso_utc(row.resolved_at) if row.resolved_at else None,
        "createdAt": _iso_utc(row.created_at) if row.created_at else None,
    }


def _user_can_mutate_meeting(user: dict, meeting, db: Session) -> bool:
    if _is_admin_user(user):
        return True
    user_email = (user.get("username") or "").lower()
    if meeting.organizer_email and meeting.organizer_email.lower() == user_email:
        return True
    _, emails = _meeting_attendee_emails(db, meeting.id)
    return user_email in emails

# Pydantic Schemas
class AttendeeCreate(BaseModel):
    email: str
    is_vip: bool
    task_description: Optional[str] = None

class MeetingCreate(BaseModel):
    title: str
    agenda: Optional[str] = None
    date: str
    preferred_time: str
    duration: str
    priority: str
    lunch_protection: bool
    project_id: Optional[int] = None
    attendees: List[AttendeeCreate]

class StatusUpdate(BaseModel):
    status: str

@app.get("/")
def read_root():
    return {"message": "Welcome to sync-internal API"}

@app.get("/api/health")
def health_check():
    return {"status": "ok"}

@app.get("/api/auth/config")
def get_auth_config(request: Request):
    test_allowed = _test_auth_allowed()
    frontend_base = get_frontend_base_path()
    return {
        "allow_test_auth": test_allowed,
        "microsoft_oauth_enabled": MICROSOFT_OAUTH_ENABLED,
        "login_url": f"{frontend_base}/api/auth/login" if (MICROSOFT_OAUTH_ENABLED or not test_allowed) else f"{frontend_base}/dev-login",
        "dev_login_url": f"{frontend_base}/dev-login" if test_allowed else None,
    }

@app.get("/api/auth/login")
async def login(request: Request):
    if not MICROSOFT_OAUTH_ENABLED:
        if _test_auth_allowed():
            return RedirectResponse(url=get_frontend_url("/dev-login"))
        raise HTTPException(status_code=503, detail="Microsoft login is not configured")
    redirect_uri = resolve_oauth_redirect_uri(request, "/api/auth/callback")
    logger.info(f"[Auth] Initiating Microsoft OAuth login, redirect_uri={redirect_uri}")
    # form_post keeps Microsoft's login code out of the address bar. A long ?code= query is what the campus filter blocks.
    response_mode = os.getenv("MICROSOFT_RESPONSE_MODE", "form_post")
    return await oauth.microsoft.authorize_redirect(request, redirect_uri, response_mode=response_mode)

@app.api_route("/api/auth/callback", methods=["GET", "POST"])
@app.api_route("/api/auth/callback/", methods=["GET", "POST"])
async def auth_callback(request: Request, db: Session = Depends(get_db)):
    logger.info(f"[Auth] Processing Microsoft OAuth callback (method={request.method})")
    
    # Check if Microsoft Entra returned an error (support both GET query and POST form)
    error = request.query_params.get("error")
    error_desc = request.query_params.get("error_description", "")
    if not error and request.method == "POST":
        try:
            form_data = await request.form()
            error = form_data.get("error")
            error_desc = form_data.get("error_description", "")
        except Exception:
            pass

    if error:
        logger.error(f"[Auth] Microsoft OAuth returned error: error='{error}', description='{error_desc}'")
        error_msg = f"{error}: {error_desc}" if error_desc else error
        if _test_auth_allowed():
            return RedirectResponse(url=get_frontend_url(f"/dev-login?error={urllib.parse.quote(error_msg)}"), status_code=303)
        return RedirectResponse(url=get_frontend_url(f"/?auth_error={urllib.parse.quote(error_msg)}"), status_code=303)

    expected_redirect_uri = resolve_oauth_redirect_uri(request, "/api/auth/callback")
    logger.info(f"[Auth] Exchanging token with redirect_uri: {expected_redirect_uri}")

    token = None
    try:
        # Note: Do NOT pass redirect_uri keyword argument here.
        # Authlib automatically retrieves the redirect_uri stored in session state_data.
        token = await oauth.microsoft.authorize_access_token(request)
    except Exception as exc:
        err_desc = getattr(exc, "description", None) or getattr(exc, "error", None) or str(exc)
        logger.warning(f"[Auth] Standard OAuth token exchange failed ({err_desc}). Attempting direct code exchange fallback...")
        
        # Check for authorization code in query or post form
        code = request.query_params.get("code")
        if not code and request.method == "POST":
            try:
                form_data = await request.form()
                code = form_data.get("code")
            except Exception:
                pass
        
        if code and _client_id and _tenant_id:
            token_endpoint = f"https://login.microsoftonline.com/{_tenant_id}/oauth2/v2.0/token"
            token_payload = {
                "client_id": _client_id,
                "client_secret": os.getenv("CLIENT_SECRET"),
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": expected_redirect_uri,
            }
            # Include PKCE code_verifier if available in session state
            state_val = request.query_params.get("state")
            if state_val:
                state_entry = request.session.get(f"_state_microsoft_{state_val}")
                if isinstance(state_entry, dict) and "data" in state_entry:
                    verifier = state_entry["data"].get("code_verifier")
                    if verifier:
                        token_payload["code_verifier"] = verifier
            try:
                t_resp = requests.post(token_endpoint, data=token_payload, timeout=15)
                if t_resp.status_code == 200:
                    token = t_resp.json()
                    logger.info("[Auth] Direct token exchange fallback succeeded!")
                else:
                    logger.error(f"[Auth] Direct token exchange fallback returned {t_resp.status_code}: {t_resp.text}")
                    err_msg = f"OAuth exchange error: {err_desc}"
                    if _test_auth_allowed():
                        return RedirectResponse(url=get_frontend_url(f"/dev-login?error={urllib.parse.quote(err_msg)}"), status_code=303)
                    return RedirectResponse(url=get_frontend_url(f"/?auth_error={urllib.parse.quote(err_msg)}"), status_code=303)
            except Exception:
                err_msg = f"OAuth exchange error: {err_desc}"
                if _test_auth_allowed():
                    return RedirectResponse(url=get_frontend_url(f"/dev-login?error={urllib.parse.quote(err_msg)}"), status_code=303)
                return RedirectResponse(url=get_frontend_url(f"/?auth_error={urllib.parse.quote(err_msg)}"), status_code=303)
        else:
            logger.exception(f"[Auth] Error during authorize_access_token: {err_desc}")
            err_msg = f"OAuth exchange error: {err_desc}"
            if _test_auth_allowed():
                return RedirectResponse(url=get_frontend_url(f"/dev-login?error={urllib.parse.quote(err_msg)}"), status_code=303)
            return RedirectResponse(url=get_frontend_url(f"/?auth_error={urllib.parse.quote(err_msg)}"), status_code=303)

    user = token.get("userinfo") if token else None
    if not user and token and "access_token" in token:
        try:
            user = await oauth.microsoft.userinfo(token=token)
        except Exception as uerr:
            logger.warning(f"[Auth] Could not fetch userinfo endpoint: {uerr}")

        if not user:
            try:
                me_resp = requests.get(
                    "https://graph.microsoft.com/v1.0/me",
                    headers={"Authorization": f"Bearer {token['access_token']}"},
                    timeout=10,
                )
                if me_resp.status_code == 200:
                    me_json = me_resp.json()
                    user = {
                        "name": me_json.get("displayName") or (me_json.get("mail") or "").split("@")[0].capitalize(),
                        "email": me_json.get("mail") or me_json.get("userPrincipalName"),
                        "preferred_username": me_json.get("userPrincipalName") or me_json.get("mail"),
                        "sub": me_json.get("id"),
                    }
                    logger.info(f"[Auth] Retrieved user profile from Graph /v1.0/me: {user.get('email')}")
            except Exception as graph_err:
                logger.warning(f"[Auth] Could not fetch Graph /me: {graph_err}")

    if not user:
        logger.error(f"[Auth] Token exchange succeeded but failed to retrieve user profile: {token}")
        err_msg = "Failed to retrieve user profile from Microsoft."
        if _test_auth_allowed():
            return RedirectResponse(url=get_frontend_url(f"/dev-login?error={urllib.parse.quote(err_msg)}"), status_code=303)
        return RedirectResponse(url=get_frontend_url(f"/?auth_error={urllib.parse.quote(err_msg)}"), status_code=303)

    import uuid
    from auth import server_sessions
    session_id = str(uuid.uuid4())
    server_sessions[session_id] = {
        "user": dict(user),
        "token": token.get("access_token")
    }
    request.session["session_id"] = session_id
    
    # User tracking
    raw_email = user.get("preferred_username") or user.get("email") or user.get("name", "unknown")
    email = _norm_email(raw_email) if raw_email != "unknown" else "unknown"
    incoming_real_name = user.get("name")
    logger.info(f"[Auth] User authenticated successfully: email='{email}', incoming_real_name='{incoming_real_name}'")
    if email and email != "unknown":
        try:
            now_str = datetime.utcnow().isoformat() + "Z"
            db_user = db.query(models.User).filter(models.User.email.ilike(email)).first()
            if db_user:
                db_user.last_login = now_str
                if incoming_real_name:
                    db_user.real_name = incoming_real_name
                # Do NOT overwrite existing custom display_name!
                if not getattr(db_user, "display_name", None):
                    db_user.display_name = incoming_real_name or email.split("@")[0]
                db_user.name = db_user.display_name or db_user.real_name
            else:
                db_user = models.User(
                    email=email,
                    name=incoming_real_name or email.split("@")[0],
                    display_name=incoming_real_name or email.split("@")[0],
                    real_name=incoming_real_name or email.split("@")[0],
                    created_at=now_str,
                    last_login=now_str
                )
                db.add(db_user)
            db.commit()
            try:
                import mail_queue
                mail_queue.save_mailbox_token(db, email, token)
            except Exception as token_err:
                logger.warning("[Auth] Could not store mailbox sign-in: %s", token_err)

            # Update session user with the user's custom display name and real name!
            effective_display = db_user.display_name or db_user.name
            server_sessions[session_id]["user"]["displayName"] = effective_display
            server_sessions[session_id]["user"]["name"] = effective_display
            server_sessions[session_id]["user"]["display_name"] = effective_display
            server_sessions[session_id]["user"]["real_name"] = db_user.real_name
        except Exception as dberr:
            db.rollback()
            logger.error(f"[Auth] Error upserting user in DB (session still active): {dberr}")

    dashboard_redirect = get_frontend_url("/dashboard/")
    logger.info(f"[Auth] Redirecting authenticated user to dashboard: {dashboard_redirect}")
    return RedirectResponse(url=dashboard_redirect, status_code=303)

@app.get("/api/auth/logout")
async def logout(request: Request):
    from auth import server_sessions
    session_id = request.session.get("session_id")
    if session_id and session_id in server_sessions:
        del server_sessions[session_id]
    request.session.pop("session_id", None)
    home_redirect = get_frontend_url("/")
    logger.info(f"[Auth] User logged out, redirecting to: {home_redirect}")
    return RedirectResponse(url=home_redirect)


class DevLoginBody(BaseModel):
    email: str
    name: Optional[str] = None


def _require_dev_login():
    if not _test_auth_allowed():
        raise HTTPException(
            status_code=403,
            detail="Test authentication is disabled on this server. Please sign in via Microsoft 365."
        )


def _complete_dev_login(request: Request, db: Session, email: str, name: Optional[str] = None) -> str:
    _require_dev_login()
    email = _norm_email(email)
    if not email or "@" not in email:
        raise HTTPException(status_code=400, detail="A valid email is required")
    incoming_name = name or email.split("@")[0].replace(".", " ").title()
    db_user = _upsert_login_user(db, email, incoming_name)
    effective_name = (db_user.display_name or db_user.name or incoming_name) if db_user else incoming_name
    _mint_browser_session(request, email, effective_name, real_name=incoming_name)
    logger.info(f"[Auth] Dev login as {email}")
    return get_frontend_url("/dashboard")


@app.get("/api/auth/dev-login")
def dev_login_get(request: Request, email: Optional[str] = None, db: Session = Depends(get_db)):
    if not _test_auth_allowed():
        frontend_base = get_frontend_base_path()
        return RedirectResponse(url=f"{frontend_base}/api/auth/login")
    if not email:
        return RedirectResponse(url=get_frontend_url("/dev-login"))
    redirect = _complete_dev_login(request, db, email)
    return RedirectResponse(url=redirect)


@app.post("/api/auth/dev-login")
def dev_login_post(request: Request, body: DevLoginBody, db: Session = Depends(get_db)):
    redirect = _complete_dev_login(request, db, body.email, body.name)
    return {"status": "success", "redirect": redirect, "email": _norm_email(body.email)}


@app.get("/api/me")
def get_me(user: dict = Depends(get_current_user), db: Session = Depends(get_db)):
    payload = dict(user.get("user") or {})
    username = user.get("username") or payload.get("preferred_username") or payload.get("email") or payload.get("mail")
    username = _norm_email(username)
    payload["username"] = username
    payload["is_admin"] = _is_admin_user(user)
    role = _org_role_for_email(db, username or "")
    payload["orgRole"] = role.name if role else (payload.get("role") or "Standard")
    payload["orgRoleId"] = role.id if role else None
    payload["globalPowers"] = sorted(_global_powers_for_user(db, user))
    payload["allowedPages"] = parse_powers(role.allowed_pages) if role else []
    payload["role"] = payload["orgRole"]
    db_user = db.query(models.User).filter(models.User.email.ilike(username)).first() if username else None
    if db_user:
        eff_display = db_user.display_name or db_user.name or payload.get("name")
        eff_real = db_user.real_name or payload.get("name") or eff_display
        payload["name"] = eff_display
        payload["displayName"] = eff_display
        payload["display_name"] = eff_display
        payload["real_name"] = eff_real
        payload["realName"] = eff_real
        payload["photo_url"] = db_user.photo_url
        payload["bio"] = getattr(db_user, "bio", None)
        payload["job_title"] = getattr(db_user, "job_title", None)
    else:
        eff_name = payload.get("name") or (username.split("@")[0] if username else "User")
        payload["displayName"] = eff_name
        payload["display_name"] = eff_name
        payload["real_name"] = eff_name
        payload["realName"] = eff_name
        payload.setdefault("photo_url", None)
        payload.setdefault("bio", None)
        payload.setdefault("job_title", None)
    return payload


class ProfileUpdateBody(BaseModel):
    name: Optional[str] = None
    display_name: Optional[str] = None
    bio: Optional[str] = None
    job_title: Optional[str] = None


@app.get("/api/profile")
def get_profile(user: dict = Depends(get_current_user), db: Session = Depends(get_db)):
    email = _norm_email(user.get("username"))
    row = db.query(models.User).filter(models.User.email.ilike(email)).first()
    role = _org_role_for_email(db, email)
    session_user = user.get("user") or {}
    
    real_name = (row.real_name if row and row.real_name else None) or session_user.get("name") or (row.name if row else None) or email.split("@")[0]
    display_name = (row.display_name if row and row.display_name else None) or (row.name if row and row.name else None) or real_name

    return {
        "email": email,
        "name": display_name,
        "display_name": display_name,
        "real_name": real_name,
        "photo_url": row.photo_url if row else None,
        "bio": getattr(row, "bio", None) if row else None,
        "job_title": getattr(row, "job_title", None) if row else None,
        "orgRole": role.name if role else "Standard",
        "orgRoleId": role.id if role else None,
        "is_admin": _is_admin_user(user),
        "last_login": row.last_login if row else None,
        "created_at": row.created_at if row else None,
    }


@app.patch("/api/profile")
def update_profile(request: Request, body: ProfileUpdateBody, user: dict = Depends(get_current_user), db: Session = Depends(get_db)):
    email = _norm_email(user.get("username"))
    row = db.query(models.User).filter(models.User.email.ilike(email)).first()
    if not row:
        now_str = datetime.utcnow().isoformat() + "Z"
        row = models.User(email=email, name=email.split("@")[0], created_at=now_str, last_login=now_str)
        db.add(row)
        db.flush()
    new_name = body.display_name if body.display_name is not None else body.name
    if new_name is not None:
        name = new_name.strip()
        if not name:
            raise HTTPException(status_code=400, detail="Display name cannot be empty")
        if len(name) > 120:
            raise HTTPException(status_code=400, detail="Display name is too long")
        row.display_name = name
        row.name = name
        
        # Also update active server_session in memory so subsequent /me calls immediately reflect this
        from auth import server_sessions
        session_id = request.session.get("session_id") if hasattr(request, "session") else None
        if not session_id:
            session_id = request.cookies.get("session_id")
        if session_id and session_id in server_sessions:
            server_sessions[session_id].setdefault("user", {})
            server_sessions[session_id]["user"]["name"] = name
            server_sessions[session_id]["user"]["displayName"] = name
            server_sessions[session_id]["user"]["display_name"] = name

    if body.bio is not None:
        bio = body.bio.strip()
        if len(bio) > 500:
            raise HTTPException(status_code=400, detail="bio is too long (max 500)")
        row.bio = bio or None
    if body.job_title is not None:
        title = body.job_title.strip()
        if len(title) > 120:
            raise HTTPException(status_code=400, detail="job_title is too long")
        row.job_title = title or None
    db.commit()
    db.refresh(row)
    return get_profile(user=user, db=db)


@app.post("/api/profile/photo")
async def upload_profile_photo(
    file: UploadFile = File(...),
    user: dict = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    email = _norm_email(user.get("username"))
    content_type = (file.content_type or "").lower()
    if content_type not in ("image/jpeg", "image/png", "image/webp", "image/gif"):
        raise HTTPException(status_code=400, detail="Upload a JPEG, PNG, WebP, or GIF image")
    raw = await file.read()
    if len(raw) > 2 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Image must be under 2 MB")
    ext = {
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/webp": ".webp",
        "image/gif": ".gif",
    }.get(content_type, ".jpg")
    safe = email.replace("@", "_at_").replace(".", "_")
    import time
    filename = f"{safe}_{int(time.time())}{ext}"
    path = os.path.join(UPLOAD_DIR, filename)
    with open(path, "wb") as f:
        f.write(raw)
    photo_url = f"/uploads/avatars/{filename}"
    row = db.query(models.User).filter(models.User.email.ilike(email)).first()
    if not row:
        now_str = datetime.utcnow().isoformat() + "Z"
        row = models.User(email=email, name=email.split("@")[0], created_at=now_str, last_login=now_str)
        db.add(row)
    
    if row.photo_url:
        old_filename = os.path.basename(row.photo_url)
        old_path = os.path.join(UPLOAD_DIR, old_filename)
        if os.path.exists(old_path):
            try:
                os.remove(old_path)
            except Exception as e:
                logger.warning(f"Could not delete old profile photo: {e}")

    row.photo_url = photo_url
    db.commit()
    return {"status": "success", "photo_url": photo_url}

@app.delete("/api/profile/photo")
async def delete_profile_photo(
    user: dict = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    email = _norm_email(user.get("username"))
    row = db.query(models.User).filter(models.User.email.ilike(email)).first()
    if row and row.photo_url:
        old_filename = os.path.basename(row.photo_url)
        old_path = os.path.join(UPLOAD_DIR, old_filename)
        if os.path.exists(old_path):
            try:
                os.remove(old_path)
            except Exception as e:
                logger.warning(f"Could not delete old profile photo: {e}")
        row.photo_url = None
        db.commit()
    return {"status": "success"}


@app.post("/api/schedule")
async def schedule_meeting(meeting: MeetingCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    logger.info(f"[Meetings] Scheduling meeting: title='{meeting.title}', date={meeting.date}, time={meeting.preferred_time}, attendees={len(meeting.attendees)}")
    # Combine date and time for simplicity in this MVP
    try:
        start_datetime = datetime.strptime(f"{meeting.date} {meeting.preferred_time}", "%Y-%m-%d %H:%M")
    except ValueError:
        start_datetime = datetime.now() # Fallback

    has_vip = any(getattr(a, "is_vip", False) for a in meeting.attendees)
    
    # 1. Create the Meeting Event in SQLite
    db_meeting = models.MeetingEvent(
        title=meeting.title,
        start_time=start_datetime,
        location="Microsoft Teams (Auto)",
        status="Pending VIP Approval" if has_vip else "Scheduled",
        organizer_email=meeting.attendees[0].email if meeting.attendees else "unknown", # Fallback
        is_project=False,
        project_id=meeting.project_id
    )
    db.add(db_meeting)
    db.commit()
    db.refresh(db_meeting)

    # 2. Create the Attendees and Tasks
    for attendee in meeting.attendees:
        if attendee.email:
            db_attendee = models.Task(
                meeting_id=db_meeting.id,
                email=attendee.email,
                is_vip=attendee.is_vip,
                task_description=attendee.task_description
            )
            db.add(db_attendee)
            db.commit()
            db.refresh(db_attendee)

            task_dict = {
                "id": str(db_attendee.id),
                "title": db_attendee.task_description or f"Attend: {db_meeting.title}",
                "description": db_attendee.task_description,
                "status": "todo",
                "priority": "high" if db_attendee.is_vip else "medium",
                "meeting": db_meeting.title,
                "email": db_attendee.email,
                "assigneeIds": [db_attendee.email],
                "meetingId": str(db_meeting.id)
            }
            await event_hub.emit_task_event("task_created", task_dict, target_emails=[db_attendee.email], project_id=db_meeting.id)
    
    db.commit()

    # 3. If Pending VIP Approval, dispatch VIP confirmation email
    if has_vip:
        from graph import send_vip_confirmation_email
        for attendee in meeting.attendees:
            if attendee.is_vip and attendee.email:
                send_vip_confirmation_email("", attendee.email, db_meeting.id, db_meeting.title)

    logger.info(f"[Meetings] Successfully created meeting '{meeting.title}' (id={db_meeting.id})")

    return {
        "status": "success",
        "message": f"Successfully created meeting '{meeting.title}' and saved to SQLite.",
        "meeting_id": db_meeting.id
    }

class ProjectRoleCreate(BaseModel):
    email: str
    role: str

@app.get("/api/projects")
def get_projects(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    user_email = _norm_email(user.get("username"))
    roles = db.query(models.ProjectRole).filter(models.ProjectRole.email.ilike(user_email)).all()
    projects = db.query(models.MeetingEvent).filter(models.MeetingEvent.is_project == True).all()
    result = []
    for p in projects:
        if not _user_can_see_project(db, user, p):
            continue
        effective_role = "Owner" if _norm_email(p.organizer_email) == user_email else "Team Member"
        role_record = next((r for r in roles if r.project_id == p.id), None)
        if role_record:
            effective_role = role_record.role
        seats = _project_seats(db, p.id)
        mine = seats_for_email(seats, user_email)
        if mine and mine[0].label:
            effective_role = mine[0].label
        tasks = db.query(models.Task).filter(models.Task.project_id == p.id).all()
        total_tasks = len(tasks)
        done_tasks = len([t for t in tasks if t.status == "done"])
        result.append({
            "id": p.id,
            "title": p.title,
            "description": p.remark or "",
            "start_time": p.start_time.isoformat() + "Z" if p.start_time else None,
            "end_time": p.end_time.isoformat() + "Z" if p.end_time else None,
            "location": p.location,
            "status": p.status,
            "organizer_email": p.organizer_email,
            "my_role": effective_role,
            "total_tasks": total_tasks,
            "done_tasks": done_tasks,
            "myPowers": sorted(_seat_powers_for_user(db, p.id, user_email)),
        })
    return result

class ProjectCreate(BaseModel):
    title: str
    description: Optional[str] = None
    start_time: str
    end_time: Optional[str] = None
    location: str
    status: Optional[str] = "Active"

@app.post("/api/projects")
def create_project(project: ProjectCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    if not _has_global_power(db, user, "create_project"):
        raise HTTPException(status_code=403, detail="Forbidden: Your title cannot create projects")
    from datetime import datetime
    try:
        start_dt = datetime.fromisoformat(project.start_time.replace("Z", ""))
    except ValueError:
        start_dt = datetime.utcnow()
        
    end_dt = None
    if project.end_time:
        try:
            end_dt = datetime.fromisoformat(project.end_time.replace("Z", ""))
        except ValueError:
            pass

    owner_email = _norm_email(user.get("username"))
    db_project = models.MeetingEvent(
        title=project.title,
        remark=project.description,
        start_time=start_dt,
        end_time=end_dt,
        location=project.location,
        status=project.status or "Active",
        organizer_email=owner_email,
        is_project=True
    )
    db.add(db_project)
    db.commit()
    db.refresh(db_project)

    _upsert_project_role(db, db_project.id, owner_email, role="Owner", status="accepted")
    db.add(models.ProjectSeat(
        project_id=db_project.id,
        parent_id=None,
        email=owner_email,
        label="Owner",
        powers=dump_powers(DEFAULT_OWNER_POWERS),
        invite_status="accepted",
    ))
    db.commit()
    
    return {"status": "success", "project_id": db_project.id}

@app.get("/api/projects/{project_id}")
def get_project(project_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    user_email = _norm_email(user.get("username"))
    p = _get_project_or_404(db, project_id)
    _require_project_visible(db, user, p)
    _ensure_seats_for_project(db, p)
    role_record = db.query(models.ProjectRole).filter(
        models.ProjectRole.project_id == project_id,
        models.ProjectRole.email.ilike(user_email),
    ).first()
    effective_role = "Owner" if _norm_email(p.organizer_email) == user_email else (role_record.role if role_record else "Team Member")
    powers = _seat_powers_for_user(db, p.id, user_email)
    return {
        "id": p.id,
        "title": p.title,
        "start_time": p.start_time.isoformat() + "Z" if p.start_time else None,
        "location": p.location,
        "status": p.status,
        "organizer_email": p.organizer_email,
        "my_role": effective_role,
        "myPowers": sorted(powers),
        "canEditHierarchy": _user_can_edit_hierarchy(db, user, p),
        "canAnnounce": _is_admin_user(user) or "post_announcement" in powers,
        "canViewProgress": _is_admin_user(user) or "view_progress" in powers or _can_view_all_projects(db, user),
        "canInvite": _user_can_invite(db, user, p),
    }

@app.get("/api/projects/{project_id}/roles")
def get_project_roles(project_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    project = _get_project_or_404(db, project_id)
    _require_project_visible(db, user, project)
    roles = db.query(models.ProjectRole).filter(models.ProjectRole.project_id == project_id).all()
    return [{"id": r.id, "email": r.email, "role": r.role, "status": r.status} for r in roles]

class RoleCreate(BaseModel):
    email: str
    role: str

@app.post("/api/projects/{project_id}/roles")
def add_project_role(project_id: int, role_data: RoleCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    project = _get_project_or_404(db, project_id)
    if not _user_can_invite(db, user, project):
        raise HTTPException(status_code=403, detail="Forbidden: You cannot add members to this project")
    email = _norm_email(role_data.email)
    powers = DEFAULT_OWNER_POWERS if (role_data.role or "").lower() in ("owner", "po") else (
        DEFAULT_MANAGER_POWERS if (role_data.role or "").lower() in ("pm", "manager") else DEFAULT_LEAF_POWERS
    )
    existing = db.query(models.ProjectRole).filter(
        models.ProjectRole.project_id == project_id,
        models.ProjectRole.email.ilike(email),
    ).first()
    if existing and (existing.status or "") == "accepted":
        existing.role = role_data.role
        db.commit()
        return {"status": "success"}
    _upsert_project_role(db, project_id, email, role=role_data.role, status="pending")
    owner = db.query(models.ProjectSeat).filter(
        models.ProjectSeat.project_id == project_id,
        models.ProjectSeat.parent_id.is_(None),
    ).first()
    db.add(models.ProjectSeat(
        project_id=project_id,
        parent_id=owner.id if owner else None,
        email=email,
        label=role_data.role or "Member",
        powers=dump_powers(powers),
        invite_status="pending",
    ))
    _notify(db, email, f"You were invited to join project '{project.title}'")
    db.commit()
    return {"status": "success"}

@app.post("/api/projects/{project_id}/invites")
def invite_to_project(project_id: int, role_data: RoleCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    project = _get_project_or_404(db, project_id)
    if not _user_can_invite(db, user, project):
        raise HTTPException(status_code=403, detail="Forbidden: You cannot invite members to this project")
    email = _norm_email(role_data.email)
    existing = db.query(models.ProjectRole).filter(
        models.ProjectRole.project_id == project_id,
        models.ProjectRole.email.ilike(email),
    ).first()
    if existing and (existing.status or "") in ("pending", "accepted"):
        raise HTTPException(status_code=400, detail="User already in project or invited")
    powers = DEFAULT_OWNER_POWERS if (role_data.role or "").lower() in ("owner", "po") else (
        DEFAULT_MANAGER_POWERS if (role_data.role or "").lower() in ("pm", "manager") else DEFAULT_LEAF_POWERS
    )
    _upsert_project_role(db, project_id, email, role=role_data.role, status="pending")
    owner = db.query(models.ProjectSeat).filter(
        models.ProjectSeat.project_id == project_id,
        models.ProjectSeat.parent_id.is_(None),
    ).first()
    db.add(models.ProjectSeat(
        project_id=project_id,
        parent_id=owner.id if owner else None,
        email=email,
        label=role_data.role or "Member",
        powers=dump_powers(powers),
        invite_status="pending",
    ))
    _notify(db, email, f"You were invited to join project '{project.title}'")
    db.commit()
    return {"status": "success", "message": "Invited"}

@app.get("/api/projects/invites/pending")
def get_pending_invites(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    user_email = _norm_email(user.get("username"))
    invites = db.query(models.ProjectRole).filter(
        models.ProjectRole.email.ilike(user_email),
        models.ProjectRole.status == "pending"
    ).all()
    result = []
    seen_projects = set()
    for inv in invites:
        p = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == inv.project_id).first()
        if p:
            seen_projects.add(p.id)
            result.append({
                "id": inv.id,
                "project_id": p.id,
                "project_title": p.title,
                "role": inv.role,
                "source": "role",
                "organizer_email": p.organizer_email,
            })
    seat_invites = db.query(models.ProjectSeat).filter(
        models.ProjectSeat.email.ilike(user_email),
        models.ProjectSeat.invite_status == "pending",
    ).all()
    for seat in seat_invites:
        if seat.project_id in seen_projects:
            continue
        p = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == seat.project_id).first()
        if p:
            result.append({
                "id": f"seat-{seat.id}",
                "project_id": p.id,
                "project_title": p.title,
                "role": seat.label or "Member",
                "source": "seat",
                "seatId": seat.id,
                "organizer_email": p.organizer_email,
            })
    return result

class InviteUpdate(BaseModel):
    status: str # accepted or declined

@app.put("/api/projects/invites/{invite_id}")
def respond_to_invite(invite_id: str, update: InviteUpdate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    user_email = _norm_email(user.get("username"))
    status = (update.status or "").strip().lower()
    if status not in ("accepted", "declined"):
        raise HTTPException(status_code=400, detail="status must be accepted or declined")

    if str(invite_id).startswith("seat-"):
        try:
            seat_id = int(str(invite_id).split("-", 1)[1])
        except ValueError:
            raise HTTPException(status_code=404, detail="Invite not found")
        seat = db.query(models.ProjectSeat).filter(models.ProjectSeat.id == seat_id).first()
        if not seat:
            raise HTTPException(status_code=404, detail="Invite not found")
        if _norm_email(seat.email) != user_email and not _is_admin_user(user):
            raise HTTPException(status_code=403, detail="Forbidden: This invite is not for you")
        seat.invite_status = status
        project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == seat.project_id).first()
        if status == "accepted":
            _upsert_project_role(db, seat.project_id, user_email, role=seat.label or "Team Member", status="accepted")
            if project:
                _notify(db, project.organizer_email, f"{user_email} joined project '{project.title}'")
        else:
            role = db.query(models.ProjectRole).filter(
                models.ProjectRole.project_id == seat.project_id,
                models.ProjectRole.email.ilike(user_email),
                models.ProjectRole.status == "pending",
            ).first()
            if role:
                db.delete(role)
        db.commit()
        return {"status": "success"}

    try:
        rid = int(invite_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Invite not found")
    inv = db.query(models.ProjectRole).filter(models.ProjectRole.id == rid).first()
    if not inv:
        raise HTTPException(status_code=404, detail="Invite not found")
    if _norm_email(inv.email) != user_email and not _is_admin_user(user):
        raise HTTPException(status_code=403, detail="Forbidden: This invite is not for you")

    if status == "declined":
        seats = db.query(models.ProjectSeat).filter(
            models.ProjectSeat.project_id == inv.project_id,
            models.ProjectSeat.email.ilike(user_email),
            models.ProjectSeat.invite_status == "pending",
        ).all()
        for seat in seats:
            seat.invite_status = "declined"
        db.delete(inv)
    else:
        inv.status = "accepted"
        seats = db.query(models.ProjectSeat).filter(
            models.ProjectSeat.project_id == inv.project_id,
            models.ProjectSeat.email.ilike(user_email),
        ).all()
        for seat in seats:
            if (seat.invite_status or "") != "declined":
                seat.invite_status = "accepted"
        project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == inv.project_id).first()
        if project:
            _notify(db, project.organizer_email, f"{user_email} joined project '{project.title}'")
    db.commit()
    return {"status": "success"}

@app.delete("/api/projects/{project_id}/roles/{email}")
def remove_project_role(project_id: int, email: str, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    project = _get_project_or_404(db, project_id)
    if not _user_can_edit_hierarchy(db, user, project):
        raise HTTPException(status_code=403, detail="Forbidden: You cannot remove members")
    role = db.query(models.ProjectRole).filter(
        models.ProjectRole.project_id == project_id,
        models.ProjectRole.email.ilike(_norm_email(email)),
    ).first()
    if role:
        db.delete(role)
    seats = db.query(models.ProjectSeat).filter(
        models.ProjectSeat.project_id == project_id,
        models.ProjectSeat.email.ilike(_norm_email(email)),
    ).all()
    for seat in seats:
        seat.email = None
        seat.invite_status = "pending"
    db.commit()
    return {"status": "success"}


class SeatCreate(BaseModel):
    parent_id: Optional[int] = None
    email: Optional[str] = None
    label: Optional[str] = None
    powers: Optional[List[str]] = None
    notify: Optional[bool] = True


class SeatUpdate(BaseModel):
    parent_id: Optional[int] = None
    email: Optional[str] = None
    label: Optional[str] = None
    powers: Optional[List[str]] = None
    invite_status: Optional[str] = None
    notify: Optional[bool] = True


class SeatTreeNodeIn(BaseModel):
    id: Optional[int] = None
    clientId: str
    parentClientId: Optional[str] = None
    email: Optional[str] = None
    label: Optional[str] = None
    powers: Optional[List[str]] = None


class SeatTreeSave(BaseModel):
    nodes: List[SeatTreeNodeIn]


@app.get("/api/power-catalog")
def get_power_catalog(user: dict = Depends(get_current_user)):
    return {
        "orgGlobal": ORG_GLOBAL_POWERS,
        "seat": SEAT_POWERS,
        "defaults": {
            "owner": DEFAULT_OWNER_POWERS,
            "manager": DEFAULT_MANAGER_POWERS,
            "leaf": DEFAULT_LEAF_POWERS,
        },
    }


@app.get("/api/projects/{project_id}/seats")
def list_project_seats(project_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    project = _get_project_or_404(db, project_id)
    _require_project_visible(db, user, project)
    seats = _ensure_seats_for_project(db, project)
    return [_serialize_seat(s) for s in seats]


@app.post("/api/projects/{project_id}/seats")
def create_project_seat(project_id: int, body: SeatCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    project = _get_project_or_404(db, project_id)
    if not _user_can_edit_hierarchy(db, user, project):
        raise HTTPException(status_code=403, detail="Forbidden: You cannot edit this project's tree")
    _ensure_seats_for_project(db, project)
    email = _norm_email(body.email) or None
    powers = _sanitize_powers(body.powers if body.powers is not None else DEFAULT_LEAF_POWERS, SEAT_POWERS)
    if body.parent_id:
        parent = db.query(models.ProjectSeat).filter(
            models.ProjectSeat.id == body.parent_id,
            models.ProjectSeat.project_id == project_id,
        ).first()
        if not parent:
            raise HTTPException(status_code=400, detail="parent_id is not in this project")
    seat = models.ProjectSeat(
        project_id=project_id,
        parent_id=body.parent_id,
        email=None,
        label=body.label or "",
        powers=dump_powers(powers),
        invite_status="pending",
    )
    db.add(seat)
    db.flush()
    _apply_seat_assignment(db, project, seat, email, user, notify=body.notify is not False)
    db.commit()
    db.refresh(seat)
    return {"status": "success", "seat": _serialize_seat(seat)}


@app.put("/api/projects/{project_id}/seats/tree")
def save_project_seat_tree(project_id: int, body: SeatTreeSave, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    project = _get_project_or_404(db, project_id)
    if not _user_can_edit_hierarchy(db, user, project):
        raise HTTPException(status_code=403, detail="Forbidden: You cannot edit this project's tree")
    _ensure_seats_for_project(db, project)
    existing = {s.id: s for s in _project_seats(db, project_id)}
    owner = next((s for s in existing.values() if s.parent_id is None), None)
    nodes = body.nodes or []
    client_ids = [n.clientId for n in nodes]
    if len(client_ids) != len(set(client_ids)):
        raise HTTPException(status_code=400, detail="Duplicate clientId")

    client_to_seat = {}
    for node in nodes:
        seat = None
        if node.id:
            seat = existing.get(node.id)
            if not seat:
                raise HTTPException(status_code=400, detail=f"Unknown seat id {node.id}")
        if seat is None:
            seat = models.ProjectSeat(
                project_id=project_id,
                parent_id=None,
                email=None,
                label=node.label or "",
                powers=dump_powers(_sanitize_powers(node.powers if node.powers is not None else DEFAULT_LEAF_POWERS, SEAT_POWERS)),
                invite_status="pending",
            )
            db.add(seat)
            db.flush()
        else:
            if node.label is not None:
                seat.label = node.label
            if node.powers is not None:
                seat.powers = dump_powers(_sanitize_powers(node.powers, SEAT_POWERS))
        _apply_seat_assignment(db, project, seat, node.email, user, notify=False)
        client_to_seat[node.clientId] = seat
    db.flush()

    parent_of = {}
    for node in nodes:
        seat = client_to_seat[node.clientId]
        if owner and seat.id == owner.id:
            seat.parent_id = None
            continue
        if not node.parentClientId:
            seat.parent_id = None
            continue
        parent = client_to_seat.get(node.parentClientId)
        if not parent:
            raise HTTPException(status_code=400, detail="parentClientId is not in this tree")
        if parent.id == seat.id:
            raise HTTPException(status_code=400, detail="A seat cannot parent itself")
        parent_of[seat.id] = parent.id

    for seat_id, parent_id in parent_of.items():
        walk = parent_id
        seen = {seat_id}
        while walk:
            if walk in seen:
                raise HTTPException(status_code=400, detail="Tree cycle is not allowed")
            seen.add(walk)
            walk = parent_of.get(walk)

    for node in nodes:
        seat = client_to_seat[node.clientId]
        if owner and seat.id == owner.id:
            seat.parent_id = None
            continue
        if node.parentClientId:
            seat.parent_id = client_to_seat[node.parentClientId].id
        else:
            seat.parent_id = None

    keep_ids = {s.id for s in client_to_seat.values()}
    if owner:
        keep_ids.add(owner.id)

    for seat in list(existing.values()):
        if seat.id in keep_ids:
            continue
        children = db.query(models.ProjectSeat).filter(models.ProjectSeat.parent_id == seat.id).all()
        for child in children:
            child.parent_id = seat.parent_id
        db.delete(seat)

    db.commit()
    return {"status": "success", "seats": [_serialize_seat(s) for s in _project_seats(db, project_id)]}


@app.put("/api/projects/{project_id}/seats/{seat_id}")
def update_project_seat(project_id: int, seat_id: int, body: SeatUpdate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    project = _get_project_or_404(db, project_id)
    if not _user_can_edit_hierarchy(db, user, project):
        raise HTTPException(status_code=403, detail="Forbidden: You cannot edit this project's tree")
    seat = db.query(models.ProjectSeat).filter(
        models.ProjectSeat.id == seat_id,
        models.ProjectSeat.project_id == project_id,
    ).first()
    if not seat:
        raise HTTPException(status_code=404, detail="Seat not found")
    if body.parent_id is not None:
        if body.parent_id == seat.id:
            raise HTTPException(status_code=400, detail="A seat cannot parent itself")
        if body.parent_id:
            parent = db.query(models.ProjectSeat).filter(
                models.ProjectSeat.id == body.parent_id,
                models.ProjectSeat.project_id == project_id,
            ).first()
            if not parent:
                raise HTTPException(status_code=400, detail="parent_id is not in this project")
        seat.parent_id = body.parent_id or None
    if body.label is not None:
        seat.label = body.label
    if body.powers is not None:
        seat.powers = dump_powers(_sanitize_powers(body.powers, SEAT_POWERS))
    if body.email is not None:
        _apply_seat_assignment(db, project, seat, body.email, user, notify=body.notify is not False)
    if body.invite_status is not None:
        wanted = body.invite_status.strip().lower()
        if wanted in ("pending", "accepted", "declined"):
            seat.invite_status = wanted
            if seat.email and wanted == "accepted":
                _upsert_project_role(db, project_id, seat.email, role=seat.label or "Team Member", status="accepted")
    db.commit()
    db.refresh(seat)
    return {"status": "success", "seat": _serialize_seat(seat)}


@app.delete("/api/projects/{project_id}/seats/{seat_id}")
def delete_project_seat(project_id: int, seat_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    project = _get_project_or_404(db, project_id)
    if not _user_can_edit_hierarchy(db, user, project):
        raise HTTPException(status_code=403, detail="Forbidden: You cannot edit this project's tree")
    seat = db.query(models.ProjectSeat).filter(
        models.ProjectSeat.id == seat_id,
        models.ProjectSeat.project_id == project_id,
    ).first()
    if not seat:
        raise HTTPException(status_code=404, detail="Seat not found")
    children = db.query(models.ProjectSeat).filter(models.ProjectSeat.parent_id == seat.id).all()
    for child in children:
        child.parent_id = seat.parent_id
    db.delete(seat)
    db.commit()
    return {"status": "success"}


@app.post("/api/projects/{project_id}/seats/classic-template")
def apply_classic_template(project_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    project = _get_project_or_404(db, project_id)
    if not _user_can_edit_hierarchy(db, user, project):
        raise HTTPException(status_code=403, detail="Forbidden: You cannot edit this project's tree")
    seats = _ensure_seats_for_project(db, project)
    owner = next((s for s in seats if s.parent_id is None), None)
    if not owner:
        owner = models.ProjectSeat(
            project_id=project_id,
            parent_id=None,
            email=_norm_email(project.organizer_email),
            label="Owner",
            powers=dump_powers(DEFAULT_OWNER_POWERS),
            invite_status="accepted",
        )
        db.add(owner)
        db.flush()
    existing_labels = {(s.label or "").strip().lower() for s in seats}
    created = []
    def add_node(parent, label, powers):
        if label.lower() in existing_labels:
            return None
        node = models.ProjectSeat(
            project_id=project_id,
            parent_id=parent.id if parent else None,
            email=None,
            label=label,
            powers=dump_powers(powers),
            invite_status="pending",
        )
        db.add(node)
        db.flush()
        created.append(node)
        return node
    po = add_node(owner, "Project Owner", DEFAULT_OWNER_POWERS)
    pm = add_node(po or owner, "Project Manager", DEFAULT_MANAGER_POWERS)
    mgr = add_node(pm or po or owner, "Manager", DEFAULT_MANAGER_POWERS)
    add_node(mgr or pm or po or owner, "Team Member", DEFAULT_LEAF_POWERS)
    db.commit()
    seats = _project_seats(db, project_id)
    return {"status": "success", "seats": [_serialize_seat(s) for s in seats], "added": len(created)}


@app.post("/api/projects/{project_id}/seats/invite-all")
def invite_all_pending_seats(project_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    project = _get_project_or_404(db, project_id)
    if not _user_can_edit_hierarchy(db, user, project):
        raise HTTPException(status_code=403, detail="Forbidden: You cannot edit this project's tree")
    _ensure_seats_for_project(db, project)
    invited = 0
    skipped = 0
    for seat in _project_seats(db, project_id):
        email = _norm_email(seat.email)
        if not email:
            continue
        status = (seat.invite_status or "pending").strip().lower()
        if status != "pending":
            continue
        if email == _norm_email(project.organizer_email):
            continue
        _upsert_project_role(
            db, project_id, email,
            role=seat.label or "Team Member",
            status="pending",
        )
        if _has_project_invite_notification(db, email, project.title):
            skipped += 1
            continue
        _notify(db, email, _invite_message(project.title))
        invited += 1
    db.commit()
    return {"status": "success", "invited": invited, "alreadyNotified": skipped}


def _create_imported_task(
    db: Session,
    user: dict,
    project,
    title: str,
    description: str,
    status: str,
    start_date: Optional[str],
    target_date: Optional[str],
    hard_deadline: Optional[str],
    estimated_hours: int,
    priority: str,
    assignees: Optional[List[str]],
    parent_id: Optional[int],
):
    extra = [e for e in _normalize_email_list(assignees) if e != _norm_email(user.get("username"))]
    if extra and not (
        _has_seat_power(db, user, project.id, "assign_any_in_project")
        or _has_seat_power(db, user, project.id, "assign_in_subtree")
        or _is_admin_user(user)
    ):
        raise HTTPException(status_code=403, detail="Forbidden: You cannot assign other people. Raise a help request instead.")
    wanted_status = (status or "todo").strip() or "todo"
    db_task = models.Task(
        project_id=project.id,
        title=title,
        description=description or "",
        status=wanted_status,
        start_date=start_date or None,
        target_date=target_date or None,
        hard_deadline=hard_deadline or None,
        estimated_hours=estimated_hours or 0,
        priority=(priority or "medium").strip() or "medium",
        depends_on="",
        weight=1,
        assignor_email=_norm_email(user.get("username")),
        source_type="xlsx",
        parent_id=parent_id,
        official_status="personal",
    )
    db.add(db_task)
    db.flush()
    if assignees:
        _add_initial_assignees(db, db_task.id, assignees, user.get("username") or "")
    return db_task


@app.get("/api/projects/{project_id}/tasks/import-template.xlsx")
def download_task_import_template(project_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    project = _get_project_or_404(db, project_id)
    if not _user_can_edit_hierarchy(db, user, project):
        raise HTTPException(status_code=403, detail="Forbidden: You cannot edit this project's tree")
    data = _xlsx_template_bytes()
    return StreamingResponse(
        io.BytesIO(data),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=task-import-template.xlsx"},
    )


@app.post("/api/projects/{project_id}/tasks/import-xlsx")
async def import_project_tasks_xlsx(
    project_id: int,
    dry_run: bool = False,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    project = _get_project_or_404(db, project_id)
    if not _user_can_edit_hierarchy(db, user, project):
        raise HTTPException(status_code=403, detail="Forbidden: You cannot edit this project's tree")
    filename = (file.filename or "").lower()
    if not filename.endswith(".xlsx"):
        raise HTTPException(status_code=400, detail="Upload an .xlsx file")
    from openpyxl import load_workbook
    raw = await file.read()
    try:
        wb = load_workbook(io.BytesIO(raw), data_only=True)
    except Exception:
        raise HTTPException(status_code=400, detail="Could not read Excel file")
    ws = wb.active
    rows = list(ws.iter_rows(values_only=True))
    if not rows:
        raise HTTPException(status_code=400, detail="Spreadsheet is empty")
    headers = [_cell_str(c).lower().replace(" ", "_") for c in rows[0]]
    col_index = {name: i for i, name in enumerate(headers) if name}
    if "title" not in col_index:
        raise HTTPException(status_code=400, detail="Spreadsheet must include a title column")

    title_to_id = {}
    existing_tasks = db.query(models.Task).filter(models.Task.project_id == project_id).all()
    for task in existing_tasks:
        key = (task.title or "").strip().lower()
        if key:
            title_to_id[key] = task.id

    created = 0
    errors = []
    parsed_rows = []

    def col(row, name: str) -> str:
        idx = col_index.get(name)
        if idx is None or idx >= len(row):
            return ""
        return _cell_str(row[idx])

    for excel_row, row in enumerate(rows[1:], start=2):
        row_data = {
            "row_num": excel_row,
            "title": col(row, "title"),
            "description": col(row, "description"),
            "assignee_email": col(row, "assignee_email"),
            "parent_title": col(row, "parent_title"),
            "status": col(row, "status") or "todo",
            "start_date": col(row, "start_date"),
            "target_date": col(row, "target_date"),
            "hard_deadline": col(row, "hard_deadline"),
            "estimated_hours": col(row, "estimated_hours"),
            "priority": col(row, "priority") or "medium",
            "is_valid": True,
            "error_msg": None
        }

        title = row_data["title"]
        if not title:
            if not any(_cell_str(c) for c in (row or [])):
                continue
            errors.append({"row": excel_row, "message": "title is required"})
            row_data["is_valid"] = False
            row_data["error_msg"] = "title is required"
            parsed_rows.append(row_data)
            continue
        
        parent_title = row_data["parent_title"]
        parent_id = title_to_id.get(parent_title.lower()) if parent_title else None
        if parent_title and not parent_id:
            msg = f"parent_title '{parent_title}' was not found"
            errors.append({"row": excel_row, "message": msg})
            row_data["is_valid"] = False
            row_data["error_msg"] = msg
            
        hours_raw = row_data["estimated_hours"]
        try:
            estimated_hours = int(float(hours_raw)) if hours_raw else 0
        except ValueError:
            estimated_hours = 0
            errors.append({"row": excel_row, "message": "estimated_hours must be a number"})
            row_data["is_valid"] = False
            row_data["error_msg"] = "estimated_hours must be a number"

        assignee = row_data["assignee_email"]
        assignees = [assignee] if assignee else None

        if dry_run:
            if row_data["is_valid"]:
                title_to_id[title.lower()] = -1 # mock id
            parsed_rows.append(row_data)
            continue

        if not row_data["is_valid"]:
            parsed_rows.append(row_data)
            continue

        try:
            task = _create_imported_task(
                db,
                user,
                project,
                title=title,
                description=row_data["description"],
                status=row_data["status"],
                start_date=row_data["start_date"] or None,
                target_date=row_data["target_date"] or None,
                hard_deadline=row_data["hard_deadline"] or None,
                estimated_hours=estimated_hours,
                priority=row_data["priority"],
                assignees=assignees,
                parent_id=parent_id,
            )
            db.commit()
            title_to_id[title.lower()] = task.id
            created += 1
            parsed_rows.append(row_data)
        except HTTPException as exc:
            db.rollback()
            msg = exc.detail if isinstance(exc.detail, str) else str(exc.detail)
            errors.append({"row": excel_row, "message": msg})
            row_data["is_valid"] = False
            row_data["error_msg"] = msg
            parsed_rows.append(row_data)
        except Exception as exc:
            db.rollback()
            errors.append({"row": excel_row, "message": str(exc)})
            row_data["is_valid"] = False
            row_data["error_msg"] = str(exc)
            parsed_rows.append(row_data)

    return {"status": "success", "created": created, "errors": errors, "parsed_rows": parsed_rows}


@app.get("/api/meetings")
def get_meetings(email: Optional[str] = None, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    user_email = user["username"].lower()
    is_admin = is_admin_email(user_email) or (user.get("user", {}).get("role") or "").lower() == "admin"
    query = db.query(models.MeetingEvent).filter(models.MeetingEvent.is_project == False)
    
    target_email = email.strip().lower() if (is_admin and email) else user_email
    
    # Find meetings where user is an attendee
    attendee_records = db.query(models.Task.meeting_id).join(models.TaskAssignment).filter(models.TaskAssignment.email.ilike(target_email)).all()
    meeting_ids_as_attendee = [r[0] for r in attendee_records]
    
    # Filter: Either organizer OR in attendee list
    query = query.filter(
        (models.MeetingEvent.organizer_email.ilike(target_email)) |
        (models.MeetingEvent.id.in_(meeting_ids_as_attendee))
    )
        
    meetings = query.order_by(models.MeetingEvent.start_time.asc()).all()
    
    from datetime import datetime
    now = datetime.utcnow()
    
    result = []
    for m in meetings:
        # Auto-close past meetings
        if m.end_time and m.end_time < now and m.status not in ["Past", "Cancelled"]:
            m.status = "Past"
            db.commit()
            
        user_email_lower = user_email
        is_organizer = (m.organizer_email.lower() == user_email_lower) if m.organizer_email else False
        # Get all attendees for this meeting
        attendees = db.query(models.Task).filter(models.Task.meeting_id == m.id).all()
        
        vip_task = next((a for a in attendees if a.email and a.email.lower() == user_email_lower and (a.priority == "high")), None)
        is_vip = vip_task is not None
        
        result.append({
            "id": m.id,
            "title": m.title,
            "start_time": m.start_time.isoformat() + "Z" if m.start_time else None,
            "end_time": m.end_time.isoformat() + "Z" if m.end_time else None,
            "location": m.location,
            "status": m.status,
            "organizer_email": m.organizer_email,
            "is_organizer": is_organizer,
            "is_vip": is_vip,
            "attendees": [{
                "email": a.email,
                "is_vip": (a.priority == "high"),
                "rsvp": (a.assignments[0].rsvp_status if a.assignments and getattr(a.assignments[0], "rsvp_status", None) else "pending"),
            } for a in attendees],
            "remark": m.remark,
            "graph_event_id": m.graph_event_id,
            "teams_join_url": m.teams_join_url,
            "source": "app",
        })
        
    return result

@app.get("/api/sync-calendar")
def sync_calendar(user: dict = Depends(get_current_user), db: Session = Depends(get_db)):
    """
    Two-way calendar sync with Microsoft Graph / Teams.

    Sync owns cancels it already wrote (Cancelled / Declined). Graph must not un-cancel them.
    If Teams still has a live copy, we push cancel again.

    Teams owns organizer cancels (isCancelled) and attendee RSVPs:
    - isCancelled → local Cancelled
    - VIP declined in Teams → local Declined + Graph cancel
    - non-VIP declined → record RSVP only; meeting stays scheduled
    Missing from this user's calendarView is not a cancel (attendee vs organizer ids).
    Outlook-only events stay overlays, not MeetingEvent rows.
    """
    from datetime import timedelta
    token = user["token"]
    if not is_live_graph_token(token):
        return {"status": "success", "message": "Calendar sync skipped (no live Graph token)", "updated": 0}

    try:
        graph_events = fetch_user_calendar(token)
    except GraphAPIError as e:
        raise HTTPException(status_code=502, detail=str(e))

    graph_by_id = {}
    for ev in graph_events:
        eid = ev.get("id")
        if eid:
            graph_by_id[eid] = ev

    now = datetime.utcnow()
    window_start = now - timedelta(days=14)
    window_end = now + timedelta(days=14)
    local_meetings = db.query(models.MeetingEvent).filter(
        models.MeetingEvent.is_project == False,
        models.MeetingEvent.graph_event_id.isnot(None),
        models.MeetingEvent.start_time >= window_start,
        models.MeetingEvent.start_time <= window_end,
    ).all()

    user_email = (user.get("username") or "").lower()
    updated = 0
    for m in local_meetings:
        if not is_real_graph_event_id(m.graph_event_id):
            continue
        ev = _resolve_graph_event(m, graph_by_id, graph_events, token)

        if _is_cancelled_status(m.status):
            # Hub/Sync already cancelled. Never restore from a still-live Teams copy.
            if ev and not ev.get("isCancelled"):
                _cancel_graph_for_meeting(m, user)
                updated += 1
            continue

        if not ev:
            continue

        if ev.get("isCancelled"):
            m.status = "Cancelled"
            _mark_meeting_tasks_cancelled(db, m.id)
            updated += 1
            continue

        rsvp_changed, vip_declined = _apply_teams_rsvps(db, m, ev, user_email)
        if vip_declined:
            m.status = "Declined"
            _cancel_graph_for_meeting(m, user, comment="VIP declined in Teams")
            _mark_meeting_tasks_cancelled(db, m.id)
            updated += 1
            continue

        changed = _apply_graph_event_times(m, ev)
        if rsvp_changed or changed:
            updated += 1

    db.commit()
    return {"status": "success", "message": "Calendar synced with Microsoft Graph", "updated": updated}

@app.get("/api/pending-approvals")
def get_pending_approvals(email: Optional[str] = None, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    user_email = user["username"].lower()
    is_admin = is_admin_email(user_email) or (user.get("user", {}).get("role") or "").lower() == "admin"
    
    if is_admin and not email:
        return db.query(models.MeetingEvent).filter(
            models.MeetingEvent.status == "Pending VIP Approval"
        ).all()

    target_email = email.strip().lower() if (is_admin and email) else user_email

    # Find meetings where this user is an attendee and is_vip=True
    pending_tasks = db.query(models.Task).join(models.TaskAssignment).filter(
        models.TaskAssignment.email.ilike(target_email),
        (models.Task.priority == "high")
    ).all()
    
    pending_meeting_ids = [t.meeting_id for t in pending_tasks]
    
    # No longer including organizer meetings in pending approvals
    # because they cannot approve it, only the VIP can.
    all_meeting_ids = list(set(pending_meeting_ids))
    
    if not all_meeting_ids:
        return []
        
    meetings = db.query(models.MeetingEvent).filter(
        models.MeetingEvent.id.in_(all_meeting_ids),
        models.MeetingEvent.status == "Pending VIP Approval"
    ).all()
    
    result = []
    for m in meetings:
        attendees = db.query(models.Task).filter(models.Task.meeting_id == m.id).all()
        result.append({
            "id": m.id,
            "title": m.title,
            "start_time": m.start_time.isoformat() + "Z" if m.start_time else None,
            "end_time": m.end_time.isoformat() + "Z" if m.end_time else None,
            "status": m.status,
            "organizer_email": m.organizer_email,
            "attendees": [{
                "email": a.email,
                "is_vip": (a.priority == "high"),
                "task_description": a.title,
                "rsvp": (a.assignments[0].rsvp_status if a.assignments and getattr(a.assignments[0], "rsvp_status", None) else "pending"),
            } for a in attendees],
        })
        
    return result
class WebhookPayload(BaseModel):
    meeting_id: int
    action: str # "cancel", "reschedule", "confirm"
    start_time: Optional[str] = None
    end_time: Optional[str] = None

@app.post("/api/webhooks/graph")
def handle_graph_webhook(payload: WebhookPayload, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """
    Receives push notifications from Microsoft Graph when meetings change.
    (This simulates the webhook payload for MVP purposes).
    """
    meeting = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == payload.meeting_id).first()
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")
        
    if payload.action == "cancel":
        meeting.status = "Cancelled"
    elif payload.action == "confirm":
        meeting.status = "Scheduled"
    elif payload.action == "reschedule":
        from datetime import datetime
        try:
            if payload.start_time:
                meeting.start_time = datetime.fromisoformat(payload.start_time.replace("Z", ""))
            if payload.end_time:
                meeting.end_time = datetime.fromisoformat(payload.end_time.replace("Z", ""))
        except ValueError:
            pass
            
    db.commit()
    return {"status": "success", "message": f"Webhook processed: {payload.action}"}
from fastapi.responses import HTMLResponse

class CalendarAccessRequestBody(BaseModel):
    owner_email: str
    days: int = 7


@app.post("/api/calendar-access/request")
def request_calendar_access(
    body: CalendarAccessRequestBody,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    requester = _norm_email(user.get("username"))
    owner = _norm_email(body.owner_email)
    days = int(body.days or 7)
    if days not in (5, 7):
        raise HTTPException(status_code=400, detail="days must be 5 or 7")
    if not owner or "@" not in owner:
        raise HTTPException(status_code=400, detail="A valid owner_email is required")
    if owner == requester:
        raise HTTPException(status_code=400, detail="Cannot request access to your own calendar")

    existing = _calendar_grant_for(db, requester, owner)
    if existing and (existing.status or "").lower() == "pending":
        return {"status": "pending", "request": _serialize_approval(db, existing)}
    if existing and _calendar_grant_active(existing):
        return {"status": "approved", "request": _serialize_approval(db, existing)}

    import pytz
    ist = pytz.timezone("Asia/Kolkata")
    start = datetime.now(ist).date()
    end = start + timedelta(days=days - 1)
    payload = {
        "owner_email": owner,
        "days": days,
        "from": start.isoformat(),
        "to": end.isoformat(),
    }
    row = models.ApprovalRequest(
        kind="calendar_view",
        status="pending",
        requester_email=requester,
        payload=json.dumps(payload),
    )
    db.add(row)
    _notify(
        db,
        owner,
        f"{requester} asked to view your calendar for the next {days} days.",
    )
    db.commit()
    db.refresh(row)
    return {"status": "pending", "request": _serialize_approval(db, row)}


@app.get("/api/calendar-access/status")
def calendar_access_status(
    owner_email: str,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    requester = _norm_email(user.get("username"))
    owner = _norm_email(owner_email)
    if not owner:
        raise HTTPException(status_code=400, detail="owner_email is required")
    if owner == requester:
        return {"status": "approved", "days": 7, "expires_at": None, "request_id": None, "self": True}
    return _calendar_access_status(db, requester, owner)


@app.get("/api/members/{email}/availability")
def get_member_availability(
    email: str,
    days: Optional[int] = 1,
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """
    Returns busy blocks for a teammate (times only, no titles).
    Today (days=1) is visible to authenticated teammates.
    Multi-day ranges require self, admin, or an active calendar_view grant.
    """
    import pytz

    target = _norm_email(email)
    viewer = _norm_email(user.get("username"))
    if not target:
        raise HTTPException(status_code=400, detail="email is required")

    ist = pytz.timezone("Asia/Kolkata")
    today = datetime.now(ist).date()

    range_days = int(days or 1)
    if from_date or to_date:
        try:
            start_date = datetime.fromisoformat(from_date).date() if from_date else today
            end_date = datetime.fromisoformat(to_date).date() if to_date else start_date
        except ValueError:
            raise HTTPException(status_code=400, detail="from_date/to_date must be YYYY-MM-DD")
        range_days = (end_date - start_date).days + 1
    else:
        range_days = max(1, min(int(days or 1), 7))
        start_date = today
        end_date = today + timedelta(days=range_days - 1)

    if range_days > 7:
        raise HTTPException(status_code=400, detail="Availability window cannot exceed 7 days")

    is_self = target == viewer
    is_admin = _is_admin_user(user)
    multi_day = range_days > 1

    if multi_day and not (is_self or is_admin):
        grant = _calendar_grant_for(db, viewer, target)
        if not _calendar_grant_active(grant):
            raise HTTPException(
                status_code=403,
                detail="Calendar view not granted. Request access from this teammate first.",
            )
        payload = _as_payload_dict(grant.payload)
        granted_days = int(payload.get("days") or 7)
        if range_days > granted_days:
            raise HTTPException(
                status_code=403,
                detail=f"Granted access covers only {granted_days} days",
            )

    start_of_range = datetime.combine(start_date, dt_time(0, 0))
    end_of_range = datetime.combine(end_date, dt_time(23, 59, 59))

    # Meetings where they are an attendee
    attendee_tasks = (
        db.query(models.Task)
        .join(models.TaskAssignment)
        .filter(models.TaskAssignment.email.ilike(target))
        .all()
    )
    meeting_ids = {t.meeting_id for t in attendee_tasks if t.meeting_id}

    # Meetings they organize
    organized = (
        db.query(models.MeetingEvent)
        .filter(
            models.MeetingEvent.organizer_email.ilike(target),
            models.MeetingEvent.start_time >= start_of_range,
            models.MeetingEvent.start_time <= end_of_range,
        )
        .all()
    )
    for m in organized:
        meeting_ids.add(m.id)

    meetings = []
    if meeting_ids:
        meetings = (
            db.query(models.MeetingEvent)
            .filter(
                models.MeetingEvent.id.in_(list(meeting_ids)),
                models.MeetingEvent.start_time >= start_of_range,
                models.MeetingEvent.start_time <= end_of_range,
            )
            .all()
        )

    busy_blocks = []
    seen = set()
    for m in meetings:
        if _is_cancelled_status(m.status or ""):
            continue
        start_iso = (m.start_time.isoformat() + "Z") if m.start_time else None
        end_iso = (m.end_time.isoformat() + "Z") if m.end_time else None
        key = (start_iso, end_iso)
        if not start_iso or key in seen:
            continue
        seen.add(key)
        busy_blocks.append({"start": start_iso, "end": end_iso})

    # Best-effort Graph free/busy when the viewer has a live token
    token = user.get("token")
    if token and token not in ("test_mock_token", "bearer_token"):
        try:
            from graph import fetch_graph_schedule, is_live_graph_token
            if is_live_graph_token(token):
                cursor = start_date
                while cursor <= end_date:
                    for block in fetch_graph_schedule(token, [target], cursor.isoformat()) or []:
                        start_dt = block.get("start")
                        end_dt = block.get("end")
                        if not start_dt or not end_dt:
                            continue
                        start_iso = start_dt.isoformat() if hasattr(start_dt, "isoformat") else str(start_dt)
                        end_iso = end_dt.isoformat() if hasattr(end_dt, "isoformat") else str(end_dt)
                        key = (start_iso, end_iso)
                        if key not in seen:
                            seen.add(key)
                            busy_blocks.append({"start": start_iso, "end": end_iso})
                    cursor = cursor + timedelta(days=1)
        except Exception:
            pass

    busy_blocks.sort(key=lambda b: b.get("start") or "")
    return busy_blocks

class ChatMessageRequest(BaseModel):
    content: str

@app.get("/api/chat/{email}")
def api_get_chat(email: str, user: dict = Depends(get_current_user)):
    from graph import get_chat_messages
    return get_chat_messages(user["token"], user["username"], email)

@app.post("/api/chat/{email}")
def api_send_chat(email: str, req: ChatMessageRequest, user: dict = Depends(get_current_user)):
    from graph import send_chat_message
    success = send_chat_message(user["token"], user["username"], email, req.content)
    if not success:
        raise HTTPException(status_code=500, detail="Failed to send message via Graph API")
    return {"status": "success"}

@app.get("/api/meetings/{meeting_id}/respond", response_class=HTMLResponse)
async def respond_to_meeting(meeting_id: int, email: str = "", action: str = "", token: str = "", db: Session = Depends(get_db)):
    clean_action = (action or "").strip().lower()
    clean_email = (email or "").strip()
    logger.info(f"[MeetingResponse] Received VIP response: meeting_id={meeting_id}, email='{clean_email}', action='{clean_action}'")
    meeting = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == meeting_id).first()
    if not meeting:
        logger.warning(f"[MeetingResponse] Meeting {meeting_id} not found")
        return HTMLResponse(
            status_code=404,
            content="""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Meeting Not Found</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background-color: #f8fafc;">
    <div style="background: white; max-width: 480px; width: 90%; padding: 40px; border-radius: 16px; box-shadow: 0 4px 20px rgba(0,0,0,0.05); text-align: center; border: 1px solid #e2e8f0;">
        <h1 style="color: #dc2626; font-size: 22px; font-weight: 700; margin-bottom: 12px;">Meeting Not Found</h1>
        <p style="color: #64748b; font-size: 14px; margin-bottom: 24px;">The meeting you are trying to respond to could not be found or has expired.</p>
    </div>
</body>
</html>"""
        )

    if canonical_vip_action(clean_action) not in ("confirm", "reject"):
        logger.warning(f"[MeetingResponse] Invalid action '{action}' for meeting {meeting_id}")
        return HTMLResponse(
            status_code=400,
            content="""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Invalid Action</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background-color: #f8fafc;">
    <div style="background: white; max-width: 480px; width: 90%; padding: 40px; border-radius: 16px; box-shadow: 0 4px 20px rgba(0,0,0,0.05); text-align: center; border: 1px solid #e2e8f0;">
        <h1 style="color: #dc2626; font-size: 22px; font-weight: 700; margin-bottom: 12px;">Invalid Action</h1>
        <p style="color: #64748b; font-size: 14px; margin-bottom: 24px;">The action specified in your request is not recognized.</p>
    </div>
</body>
</html>"""
        )

    forbidden_html = HTMLResponse(
        status_code=403,
        content="""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Not Authorized</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background-color: #f8fafc;">
    <div style="background: white; max-width: 480px; width: 90%; padding: 40px; border-radius: 16px; box-shadow: 0 4px 20px rgba(0,0,0,0.05); text-align: center; border: 1px solid #e2e8f0;">
        <h1 style="color: #dc2626; font-size: 22px; font-weight: 700; margin-bottom: 12px;">Not Authorized</h1>
        <p style="color: #64748b; font-size: 14px; margin-bottom: 24px;">This approval link is invalid, expired, or does not match a VIP attendee on this meeting.</p>
    </div>
</body>
</html>"""
    )

    if not clean_email or not _is_vip_attendee_email(db, meeting_id, clean_email):
        logger.warning(f"[MeetingResponse] Email '{clean_email}' is not a VIP attendee on meeting {meeting_id}")
        return forbidden_html
    if not verify_vip_respond_token(token, meeting_id, clean_email, clean_action):
        logger.warning(f"[MeetingResponse] Invalid or missing VIP token for meeting {meeting_id}")
        return forbidden_html
        
    if canonical_vip_action(clean_action) == "confirm":
        meeting.status = "Scheduled"
        _patch_graph_for_meeting(meeting, show_as="busy")
        msg = f"Thank you! You have confirmed the meeting: {meeting.title}."
        badge_color = "#16a34a"
        icon_symbol = "✓"
        logger.info(f"[MeetingResponse] Meeting {meeting_id} successfully confirmed by '{clean_email}'")
    else:
        meeting.status = "Cancelled"
        _cancel_graph_for_meeting(meeting, comment="Rejected by VIP")
        msg = f"You have rejected the meeting: {meeting.title}. It has been cancelled."
        badge_color = "#dc2626"
        icon_symbol = "✕"
        logger.info(f"[MeetingResponse] Meeting {meeting_id} rejected by '{clean_email}'")
        
    db.commit()

    # Emit real-time updates for connected clients
    attendees = db.query(models.Task).filter(models.Task.meeting_id == meeting_id).all()
    attendee_emails = [a.email for a in attendees if a.email]
    if attendee_emails or meeting.organizer_email:
        all_targets = list(set(attendee_emails + ([meeting.organizer_email] if meeting.organizer_email else [])))
        for a in attendees:
            task_dict = {
                "id": str(a.id),
                "title": a.title or f"Attend: {meeting.title}",
                "meeting": meeting.title,
                "status": "done" if meeting.status == "Scheduled" else ("todo" if meeting.status == "Cancelled" else "todo"),
                "meetingStatus": meeting.status,
                "email": a.email,
                "meetingId": str(meeting.id),
            }
            await event_hub.emit_task_event("task_updated", task_dict, target_emails=all_targets, project_id=meeting.id)
    
    planner_url = get_frontend_url("/schedule")
    safe_planner_url = html.escape(planner_url)
    safe_msg = html.escape(msg)
    
    return HTMLResponse(
        status_code=200,
        content=f"""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Meeting Response Recorded</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background-color: #f8fafc;">
    <div style="background: white; max-width: 520px; width: 90%; padding: 40px; border-radius: 20px; box-shadow: 0 10px 25px rgba(0,0,0,0.05); text-align: center; border: 1px solid #e2e8f0;">
        <div style="width: 56px; height: 56px; background-color: {badge_color}15; border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 20px auto; color: {badge_color}; font-size: 28px; font-weight: bold;">
            {icon_symbol}
        </div>
        <h1 style="color: #0f172a; font-size: 22px; font-weight: 700; margin-bottom: 12px; line-height: 1.3;">{safe_msg}</h1>
        <p style="color: #64748b; font-size: 14px; margin-bottom: 28px;">Your response has been saved. You can safely close this window or return to the planner.</p>
        <a href="{safe_planner_url}" style="background-color: #ea580c; color: white; padding: 12px 28px; text-decoration: none; border-radius: 10px; font-weight: 600; font-size: 14px; display: inline-block;">Return to Planner</a>
    </div>
</body>
</html>"""
    )

class RescheduleRequest(BaseModel):
    start_time: str
    end_time: str
    reason: Optional[str] = None

@app.put("/api/meetings/{meeting_id}/reschedule")
def reschedule_meeting(meeting_id: int, req: RescheduleRequest, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    meeting = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == meeting_id).first()
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")
    if not _user_can_mutate_meeting(user, meeting, db):
        raise HTTPException(status_code=403, detail="Forbidden: You are not authorized to reschedule this meeting")

    from datetime import datetime
    try:
        meeting.start_time = datetime.fromisoformat(req.start_time.replace("Z", ""))
        meeting.end_time = datetime.fromisoformat(req.end_time.replace("Z", ""))
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format")

    _patch_graph_for_meeting(
        meeting,
        user,
        start_time=_iso_utc(meeting.start_time),
        end_time=_iso_utc(meeting.end_time),
    )
    db.commit()
    return {"status": "success", "message": "Meeting rescheduled"}

@app.put("/api/meetings/{meeting_id}/cancel")
async def cancel_meeting(meeting_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    meeting = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == meeting_id).first()
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")
    if not _user_can_mutate_meeting(user, meeting, db):
        raise HTTPException(status_code=403, detail="Forbidden: You are not authorized to cancel this meeting")

    _cancel_graph_for_meeting(meeting, user)
    meeting.status = "Cancelled"
    cancelled = _mark_meeting_tasks_cancelled(db, meeting.id)
    db.commit()
    for t in cancelled:
        await event_hub.emit_task_event("task_updated", {"id": str(t.id), "status": "cancelled", "meetingId": str(meeting.id)}, project_id=meeting.id)
    return {"status": "success", "message": "Meeting cancelled"}

class RebookRequest(BaseModel):
    start_time: str
    end_time: str

@app.post("/api/meetings/{meeting_id}/rebook")
def rebook_meeting(meeting_id: int, req: RebookRequest, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    old_meeting = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == meeting_id).first()
    if not old_meeting:
        raise HTTPException(status_code=404, detail="Original meeting not found")
    if not _user_can_mutate_meeting(user, old_meeting, db):
        raise HTTPException(status_code=403, detail="Forbidden: You are not authorized to rebook this meeting")
        
    from datetime import datetime
    try:
        new_start = datetime.fromisoformat(req.start_time.replace("Z", ""))
        new_end = datetime.fromisoformat(req.end_time.replace("Z", ""))
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format")

    # Clone meeting
    new_meeting = models.MeetingEvent(
        title=old_meeting.title,
        start_time=new_start,
        end_time=new_end,
        location=old_meeting.location,
        status="Scheduled",
        organizer_email=old_meeting.organizer_email
    )
    db.add(new_meeting)
    db.commit()
    db.refresh(new_meeting)

    # Clone attendees before marking the originals cancelled
    old_attendees = db.query(models.Task).filter(models.Task.meeting_id == old_meeting.id).all()
    for att in old_attendees:
        new_att = models.Task(
            meeting_id=new_meeting.id,
            title=att.title,
            description=att.description,
            target_date=new_start.strftime("%Y-%m-%d"),
            hard_deadline=new_start.strftime("%Y-%m-%d"),
            start_date=new_start.strftime("%Y-%m-%d"),
            priority=att.priority,
            depends_on=att.depends_on,
            status="todo",
            assignor_email=att.assignor_email,
            source_type="meeting",
            source_id=str(new_meeting.id)
        )
        db.add(new_att)
        db.commit()
        db.refresh(new_att)
        
        # Copy assignments
        old_assignments = db.query(models.TaskAssignment).filter(models.TaskAssignment.task_id == att.id).all()
        for assign in old_assignments:
            new_assign = models.TaskAssignment(
                task_id=new_att.id,
                email=_norm_email(assign.email),
                is_vip=assign.is_vip,
                rsvp_status=getattr(assign, "rsvp_status", None) or "pending",
                credit_share=getattr(assign, "credit_share", None) if getattr(assign, "credit_share", None) is not None else 1.0,
                role=_assignment_role(assign),
                left_at=getattr(assign, "left_at", None),
            )
            db.add(new_assign)

    _cancel_graph_for_meeting(old_meeting, user, comment="Rebooked")
    old_meeting.status = "Cancelled"
    _mark_meeting_tasks_cancelled(db, old_meeting.id)
    db.commit()
    return {"status": "success", "message": "Meeting rebooked successfully", "new_meeting_id": new_meeting.id}

class IssueLink(BaseModel):
    task_id: int

@app.put("/api/issues/{issue_id}/link-task")
def link_issue_to_task(issue_id: int, payload: IssueLink, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    issue = db.query(models.Issue).filter(models.Issue.id == issue_id).first()
    if not issue:
        raise HTTPException(status_code=404, detail="Issue not found")
    user_email = (user.get("username") or "").lower()
    creator = (issue.creator_email or "").lower()
    assignee = (issue.assigned_to or "").lower()
    if not (_is_admin_user(user) or user_email == creator or (assignee and user_email == assignee)):
        raise HTTPException(status_code=403, detail="Forbidden: Only the creator, assignee, or an admin can link this issue")
    issue.task_id = payload.task_id
    issue.status = "assigned"
    db.commit()
    return {"status": "success", "task_id": issue.task_id}

@app.get("/api/notifications")
def get_notifications(email: Optional[str] = None, unread_only: bool = False, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    user_email = user["username"].lower()
    is_admin = is_admin_email(user_email) or (user.get("user", {}).get("role") or "").lower() == "admin"
    target_email = (email.strip().lower() if (is_admin and email) else user_email)

    q = db.query(models.Notification).filter(models.Notification.email.ilike(target_email))
    if unread_only:
        q = q.filter(models.Notification.is_read == False)  # noqa: E712
    notifs = q.order_by(models.Notification.id.desc()).limit(100).all()
    return [
        {
            "id": n.id,
            "message": n.message,
            "kind": getattr(n, "kind", None) or _infer_notif_kind(n.message or ""),
            "link": getattr(n, "link", None) or _infer_notif_link(n.message or "", getattr(n, "kind", None)),
            "is_read": n.is_read,
            "created_at": n.created_at,
        }
        for n in notifs
    ]


@app.get("/api/notifications/unread-count")
def notifications_unread_count(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    user_email = _norm_email(user.get("username"))
    count = (
        db.query(models.Notification)
        .filter(models.Notification.email.ilike(user_email), models.Notification.is_read == False)  # noqa: E712
        .count()
    )
    return {"count": count}


@app.put("/api/notifications/{notif_id}/read")
def read_notification(notif_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    user_email = user["username"].lower()
    is_admin = is_admin_email(user_email) or (user.get("user", {}).get("role") or "").lower() == "admin"

    notif = db.query(models.Notification).filter(models.Notification.id == notif_id).first()
    if not notif:
        raise HTTPException(status_code=404, detail="Notification not found")

    if not is_admin and notif.email and notif.email.lower() != user_email:
        raise HTTPException(status_code=403, detail="Forbidden: You cannot modify another user's notification")

    notif.is_read = True
    db.commit()
    return {"status": "success"}


@app.put("/api/notifications/read-all")
def read_all_notifications(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    user_email = _norm_email(user.get("username"))
    rows = (
        db.query(models.Notification)
        .filter(models.Notification.email.ilike(user_email), models.Notification.is_read == False)  # noqa: E712
        .all()
    )
    for n in rows:
        n.is_read = True
    db.commit()
    return {"status": "success", "updated": len(rows)}


# ==========================================
# UNIFIED TASKS API
# ==========================================

class TaskCreate(BaseModel):
    title: str
    description: Optional[str] = None
    status: str = "todo"
    start_date: Optional[str] = None
    target_date: Optional[str] = None
    hard_deadline: Optional[str] = None
    estimated_hours: int = 0
    priority: str = "medium"
    depends_on: Optional[List[str]] = None
    weight: Optional[int] = 1
    project_id: Optional[int] = None
    meeting_id: Optional[int] = None
    assignees: Optional[List[str]] = None
    source_type: Optional[str] = "manual"
    source_id: Optional[str] = None
    parent_id: Optional[int] = None
    official_status: Optional[str] = None

@app.post("/api/tasks")
async def create_task(task: TaskCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    logger.info(f"[Tasks] Creating manual task: title='{task.title}', assignees={task.assignees}")
    project_id = task.project_id
    meeting_id = task.meeting_id
    if task.parent_id:
        parent = db.query(models.Task).filter(models.Task.id == task.parent_id).first()
        if parent:
            if project_id is None:
                project_id = parent.project_id
            if meeting_id is None:
                meeting_id = parent.meeting_id
    extra = []
    needs_hr_approval = False
    if project_id:
        project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == project_id).first()
        if not project:
            raise HTTPException(status_code=404, detail="Project not found")
        if not _user_can_see_project(db, user, project) and not _has_global_power(db, user, "create_project"):
            raise HTTPException(status_code=403, detail="Forbidden: You cannot add tasks to this project")
        extra = [e for e in _normalize_email_list(task.assignees) if e != _norm_email(user.get("username"))]
        if extra and not (
            _has_seat_power(db, user, project_id, "assign_any_in_project")
            or _has_seat_power(db, user, project_id, "assign_in_subtree")
            or _has_global_power(db, user, "direct_task_assignment")
            or _is_admin_user(user)
        ):
            needs_hr_approval = True
    official = (task.official_status or "personal").strip().lower()
    if official not in ("personal", "draft", "official"):
        official = "personal"
    if official in ("draft", "official") and not (
        _has_global_power(db, user, "approve_help_requests")
        or _has_global_power(db, user, "approve_official_lists")
        or _is_admin_user(user)
    ):
        official = "personal"
    db_task = models.Task(
        project_id=project_id,
        meeting_id=meeting_id,
        title=task.title,
        description=task.description or "",
        status=task.status,
        start_date=task.start_date,
        target_date=task.target_date,
        hard_deadline=task.hard_deadline,
        estimated_hours=task.estimated_hours,
        priority=task.priority,
        depends_on=",".join(task.depends_on) if task.depends_on else "",
        weight=task.weight,
        assignor_email=_norm_email(user.get("username")),
        source_type=task.source_type,
        source_id=task.source_id,
        parent_id=task.parent_id,
        official_status=official,
    )
    db.add(db_task)
    db.commit()
    db.refresh(db_task)

    assignee_emails = []
    if task.assignees:
        immediate_assignees = task.assignees if not needs_hr_approval else [e for e in task.assignees if _norm_email(e) == _norm_email(user.get("username"))]
        if immediate_assignees:
            assignee_emails = _add_initial_assignees(db, db_task.id, immediate_assignees, user.get("username") or "")
            db.commit()

    if needs_hr_approval and extra:
        req = models.ApprovalRequest(
            kind="task_assignment",
            status="pending",
            requester_email=_norm_email(user.get("username")),
            project_id=project_id,
            task_id=db_task.id,
            payload=json.dumps({"target_assignees": extra})
        )
        db.add(req)
        db.commit()

    assignment_fields = _task_assignment_fields(db, db_task)
    task_dict = _serialize_task(db, db_task, user=user)

    target_emails = list(set(assignment_fields["assigneeIds"] + ([_norm_email(user.get("username"))] if user.get("username") else [])))
    await event_hub.emit_task_event("task_created", task_dict, target_emails=target_emails, project_id=db_task.project_id)
    
    if needs_hr_approval:
        return {"status": "success", "task_id": db_task.id, "message": "Task created. Assignments routed to HR for approval."}
    return {"status": "success", "task_id": db_task.id}

@app.get("/api/tasks")
def get_tasks(email: Optional[str] = None, project_id: Optional[int] = None, meeting_id: Optional[int] = None, assignor_email: Optional[str] = None, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    query = db.query(models.Task)
    if project_id:
        query = query.filter(models.Task.project_id == project_id)
    if meeting_id:
        query = query.filter(models.Task.meeting_id == meeting_id)
    if assignor_email:
        query = query.filter(models.Task.assignor_email.ilike(_norm_email(assignor_email)))
        
    tasks = query.all()
    result = []
    
    if project_id:
        project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == project_id).first()
        if not project:
            raise HTTPException(status_code=404, detail="Project not found")
        if not _user_can_see_project(db, user, project):
            raise HTTPException(status_code=403, detail="Access denied")
    
    user_email = _norm_email(user.get("username"))
    is_admin = _is_admin_user(user)
    target_email_lower = _norm_email(email) if (is_admin and email) else user_email
    user_dependent_task_ids = set()
    
    if target_email_lower:
        for t in tasks:
            assignee_emails = _live_assignee_emails(db, t.id)
            if target_email_lower in assignee_emails and t.depends_on:
                for dep in t.depends_on.split(","):
                    if dep.strip():
                        user_dependent_task_ids.add(dep.strip())

    for t in tasks:
        if t.meeting_id:
            meeting_row = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == t.meeting_id).first()
            if meeting_row and _is_cancelled_status(meeting_row.status):
                continue
        assignment_fields = _task_assignment_fields(db, t)
        assignee_emails = assignment_fields["assigneeIds"]
        visibility = _user_can_see_task(db, user, t, assignee_emails, as_email=target_email_lower)
        is_dependent = str(t.id) in user_dependent_task_ids
        if not visibility and is_dependent:
            result.append(_serialize_task(db, t, readonly=True, user=user))
            continue
        if visibility == "full":
            result.append(_serialize_task(db, t, user=user))
            
    return result

class TaskUpdate(BaseModel):
    status: Optional[str] = None
    hard_deadline: Optional[str] = None
    target_date: Optional[str] = None
    estimated_hours: Optional[int] = None
    assignees: Optional[List[str]] = None
    title: Optional[str] = None
    priority: Optional[str] = None
    due: Optional[str] = None

@app.put("/api/tasks/{task_id}")
async def update_task(task_id: int, update: TaskUpdate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    logger.info(f"[Tasks] Updating task {task_id}")
    task = db.query(models.Task).filter(models.Task.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    if update.assignees is not None:
        if not _user_can_allocate_task(user, task, db):
            raise HTTPException(status_code=403, detail="Forbidden: Only the assignor or an admin can change assignees")
    elif not _user_can_mutate_task(user, task, db):
        raise HTTPException(status_code=403, detail="Forbidden: You cannot modify this task")
    old_status = task.status

    if update.status is not None:
        _apply_task_status(db, user, task, update.status)
    if update.hard_deadline is not None:
        task.hard_deadline = update.hard_deadline
    if update.target_date is not None:
        task.target_date = update.target_date
    if update.estimated_hours is not None:
        task.estimated_hours = update.estimated_hours
    if update.title is not None:
        task.title = update.title
    if update.priority is not None:
        task.priority = update.priority
    if update.due is not None:
        task.hard_deadline = update.due

    if update.assignees is not None:
        _apply_live_assignees(db, task_id, update.assignees, user.get("username") or "")

    db.commit()
    assignment_fields = _task_assignment_fields(db, task)

    task_dict = _serialize_task(db, task, user=user)
    
    target_emails = list(set(assignment_fields["assigneeIds"] + assignment_fields["creditedEmails"] + ([_norm_email(user.get("username"))] if user.get("username") else [])))
    await event_hub.emit_task_event("task_updated", task_dict, target_emails=target_emails, project_id=task.project_id)

    if old_status != "done" and update.status == "done" and task.assignor_email:
        _notify(
            db,
            task.assignor_email,
            f"Task '{task.title}' was marked as Done by {user['username']}",
            kind="task",
            link="/tasks",
        )
        db.commit()

    return {"status": "success"}

@app.delete("/api/tasks/{task_id}")
async def delete_task(task_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    task = db.query(models.Task).filter(models.Task.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    email = _norm_email(user.get("username"))
    if not (_is_admin_user(user) or (_norm_email(task.assignor_email) == email)):
        raise HTTPException(status_code=403, detail="Forbidden: You cannot delete this task")
    assignees = _live_assignee_emails(db, task_id)
    project_id = task.project_id
    db.delete(task)
    db.commit()
    await event_hub.emit_task_event(
        "task_deleted",
        {"id": str(task_id)},
        target_emails=list(set(assignees + ([email] if email else []))),
        project_id=project_id,
    )
    return {"status": "success"}
async def approve_task(task_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    task = db.query(models.Task).filter(models.Task.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
        
    task.status = "done"
    db.commit()
    
    assignee_emails = _live_assignee_emails(db, task_id)

    task_dict = {
        "id": str(task.id),
        "status": "done"
    }
    target_emails = list(set(assignee_emails + [_norm_email(user.get("username"))]))
    await event_hub.emit_task_event("task_updated", task_dict, target_emails=target_emails, project_id=task.project_id)

    return {"status": "success", "new_status": "done"}

@app.get("/api/tasks/pending-approvals")
def get_pending_task_approvals(email: Optional[str] = None, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    user_email = user["username"].lower()
    is_admin = _is_admin_user(user)
    target_email = email.strip().lower() if (is_admin and email) else user_email
    tasks = db.query(models.Task).filter(
        models.Task.assignor_email == target_email,
        models.Task.status == "pending_review"
    ).all()
    
    result = []
    for t in tasks:
        result.append({
            "id": t.id,
            "title": t.title,
            "project_id": t.project_id,
            "assignees": _live_assignee_emails(db, t.id)
        })
    return result

@app.put("/api/tasks/{task_id}/status")
async def update_task_status_simple(task_id: int, status_update: dict, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    task = db.query(models.Task).filter(models.Task.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    if not _user_can_mutate_task(user, task, db):
        raise HTTPException(status_code=403, detail="Forbidden: You cannot modify this task")
    
    new_status = status_update.get("status")
    if new_status:
        _apply_task_status(db, user, task, new_status)
        db.commit()
        
        assignee_emails = _live_assignee_emails(db, task_id)
        
        task_dict = {
            "id": str(task.id),
            "status": new_status
        }
        target_emails = list(set(assignee_emails + [_norm_email(user.get("username"))]))
        await event_hub.emit_task_event("task_updated", task_dict, target_emails=target_emails, project_id=task.project_id)
        
    return {"status": "success"}


class AllocationRequestCreate(BaseModel):
    kind: str
    payload: Optional[Any] = None
    note: Optional[str] = None


class AllocationRequestResolve(BaseModel):
    action: str


def _get_task_or_404(db: Session, task_id: int):
    task = db.query(models.Task).filter(models.Task.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


def _user_can_request_allocation(user: dict, task, db: Session) -> bool:
    if _user_can_allocate_task(user, task, db):
        return True
    return _user_is_current_assignee(db, task.id, user.get("username"))


def _user_can_view_allocation_requests(user: dict, task, db: Session) -> bool:
    if _user_can_allocate_task(user, task, db):
        return True
    email = _norm_email(user.get("username"))
    if _user_is_current_assignee(db, task.id, email):
        return True
    exists = db.query(models.TaskAllocationRequest).filter(
        models.TaskAllocationRequest.task_id == task.id,
        models.TaskAllocationRequest.requester_email == email,
    ).first()
    return bool(exists)


def _create_breakdown_children(db: Session, parent, titles: List[str], actor_email: str, assignee_email: Optional[str]) -> List[int]:
    child_ids = []
    actor = _norm_email(actor_email)
    child_assignee = _norm_email(assignee_email) or actor
    for title in titles:
        child = models.Task(
            project_id=parent.project_id,
            meeting_id=parent.meeting_id,
            title=title,
            description=parent.description or "",
            status="todo",
            start_date=parent.start_date,
            target_date=parent.target_date,
            hard_deadline=parent.hard_deadline,
            estimated_hours=0,
            priority=parent.priority,
            depends_on="",
            weight=parent.weight or 1,
            assignor_email=_norm_email(parent.assignor_email) or actor,
            source_type="breakdown",
            source_id=str(parent.id),
            parent_id=parent.id,
        )
        db.add(child)
        db.flush()
        if child_assignee:
            _add_initial_assignees(db, child.id, [child_assignee], actor)
        child_ids.append(child.id)
    _log_assignment_event(
        db, parent.id, actor, "breakdown", child_assignee,
        json.dumps({"titles": titles, "childTaskIds": child_ids}),
    )
    return child_ids


@app.post("/api/tasks/{task_id}/allocation-requests")
def create_allocation_request(
    task_id: int,
    body: AllocationRequestCreate,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    task = _get_task_or_404(db, task_id)
    if not _user_can_request_allocation(user, task, db):
        raise HTTPException(status_code=403, detail="Forbidden: Only a current assignee, assignor, or admin can request allocation changes")
    kind = (body.kind or "").strip().lower()
    if kind not in ("add_people", "transfer", "breakdown"):
        raise HTTPException(status_code=400, detail="kind must be add_people, transfer, or breakdown")
    row = models.TaskAllocationRequest(
        task_id=task.id,
        requester_email=_norm_email(user.get("username")),
        kind=kind,
        payload=json.dumps(body.payload) if body.payload is not None else None,
        note=body.note,
        status="pending",
        created_at=datetime.utcnow(),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"status": "success", "request": _serialize_allocation_request(row)}


@app.get("/api/tasks/{task_id}/allocation-requests")
def list_allocation_requests(
    task_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    task = _get_task_or_404(db, task_id)
    if not _user_can_view_allocation_requests(user, task, db):
        raise HTTPException(status_code=403, detail="Forbidden: You cannot view allocation requests for this task")
    rows = db.query(models.TaskAllocationRequest).filter(
        models.TaskAllocationRequest.task_id == task.id
    ).order_by(models.TaskAllocationRequest.id.desc()).all()
    if not _user_can_allocate_task(user, task, db):
        email = _norm_email(user.get("username"))
        rows = [r for r in rows if _norm_email(r.requester_email) == email]
    return [_serialize_allocation_request(r) for r in rows]


@app.post("/api/tasks/{task_id}/allocation-requests/{rid}/resolve")
async def resolve_allocation_request(
    task_id: int,
    rid: int,
    body: AllocationRequestResolve,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    task = _get_task_or_404(db, task_id)
    if not _user_can_allocate_task(user, task, db):
        raise HTTPException(status_code=403, detail="Forbidden: Only the assignor or an admin can resolve allocation requests")
    row = db.query(models.TaskAllocationRequest).filter(
        models.TaskAllocationRequest.id == rid,
        models.TaskAllocationRequest.task_id == task_id,
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="Allocation request not found")
    if (row.status or "").lower() != "pending":
        raise HTTPException(status_code=400, detail="Allocation request is already resolved")
    action = (body.action or "").strip().lower()
    if action not in ("approve", "reject"):
        raise HTTPException(status_code=400, detail="action must be approve or reject")

    actor = _norm_email(user.get("username"))
    child_ids: List[int] = []
    if action == "approve":
        payload = row.payload
        if row.kind == "add_people":
            emails = _payload_emails(payload)
            if not emails:
                raise HTTPException(status_code=400, detail="add_people payload must include emails")
            _add_helper_assignees(db, task.id, emails, actor)
        elif row.kind == "transfer":
            emails = _payload_emails(payload)
            if not emails:
                raise HTTPException(status_code=400, detail="transfer payload must include a target email")
            data = _as_payload_dict(payload)
            from_email = _norm_email(data.get("from") or data.get("from_email") or row.requester_email)
            _transfer_task(db, task.id, from_email, emails, actor)
        elif row.kind == "breakdown":
            titles = _payload_titles(payload)
            if not titles:
                raise HTTPException(status_code=400, detail="breakdown payload must include titles")
            child_ids = _create_breakdown_children(db, task, titles, actor, row.requester_email)
        else:
            raise HTTPException(status_code=400, detail="Unknown allocation request kind")
        row.status = "approved"
    else:
        row.status = "rejected"

    row.resolved_by = actor
    row.resolved_at = datetime.utcnow()
    db.commit()
    db.refresh(row)

    assignment_fields = _task_assignment_fields(db, task)
    task_dict = {
        "id": str(task.id),
        "assigneeIds": assignment_fields["assigneeIds"],
        "creditedEmails": assignment_fields["creditedEmails"],
        "assignorEmail": assignment_fields["assignorEmail"],
        "credits": assignment_fields["credits"],
        "parentId": str(task.parent_id) if task.parent_id else None,
    }
    target_emails = list(set(
        assignment_fields["assigneeIds"]
        + assignment_fields["creditedEmails"]
        + [_norm_email(row.requester_email), actor]
    ))
    await event_hub.emit_task_event("task_updated", task_dict, target_emails=target_emails, project_id=task.project_id)
    result = {"status": row.status, "request": _serialize_allocation_request(row), "task": task_dict}
    if child_ids:
        result["childTaskIds"] = child_ids
    return result


class HelpRequestCreate(BaseModel):
    why: str
    suggested_person: Optional[str] = None
    suggested_deadline: Optional[str] = None
    depends_on: Optional[List[str]] = None


class ApprovalResolveBody(BaseModel):
    action: str
    rejection_reason: Optional[str] = None
    assignee: Optional[str] = None
    deadline: Optional[str] = None
    impact: Optional[str] = None


class OfficialListSubmit(BaseModel):
    task_ids: List[int]

class BlockerPayload(BaseModel):
    type: str # "existing" or "new"
    blocker_task_id: Optional[int] = None
    title: Optional[str] = None
    assignee_email: Optional[str] = None
    project_id: Optional[int] = None


@app.get("/api/tasks/dependency-suggestions")
def dependency_suggestions(
    project_id: Optional[int] = None,
    q: Optional[str] = None,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    query = db.query(models.Task)
    if project_id:
        project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == project_id).first()
        if not project:
            raise HTTPException(status_code=404, detail="Project not found")
        if not _user_can_see_project(db, user, project):
            raise HTTPException(status_code=403, detail="Access denied")
        query = query.filter(models.Task.project_id == project_id)
    else:
        query = query.filter(models.Task.project_id.is_(None))
    rows = query.all()
    visible = []
    email = _norm_email(user.get("username"))
    for t in rows:
        status = (t.status or "").lower()
        if status in ("done", "cancelled") or "cancel" in status:
            continue
        assignees = _live_assignee_emails(db, t.id)
        if not _user_can_see_task(db, user, t, assignees, as_email=email):
            continue
        visible.append(t)
    needle = (q or "").strip().lower()
    if needle:
        visible = [t for t in visible if needle in (t.title or "").lower()]
        visible.sort(key=lambda t: (_priority_rank(t.priority), -(t.id or 0)))
        picked = visible[:20]
    else:
        visible.sort(key=lambda t: (_priority_rank(t.priority), -(t.id or 0)))
        picked = visible[:3]
    return [
        {
            "id": str(t.id),
            "title": t.title,
            "priority": t.priority,
            "status": t.status,
            "due": t.hard_deadline or t.target_date or "",
        }
        for t in picked
    ]


@app.post("/api/tasks/{task_id}/help-requests")
def create_help_request(
    task_id: int,
    body: HelpRequestCreate,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    task = _get_task_or_404(db, task_id)
    if not _user_can_request_help(user, task, db):
        raise HTTPException(status_code=403, detail="Forbidden: You cannot request help on this task")
    existing = db.query(models.ApprovalRequest).filter(
        models.ApprovalRequest.task_id == task.id,
        models.ApprovalRequest.kind == "help",
        models.ApprovalRequest.status == "pending",
    ).first()
    if existing:
        raise HTTPException(status_code=400, detail="A help request is already pending for this task")
    why = (body.why or "").strip()
    if not why:
        raise HTTPException(status_code=400, detail="why is required")
    payload = {
        "why": why,
        "suggested_person": _norm_email(body.suggested_person) or None,
        "suggested_deadline": body.suggested_deadline,
        "depends_on": [str(x) for x in (body.depends_on or []) if str(x).strip()],
    }
    row = models.ApprovalRequest(
        kind="help",
        status="pending",
        requester_email=_norm_email(user.get("username")),
        project_id=task.project_id,
        task_id=task.id,
        payload=json.dumps(payload),
        created_at=datetime.utcnow(),
    )
    db.add(row)
    db.flush()
    for email in _emails_who_can_approve_help(db, row):
        if email != _norm_email(user.get("username")):
            _notify(db, email, f"{user.get('username')} asked for help on '{task.title}'")
    db.commit()
    db.refresh(row)
    return {"status": "success", "request": _serialize_approval(db, row)}


class TaskCommentCreate(BaseModel):
    content: str


@app.get("/api/tasks/{task_id}/comments")
def list_task_comments(task_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    task = _get_task_or_404(db, task_id)
    email = _norm_email(user.get("username"))
    assignees = _live_assignee_emails(db, task.id)
    if not _user_can_see_task(db, user, task, assignees, as_email=email):
        raise HTTPException(status_code=403, detail="Forbidden")
    comments = db.query(models.TaskComment).filter(models.TaskComment.task_id == task_id).order_by(models.TaskComment.created_at.asc()).all()
    return [
        {
            "id": c.id,
            "email": c.email,
            "content": c.content,
            "createdAt": c.created_at.isoformat() + "Z",
        }
        for c in comments
    ]


@app.post("/api/tasks/{task_id}/comments")
def create_task_comment(task_id: int, body: TaskCommentCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    task = _get_task_or_404(db, task_id)
    email = _norm_email(user.get("username"))
    assignees = _live_assignee_emails(db, task.id)
    if not _user_can_see_task(db, user, task, assignees, as_email=email):
        raise HTTPException(status_code=403, detail="Forbidden")
    
    content = body.content.strip()
    if not content:
        raise HTTPException(status_code=400, detail="content cannot be empty")
    if len(content) > 500:
        raise HTTPException(status_code=400, detail="comment is too long (max 500 characters)")
        
    comment = models.TaskComment(
        task_id=task_id,
        email=email,
        content=content,
        created_at=datetime.utcnow()
    )
    db.add(comment)
    db.commit()
    db.refresh(comment)
    
    # Notify assignees
    for assignee in assignees:
        if assignee != email:
            _notify(db, assignee, f"{email} commented on '{task.title}'")
            
    return {
        "id": comment.id,
        "email": comment.email,
        "content": comment.content,
        "createdAt": comment.created_at.isoformat() + "Z",
    }


class DeadlineExtensionCreate(BaseModel):
    new_deadline: str
    reason: str


@app.post("/api/tasks/{task_id}/deadline-extension")
def request_deadline_extension(
    task_id: int, body: DeadlineExtensionCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)
):
    task = _get_task_or_404(db, task_id)
    email = _norm_email(user.get("username"))
    assignees = _live_assignee_emails(db, task.id)
    if email not in assignees:
        raise HTTPException(status_code=403, detail="Only assignees can request deadline extensions")

    existing = db.query(models.ApprovalRequest).filter(
        models.ApprovalRequest.task_id == task_id,
        models.ApprovalRequest.kind == "deadline_extension",
        models.ApprovalRequest.status == "pending",
    ).first()
    if existing:
        raise HTTPException(status_code=400, detail="A deadline extension is already pending")

    reason = body.reason.strip()
    if not reason:
        raise HTTPException(status_code=400, detail="reason is required")

    payload = {
        "new_deadline": body.new_deadline,
        "why": reason,
    }
    row = models.ApprovalRequest(
        kind="deadline_extension",
        status="pending",
        requester_email=email,
        project_id=task.project_id,
        task_id=task.id,
        payload=json.dumps(payload),
        created_at=datetime.utcnow(),
    )
    db.add(row)
    db.flush()
    # Notify creator/assignor or admin
    if task.assignor_email and task.assignor_email != email:
        _notify(db, task.assignor_email, f"{email} requested a deadline extension for '{task.title}'")
    db.commit()
    db.refresh(row)
    return {"status": "success", "request": _serialize_approval(db, row)}


@app.get("/api/approvals")
def list_approvals(
    mine: Optional[bool] = False,
    project_id: Optional[int] = None,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    email = _norm_email(user.get("username"))
    query = db.query(models.ApprovalRequest)
    if project_id:
        query = query.filter(models.ApprovalRequest.project_id == project_id)
    rows = query.order_by(models.ApprovalRequest.id.desc()).all()
    if mine:
        rows = [r for r in rows if _norm_email(r.requester_email) == email]
    else:
        rows = [r for r in rows if (r.status or "") == "pending" and _user_can_resolve_approval(db, user, r)]
    return [_serialize_approval(db, r) for r in rows]


@app.post("/api/approvals/{rid}/resolve")
def resolve_approval(
    rid: int,
    body: ApprovalResolveBody,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    row = db.query(models.ApprovalRequest).filter(models.ApprovalRequest.id == rid).first()
    if not row:
        raise HTTPException(status_code=404, detail="Approval request not found")
    if (row.status or "").lower() != "pending":
        raise HTTPException(status_code=400, detail="Request is already resolved")
    if not _user_can_resolve_approval(db, user, row):
        raise HTTPException(status_code=403, detail="Forbidden: You cannot resolve this request")
    action = (body.action or "").strip().lower()
    if action not in ("approve", "reject"):
        raise HTTPException(status_code=400, detail="action must be approve or reject")
    actor = _norm_email(user.get("username"))
    child_id = None
    if action == "reject":
        reason = (body.rejection_reason or "").strip()
        if not reason:
            raise HTTPException(status_code=400, detail="rejection_reason is required")
        row.status = "rejected"
        row.rejection_reason = reason
        if row.kind == "official_list":
            payload = _as_payload_dict(row.payload)
            for tid in payload.get("task_ids") or []:
                try:
                    tid_int = int(tid)
                except (TypeError, ValueError):
                    continue
                t = db.query(models.Task).filter(models.Task.id == tid_int).first()
                if t:
                    t.official_status = "rejected"
        _notify(db, row.requester_email, f"Your {(row.kind or 'approval')} request was rejected: {reason}")
    else:
        if row.kind == "help":
            assignee = _norm_email(body.assignee)
            deadline = (body.deadline or "").strip()
            impact = (body.impact or "").strip().lower()
            if not assignee or not deadline or impact not in ("help", "major"):
                raise HTTPException(status_code=400, detail="Approve requires assignee, deadline, and impact (help or major)")
            parent = db.query(models.Task).filter(models.Task.id == row.task_id).first()
            if not parent:
                raise HTTPException(status_code=404, detail="Parent task not found")
            payload = _as_payload_dict(row.payload)
            child = models.Task(
                project_id=parent.project_id,
                meeting_id=parent.meeting_id,
                title=("Help: " + parent.title) if impact == "help" else f"{assignee.split('@')[0]}: {parent.title}",
                description=payload.get("why") or "",
                status="todo",
                start_date=parent.start_date or deadline,
                target_date=deadline,
                hard_deadline=deadline,
                estimated_hours=0,
                priority=parent.priority,
                depends_on=",".join(str(x) for x in (payload.get("depends_on") or []) if str(x).strip()),
                weight=parent.weight or 1,
                assignor_email=actor,
                source_type="help",
                source_id=str(parent.id),
                parent_id=parent.id,
                help_kind=impact,
                official_status=parent.official_status or "personal",
            )
            db.add(child)
            db.flush()
            _add_initial_assignees(db, child.id, [assignee], actor)
            parent.status = "blocked"
            parent.blocked_by_task_id = child.id
            deps = _depends_on_ids(parent)
            if str(child.id) not in deps:
                deps.append(str(child.id))
            parent.depends_on = ",".join(deps)
            child_id = child.id
            _notify(db, row.requester_email, f"Help approved on '{parent.title}'. {assignee} will take the middle segment.")
            _notify(db, assignee, f"You were assigned to help on '{parent.title}'")
        elif row.kind == "official_list":
            payload = _as_payload_dict(row.payload)
            for tid in payload.get("task_ids") or []:
                try:
                    tid_int = int(tid)
                except (TypeError, ValueError):
                    continue
                t = db.query(models.Task).filter(models.Task.id == tid_int).first()
                if t:
                    t.official_status = "official"
            _notify(db, row.requester_email, "Your official task list was approved.")
        elif row.kind == "deadline_extension":
            payload = _as_payload_dict(row.payload)
            new_deadline = payload.get("new_deadline")
            t = db.query(models.Task).filter(models.Task.id == row.task_id).first()
            if t and new_deadline:
                t.target_date = new_deadline
                t.hard_deadline = new_deadline
                _notify(db, row.requester_email, f"Your deadline extension for '{t.title}' was approved.")
        elif row.kind == "calendar_view":
            payload = _as_payload_dict(row.payload)
            days = int(payload.get("days") or 7)
            if days not in (5, 7):
                days = 7
            now = datetime.utcnow()
            expires = now + timedelta(days=days)
            payload["days"] = days
            payload["granted_at"] = now.isoformat() + "Z"
            payload["expires_at"] = expires.isoformat() + "Z"
            row.payload = json.dumps(payload)
            owner = _norm_email(payload.get("owner_email") or payload.get("ownerEmail"))
            _notify(
                db,
                row.requester_email,
                f"{owner or 'A teammate'} approved your calendar view for the next {days} days.",
            )
        elif row.kind == "task_assignment":
            payload = _as_payload_dict(row.payload)
            target_assignees = payload.get("target_assignees") or []
            if target_assignees:
                _add_initial_assignees(db, row.task_id, target_assignees, actor)
            _notify(db, row.requester_email, "Your task assignment request was approved.")
            task_row = db.query(models.Task).filter(models.Task.id == row.task_id).first()
            title = task_row.title if task_row else "a task"
            for e in target_assignees:
                _notify(db, e, f"You were assigned to task '{title}' after HR approval.")
        elif row.kind == "blocker_link":
            payload = _as_payload_dict(row.payload)
            target_task = db.query(models.Task).filter(models.Task.id == row.task_id).first()
            if target_task:
                blocker_task_id = payload.get("blocker_task_id")
                if payload.get("type") == "new":
                    title = payload.get("title")
                    assignee_email = payload.get("assignee_email")
                    project = _get_project_or_404(db, target_task.project_id)
                    blocker_task = _create_imported_task(
                        db, user, project, title=title, description="", status="todo",
                        start_date=None, target_date=None, hard_deadline=None,
                        estimated_hours=0, priority=target_task.priority,
                        assignees=[assignee_email] if assignee_email else None, parent_id=None
                    )
                    db.flush()
                    blocker_task_id = blocker_task.id
                    if assignee_email:
                        _notify(db, assignee_email, f"You were assigned to blocker task '{title}' by HR approval.")
                
                if blocker_task_id:
                    target_task.blocked_by_task_id = blocker_task_id
                    target_task.status = "blocked"
                    deps = _depends_on_ids(target_task)
                    if str(blocker_task_id) not in deps:
                        deps.append(str(blocker_task_id))
                    target_task.depends_on = ",".join(deps)
                    _notify(db, row.requester_email, f"Your blocker link for '{target_task.title}' was approved.")
        else:
            raise HTTPException(status_code=400, detail="Unknown approval kind")
        row.status = "approved"
    row.resolved_by = actor
    row.resolved_at = datetime.utcnow()
    db.commit()
    db.refresh(row)
    out = {"status": row.status, "request": _serialize_approval(db, row)}
    if child_id:
        out["childTaskId"] = child_id
    return out


@app.post("/api/projects/{project_id}/official-list/submit")
def submit_official_list(
    project_id: int,
    body: OfficialListSubmit,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    project = _get_project_or_404(db, project_id)
    _require_project_visible(db, user, project)
    if not (
        _has_global_power(db, user, "approve_help_requests")
        or _is_admin_user(user)
    ):
        raise HTTPException(status_code=403, detail="Forbidden: Your title cannot send official lists")
    ids = [int(x) for x in (body.task_ids or []) if x is not None]
    if not ids:
        raise HTTPException(status_code=400, detail="task_ids is required")
    tasks = db.query(models.Task).filter(models.Task.id.in_(ids), models.Task.project_id == project_id).all()
    if len(tasks) != len(set(ids)):
        raise HTTPException(status_code=400, detail="Every task must belong to this project")
    for t in tasks:
        t.official_status = "pending_coo"
    row = models.ApprovalRequest(
        kind="official_list",
        status="pending",
        requester_email=_norm_email(user.get("username")),
        project_id=project_id,
        task_id=None,
        payload=json.dumps({"task_ids": ids}),
        created_at=datetime.utcnow(),
    )
    db.add(row)
    db.flush()
    for role in db.query(models.OrgRole).all():
        if "approve_official_lists" in parse_powers(role.global_powers):
            for u in db.query(models.User).filter(models.User.org_role_id == role.id).all():
                if u.email and _norm_email(u.email) != _norm_email(user.get("username")):
                    _notify(db, u.email, f"Official task list waiting for approval on '{project.title}'")
    db.commit()
    db.refresh(row)
    return {"status": "success", "request": _serialize_approval(db, row)}


@app.post("/api/tasks/{task_id}/blocker")
def setup_blocker(
    task_id: int,
    body: BlockerPayload,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    task = db.query(models.Task).filter(models.Task.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
        
    project = _get_project_or_404(db, task.project_id)
    actor_email = _norm_email(user.get("username"))
    
    needs_approval = not _user_can_edit_hierarchy(db, user, project)
    
    if not needs_approval:
        blocker_task_id = body.blocker_task_id
        if body.type == "new":
            blocker_task = _create_imported_task(
                db, user, project, title=body.title, description="", status="todo",
                start_date=None, target_date=None, hard_deadline=None,
                estimated_hours=0, priority=task.priority,
                assignees=[body.assignee_email] if body.assignee_email else None, parent_id=None
            )
            db.flush()
            blocker_task_id = blocker_task.id
        
        task.blocked_by_task_id = blocker_task_id
        task.status = "blocked"
        deps = _depends_on_ids(task)
        if str(blocker_task_id) not in deps:
            deps.append(str(blocker_task_id))
        task.depends_on = ",".join(deps)
        db.commit()
        return {"status": "success", "message": "Blocker set immediately"}
        
    else:
        payload = body.dict()
        row = models.ApprovalRequest(
            kind="blocker_link",
            status="pending",
            requester_email=actor_email,
            project_id=task.project_id,
            task_id=task.id,
            payload=json.dumps(payload),
            created_at=datetime.utcnow(),
        )
        db.add(row)
        db.flush()
        
        for role in db.query(models.OrgRole).all():
            if "approve_help_requests" in parse_powers(role.global_powers):
                for u in db.query(models.User).filter(models.User.org_role_id == role.id).all():
                    if u.email and _norm_email(u.email) != actor_email:
                        _notify(db, u.email, f"New blocker request from {actor_email} requires approval")
        db.commit()
        return {"status": "success", "message": "Blocker link sent to HR for approval"}


class OrgRoleCreate(BaseModel):
    name: str
    global_powers: Optional[List[str]] = None
    allowed_pages: Optional[List[str]] = None


class OrgRoleUpdate(BaseModel):
    name: Optional[str] = None
    global_powers: Optional[List[str]] = None
    allowed_pages: Optional[List[str]] = None


class UserOrgRoleUpdate(BaseModel):
    org_role_id: Optional[int] = None
    name: Optional[str] = None


@app.get("/api/org-roles")
def list_org_roles(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    return [_serialize_org_role(r) for r in db.query(models.OrgRole).order_by(models.OrgRole.id).all()]


@app.get("/api/admin/org-roles")
def admin_list_org_roles(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    _require_manage_org_roles(db, user)
    return [_serialize_org_role(r) for r in db.query(models.OrgRole).order_by(models.OrgRole.id).all()]


@app.post("/api/admin/org-roles")
def admin_create_org_role(body: OrgRoleCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    _require_manage_org_roles(db, user)
    name = (body.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="name is required")
    existing = db.query(models.OrgRole).filter(models.OrgRole.name.ilike(name)).first()
    if existing:
        raise HTTPException(status_code=400, detail="A title with that name already exists")
    role = models.OrgRole(
        name=name,
        global_powers=dump_powers(_sanitize_powers(body.global_powers or [], ORG_GLOBAL_POWERS)),
        allowed_pages=dump_powers(body.allowed_pages or []),
        locked=False,
    )
    db.add(role)
    db.commit()
    db.refresh(role)
    return {"status": "success", "role": _serialize_org_role(role)}


@app.put("/api/admin/org-roles/{role_id}")
def admin_update_org_role(role_id: int, body: OrgRoleUpdate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    _require_manage_org_roles(db, user)
    role = db.query(models.OrgRole).filter(models.OrgRole.id == role_id).first()
    if not role:
        raise HTTPException(status_code=404, detail="Org title not found")
    if role.locked and body.name and body.name.strip() != role.name:
        raise HTTPException(status_code=400, detail="The Admin title cannot be renamed")
    if body.name is not None:
        name = body.name.strip()
        if not name:
            raise HTTPException(status_code=400, detail="name is required")
        clash = db.query(models.OrgRole).filter(models.OrgRole.name.ilike(name), models.OrgRole.id != role.id).first()
        if clash:
            raise HTTPException(status_code=400, detail="A title with that name already exists")
        role.name = name
        for u in db.query(models.User).filter(models.User.org_role_id == role.id).all():
            u.role = name
    if body.global_powers is not None:
        role.global_powers = dump_powers(_sanitize_powers(body.global_powers, ORG_GLOBAL_POWERS))
    if body.allowed_pages is not None:
        role.allowed_pages = dump_powers(body.allowed_pages)
    db.commit()
    db.refresh(role)
    return {"status": "success", "role": _serialize_org_role(role)}


@app.delete("/api/admin/org-roles/{role_id}")
def admin_delete_org_role(role_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    _require_manage_org_roles(db, user)
    role = db.query(models.OrgRole).filter(models.OrgRole.id == role_id).first()
    if not role:
        raise HTTPException(status_code=404, detail="Org title not found")
    if role.locked or (role.name or "") == LOCKED_ORG_ROLE:
        raise HTTPException(status_code=400, detail="The Admin title cannot be deleted")
    standard = db.query(models.OrgRole).filter(models.OrgRole.name.ilike("Standard")).first()
    for u in db.query(models.User).filter(models.User.org_role_id == role.id).all():
        u.org_role_id = standard.id if standard else None
        u.role = standard.name if standard else "Standard"
    db.delete(role)
    db.commit()
    return {"status": "success"}


@app.put("/api/admin/users/{email}/org-role")
def admin_assign_org_role(
    email: str,
    body: UserOrgRoleUpdate,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    _require_manage_org_roles(db, user)
    target = db.query(models.User).filter(models.User.email.ilike(_norm_email(email))).first()
    if not target:
        target = models.User(
            email=_norm_email(email),
            name=_norm_email(email).split("@")[0],
            role="Standard",
            created_at=datetime.utcnow().isoformat() + "Z",
        )
        db.add(target)
        db.flush()
    role = None
    if body.org_role_id:
        role = db.query(models.OrgRole).filter(models.OrgRole.id == body.org_role_id).first()
    elif body.name:
        role = db.query(models.OrgRole).filter(models.OrgRole.name.ilike(body.name.strip())).first()
    if not role:
        raise HTTPException(status_code=404, detail="Org title not found")
    target.org_role_id = role.id
    target.role = role.name
    db.commit()
    return {
        "status": "success",
        "email": target.email,
        "orgRoleId": role.id,
        "orgRole": role.name,
        "globalPowers": parse_powers(role.global_powers),
    }

# --- PROJECT TASKS COMPATIBILITY ROUTES ---
# Redirect /api/project-tasks to /api/tasks logic
@app.post("/api/project-tasks")
async def create_project_task(task: TaskCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    return await create_task(task, db, user)

@app.get("/api/project-tasks")
def get_project_tasks(email: Optional[str] = None, project_id: Optional[int] = None, assignor_email: Optional[str] = None, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    return get_tasks(email, project_id, None, assignor_email, db, user)

@app.put("/api/project-tasks/{task_id}")
async def update_project_task(task_id: int, update: TaskUpdate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    return await update_task(task_id, update, db, user)

@app.post("/api/project-tasks/{task_id}/approve")
async def approve_project_task(task_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    return await approve_task(task_id, db, user)

@app.get("/api/project-tasks/pending-approvals")
def get_pending_project_task_approvals(email: Optional[str] = None, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    return get_pending_task_approvals(email, db, user)


@app.get("/api/tasks/stream")
async def tasks_stream(email: Optional[str] = None, project_id: Optional[int] = None):
    """
    Real-time Server-Sent Events (SSE) endpoint for tasks.
    Connected clients immediately receive new task, update, and deletion events without manual refresh.
    Supports email and project_id filtering for multi-user scenarios.
    """
    q = await event_hub.register(email=email, project_id=project_id)
    
    async def event_generator():
        try:
            init_msg = json.dumps({"event": "connected", "email": email, "project_id": project_id})
            yield f"data: {init_msg}\n\n"
            while True:
                msg = await q.get()
                yield f"data: {msg}\n\n"
        except asyncio.CancelledError:
            pass
        finally:
            await event_hub.unregister(q)
            
    headers = {
        "Cache-Control": "no-cache, no-transform",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",
    }
    return StreamingResponse(event_generator(), media_type="text/event-stream", headers=headers)

@app.get("/api/gamification")
def get_gamification(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    points = db.query(models.GamificationPoints).order_by(models.GamificationPoints.points.desc()).all()
    return [{"email": p.email, "points": p.points} for p in points]

announcement_queues = {} # project_id -> list of Queue

@app.get("/api/projects/{project_id}/stream")
async def project_stream(project_id: int):
    q = asyncio.Queue()
    if project_id not in announcement_queues:
        announcement_queues[project_id] = []
    announcement_queues[project_id].append(q)
    
    async def event_generator():
        try:
            while True:
                msg = await q.get()
                yield f"data: {msg}\n\n"
        except asyncio.CancelledError:
            if project_id in announcement_queues and q in announcement_queues[project_id]:
                announcement_queues[project_id].remove(q)
                if not announcement_queues[project_id]:
                    del announcement_queues[project_id]
                    
    headers = {
        "Cache-Control": "no-cache, no-transform",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",
    }
    return StreamingResponse(event_generator(), media_type="text/event-stream", headers=headers)

class AnnouncementCreate(BaseModel):
    content: str

@app.post("/api/projects/{project_id}/announcements")
async def create_announcement(project_id: int, ann: AnnouncementCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    from datetime import datetime
    import json
    project = _get_project_or_404(db, project_id)
    _require_project_visible(db, user, project)
    if not (_is_admin_user(user) or _has_seat_power(db, user, project_id, "post_announcement")):
        raise HTTPException(status_code=403, detail="Forbidden: You cannot post announcements")
    
    db_ann = models.ProjectAnnouncement(
        project_id=project_id,
        content=ann.content,
        author_email=user["username"],
        created_at=datetime.utcnow().isoformat()
    )
    db.add(db_ann)
    db.commit()
    db.refresh(db_ann)
    
    # Publish to SSE
    if project_id in announcement_queues:
        payload = json.dumps({"id": db_ann.id, "content": db_ann.content, "author": db_ann.author_email, "created_at": db_ann.created_at})
        for q in announcement_queues[project_id]:
            await q.put(payload)
            
    return {"status": "success", "announcement_id": db_ann.id}

class RescheduleRequest(BaseModel):
    new_start: str
    new_end: str
    reason: str

@app.post("/api/meetings/{id}/reschedule")
def reschedule_meeting_post(id: int, request: RescheduleRequest, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    meeting = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == id).first()
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")
    if not _user_can_mutate_meeting(user, meeting, db):
        raise HTTPException(status_code=403, detail="Forbidden: You are not authorized to reschedule this meeting")

    meeting.start_time = datetime.fromisoformat(request.new_start.replace('Z', '+00:00'))
    meeting.end_time = datetime.fromisoformat(request.new_end.replace('Z', '+00:00'))
    meeting.status = f"Rescheduled: {request.reason}"
    _patch_graph_for_meeting(
        meeting,
        user,
        start_time=_iso_utc(meeting.start_time),
        end_time=_iso_utc(meeting.end_time),
    )
    db.commit()
    return {"status": "success", "message": "Meeting rescheduled"}

class CancelRequest(BaseModel):
    reason: Optional[str] = None

@app.post("/api/meetings/{id}/cancel")
async def cancel_meeting_post(id: int, request: CancelRequest = None, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    meeting = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == id).first()
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")
    if not _user_can_mutate_meeting(user, meeting, db):
        raise HTTPException(status_code=403, detail="Forbidden: You are not authorized to cancel this meeting")

    reason_str = request.reason if request and request.reason else "Declined by VIP"
    _cancel_graph_for_meeting(meeting, user, comment=reason_str)
    meeting.status = f"Cancelled: {reason_str}"
    cancelled = _mark_meeting_tasks_cancelled(db, meeting.id)
    db.commit()
    for t in cancelled:
        await event_hub.emit_task_event("task_updated", {"id": str(t.id), "status": "cancelled", "meetingId": str(meeting.id)}, project_id=meeting.id)
    return {"status": "success", "message": "Meeting cancelled", "reason": reason_str}


class ReminderCreate(BaseModel):
    minutes_before: int
    email: Optional[str] = None

@app.post("/api/meetings/{id}/reminders")
def create_reminder(id: int, reminder: ReminderCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    user_email = user["username"].lower()
    db_reminder = models.MeetingReminder(
        meeting_id=id,
        email=user_email,
        minutes_before=reminder.minutes_before
    )
    db.add(db_reminder)
    db.commit()
    return {"status": "success", "reminder_id": db_reminder.id}

@app.get("/api/meetings/{id}/reminders")
def get_reminders(id: int, email: Optional[str] = None, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    user_email = user["username"].lower()
    is_admin = is_admin_email(user_email) or (user.get("user", {}).get("role") or "").lower() == "admin"
    target_email = email.strip().lower() if (is_admin and email) else user_email
    reminders = db.query(models.MeetingReminder).filter(
        models.MeetingReminder.meeting_id == id,
        models.MeetingReminder.email.ilike(target_email)
    ).all()
    return reminders

class IssueCreate(BaseModel):
    title: str
    description: str
    project_id: Optional[int] = None
    meeting_id: Optional[int] = None
    assigned_to: Optional[str] = None

@app.post("/api/issues")
def create_issue(issue: IssueCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    from datetime import datetime
    new_issue = models.Issue(
        title=issue.title,
        description=issue.description,
        project_id=issue.project_id,
        meeting_id=issue.meeting_id,
        creator_email=user["username"],
        assigned_to=issue.assigned_to,
        created_at=datetime.utcnow().isoformat()
    )
    db.add(new_issue)
    db.commit()
    db.refresh(new_issue)
    return {"status": "success", "issue_id": new_issue.id}

@app.get("/api/issues")
def get_issues(project_id: Optional[int] = None, meeting_id: Optional[int] = None, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    query = db.query(models.Issue)
    if project_id:
        query = query.filter(models.Issue.project_id == project_id)
    if meeting_id:
        query = query.filter(models.Issue.meeting_id == meeting_id)
        
    # If no specific filter, return issues created by or assigned to the user
    if not project_id and not meeting_id:
        query = query.filter(
            (models.Issue.creator_email == user["username"]) | 
            (models.Issue.assigned_to == user["username"])
        )
        
    issues = query.all()
    return [{
        "id": i.id,
        "title": i.title,
        "description": i.description,
        "status": i.status,
        "project_id": i.project_id,
        "meeting_id": i.meeting_id,
        "creator_email": i.creator_email,
        "assigned_to": i.assigned_to,
        "created_at": i.created_at,
        "task_id": i.task_id,
    } for i in issues]

class NoteCreate(BaseModel):
    content: str
    is_private: bool = False
    email: Optional[str] = None

@app.post("/api/meetings/{id}/notes")
def create_note(id: int, note: NoteCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    user_email = user["username"].lower()
    meeting = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == id).first()
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")

    attendees = db.query(models.Task).filter(models.Task.meeting_id == id).all()
    is_admin = is_admin_email(user_email) or (user.get("user", {}).get("role") or "").lower() == "admin"
    is_organizer = (meeting.organizer_email and meeting.organizer_email.lower() == user_email)
    is_attendee = any(a.email and a.email.lower() == user_email for a in attendees)
    if not (is_admin or is_organizer or is_attendee):
        raise HTTPException(status_code=403, detail="Forbidden: You must be an attendee or organizer to create meeting notes")

    db_note = models.MeetingNote(
        meeting_id=id,
        email=user_email,
        is_private=note.is_private,
        content=note.content
    )
    db.add(db_note)
    db.commit()
    return {"status": "success", "note_id": db_note.id}

@app.get("/api/meetings/{id}/notes")
def get_notes(id: int, email: Optional[str] = None, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    user_email = user["username"].lower()
    meeting = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == id).first()
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")

    attendees = db.query(models.Task).filter(models.Task.meeting_id == id).all()
    is_admin = is_admin_email(user_email) or (user.get("user", {}).get("role") or "").lower() == "admin"
    is_organizer = (meeting.organizer_email and meeting.organizer_email.lower() == user_email)
    is_attendee = any(a.email and a.email.lower() == user_email for a in attendees)
    if not (is_admin or is_organizer or is_attendee):
        raise HTTPException(status_code=403, detail="Forbidden: You must be an attendee or organizer to view meeting notes")

    notes = db.query(models.MeetingNote).filter(
        models.MeetingNote.meeting_id == id
    ).all()
    # Filter out private notes not belonging to this user (admin can see all)
    visible_notes = [n for n in notes if not n.is_private or (n.email and n.email.lower() == user_email) or is_admin]
    return visible_notes

@app.get("/api/meetings/{id}/attendees")
def get_meeting_attendees(id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    attendees = db.query(models.Task).filter(models.Task.meeting_id == id).all()
    result = []
    for a in attendees:
        is_vip = False
        if a.assignments:
            is_vip = any(assign.is_vip for assign in a.assignments)
        
        rsvp = "pending"
        if a.assignments:
            rsvp = getattr(a.assignments[0], "rsvp_status", None) or "pending"
        result.append({
            "email": a.email,
            "is_vip": is_vip,
            "task_description": a.title,
            "rsvp": rsvp,
        })
    return result

@app.get("/api/my-reminders")
def get_my_reminders(email: Optional[str] = None, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    user_email = user["username"].lower()
    is_admin = is_admin_email(user_email) or (user.get("user", {}).get("role") or "").lower() == "admin"
    target_email = email.strip().lower() if (is_admin and email) else user_email

    reminders = db.query(models.MeetingReminder).filter(models.MeetingReminder.email.ilike(target_email)).all()
    result = []
    for r in reminders:
        meeting = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == r.meeting_id).first()
        if meeting and "Cancelled" not in (meeting.status or ""):
            result.append({
                "id": r.id,
                "meeting_id": meeting.id,
                "meeting_title": meeting.title,
                "start_time": meeting.start_time.isoformat() + "Z" if meeting.start_time else None,
                "minutes_before": r.minutes_before
            })
    return result

def _usable_directory_email(raw) -> str:
    email = (raw or "").strip()
    if not email or "@" not in email:
        return ""
    return email.lower()


def _is_empty_directory_profile(display_name: str, email: str) -> bool:
    name = (display_name or "").strip()
    if not name:
        return True
    return name.lower() in {"unknown", "user", "guest"}


def _build_org_member_directory(db: Session) -> list:
    """Merge Graph + local users, dropping leftover empty Microsoft accounts."""
    merged = {}
    for u in db.query(models.User).all():
        email = _usable_directory_email(u.email)
        if not email:
            continue
        display = (getattr(u, "display_name", None) or u.name or "").strip() or email
        real = (getattr(u, "real_name", None) or u.name or "").strip() or display
        merged[email] = {
            "id": u.email,
            "displayName": display,
            "realName": real,
            "mail": email,
            "userPrincipalName": email,
            "jobTitle": u.role or "Member",
            "photoUrl": u.photo_url,
            "has_hub_account": True,
        }
    try:
        for m in fetch_organization_members() or []:
            email = _usable_directory_email(m.get("mail") or m.get("userPrincipalName"))
            if not email:
                continue
            graph_name = (m.get("displayName") or "").strip()
            existing = merged.get(email, {})
            # If user has an account in the hub, prefer their custom chosen displayName
            db_display = existing.get("displayName")
            if existing.get("has_hub_account") and db_display and db_display != email:
                effective_display = db_display
            else:
                effective_display = graph_name or db_display or email

            real_name = graph_name or existing.get("realName") or effective_display

            if _is_empty_directory_profile(effective_display, email) and not existing.get("has_hub_account"):
                continue
            merged[email] = {
                "id": existing.get("id") or m.get("id") or email,
                "displayName": effective_display or email,
                "realName": real_name or effective_display or email,
                "mail": email,
                "userPrincipalName": m.get("userPrincipalName") or email,
                "jobTitle": m.get("jobTitle") or existing.get("jobTitle") or "Member",
                "photoUrl": existing.get("photoUrl"),
                "has_hub_account": bool(existing.get("has_hub_account")),
            }
    except Exception as e:
        logger.warning(f"[OrgMembers] Graph directory fetch failed, using local users: {e}")
    return list(merged.values())


@app.get("/api/sync-users")
def list_sync_users(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """People who have signed in to Sync. Assignment lists use this, not the full directory."""
    rows = (
        db.query(models.User)
        .filter(models.User.last_login.isnot(None), models.User.last_login != "")
        .all()
    )
    people = []
    for row in rows:
        email = (row.email or "").strip().lower()
        if not email or "@" not in email:
            continue
        people.append({
            "email": email,
            "name": row.display_name or row.name or email.split("@")[0],
        })
    people.sort(key=lambda item: item["name"].lower())
    return people


@app.get("/api/org-members")
def get_organization_members(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """
    Returns directory members based on title power and hub presence to prevent email leakage.
    Only users who have logged in (has_hub_account) are ever returned for auto-completion.
    Admins / HR can see all hub accounts. Standard users see all hub accounts too for now, 
    but strictly restricted from the full graph directory.
    """
    members = _build_org_member_directory(db)
    
    # Strictly limit to only those who have logged in / have an account
    hub_members = [m for m in members if m.get("has_hub_account")]
    
    # Admin / HR (powers) can see everyone who logged in
    if _is_admin_user(user) or _has_global_power(db, user, "view_all_users"):
        return hub_members
        
    # Standard users also only see hub members, completely removing Graph leakage
    return hub_members


class TeamVisibilityToggle(BaseModel):
    email: str
    visible: bool


@app.put("/api/admin/team-visibility")
def admin_set_team_visibility(body: TeamVisibilityToggle, db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    email = _usable_directory_email(body.email)
    if not email:
        raise HTTPException(status_code=400, detail="A valid email is required")
    existing = db.query(models.TeamVisibleUser).filter(models.TeamVisibleUser.email == email).first()
    if body.visible and not existing:
        db.add(models.TeamVisibleUser(email=email))
        db.commit()
    elif not body.visible and existing:
        db.delete(existing)
        db.commit()
    return {"status": "success", "email": email, "visible": body.visible}


class IssueStatusUpdate(BaseModel):
    status: str


@app.put("/api/issues/{issue_id}/status")
def update_issue_status(issue_id: int, body: IssueStatusUpdate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    issue = db.query(models.Issue).filter(models.Issue.id == issue_id).first()
    if not issue:
        raise HTTPException(status_code=404, detail="Issue not found")
    if not _is_admin_user(user):
        creator = (issue.creator_email or "").lower()
        if creator != (user.get("username") or "").lower():
            raise HTTPException(status_code=403, detail="Forbidden")
    status = (body.status or "").strip().lower()
    if status not in {"open", "closed", "assigned"}:
        raise HTTPException(status_code=400, detail="status must be open, closed, or assigned")
    issue.status = status
    db.commit()
    return {"status": "success", "issue_id": issue.id, "new_status": issue.status}

@app.get("/api/my-calendar")
def get_my_calendar(user: dict = Depends(get_current_user)):
    """Fetches calendar events for the currently logged-in user (Delegated Token)"""
    token = user["token"]
    if not is_live_graph_token(token):
        return []
    try:
        return fetch_user_calendar(token)
    except GraphAPIError as e:
        raise HTTPException(status_code=502, detail=str(e))

from pydantic import BaseModel

class AttendeePayload(BaseModel):
    email: str
    is_vip: bool
    prep_task: str = ""

class FindMeetingTimesRequest(BaseModel):
    attendees: List[AttendeePayload]
    duration: str = "PT1H"
    protect_lunch: bool = False
    date: str
    time: str = ""
    mode: str = "nearest"

@app.post("/api/find-meeting-times")
def api_find_meeting_times(request: FindMeetingTimesRequest, user: dict = Depends(get_current_user), db: Session = Depends(get_db)):
    token = user["token"]
    attendees_list = [{"email": a.email, "is_vip": getattr(a, "is_vip", False)} for a in request.attendees]
    organizer_email = user["username"]

    involved_emails = {(organizer_email or "").strip().lower()}
    for a in request.attendees:
        if a.email:
            involved_emails.add(a.email.strip().lower())

    # Refresh local rows from Graph so cancelled/moved Outlook events don't stale-block slots
    try:
        sync_calendar(user, db)
    except Exception as sync_err:
        logger.warning(f"[FindTimes] Calendar sync skipped: {sync_err}")

    busy_db_events = db.query(models.MeetingEvent).filter(
        models.MeetingEvent.is_project == False
    ).all()

    from datetime import timedelta
    busy_meetings_data = []
    for m in busy_db_events:
        if _is_cancelled_status(m.status):
            continue
        if not m.start_time:
            continue
        _, attendee_emails = _meeting_attendee_emails(db, m.id)
        organizer = (m.organizer_email or "").lower()
        if organizer not in involved_emails and not (set(attendee_emails) & involved_emails):
            continue
        s_iso = _iso_utc(m.start_time)
        if m.end_time:
            e_iso = _iso_utc(m.end_time)
        else:
            e_iso = _iso_utc(m.start_time + timedelta(hours=1))
        busy_meetings_data.append({
            "title": m.title or "Busy",
            "start": s_iso,
            "end": e_iso,
            "soft": _is_pending_meeting_status(m.status),
        })

    try:
        return calculate_custom_meeting_times(
            token, attendees_list, request.duration, request.protect_lunch,
            request.date, request.time, request.mode, busy_meetings_data,
            organizer_email=organizer_email,
        )
    except GraphAPIError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))

class ScheduleMeetingRequest(BaseModel):
    title: str
    start_time: str
    end_time: str
    attendees: List[AttendeePayload]
    cancel_meeting_id: Optional[int] = None
    remark: Optional[str] = None

@app.post("/api/schedule-meeting")
async def api_schedule_meeting(request: ScheduleMeetingRequest, user: dict = Depends(get_current_user), db: Session = Depends(get_db)):
    token = user["token"]
    logger.info(f"[Meetings] Scheduling meeting via API: title='{request.title}', user='{user.get('username')}', attendees={len(request.attendees)}")
    
    start_dt = datetime.fromisoformat(request.start_time.replace('Z', '+00:00'))
    
    # IDEMPOTENCY CHECK: Prevent duplicate rapid-fire submissions
    recent_meeting = db.query(models.MeetingEvent).filter(
        models.MeetingEvent.title == request.title,
        models.MeetingEvent.organizer_email == user["username"],
        models.MeetingEvent.start_time == start_dt
    ).first()
    
    if recent_meeting:
        logger.info(f"[Meetings] Duplicate meeting creation request ignored for meeting '{request.title}'")
        return {"status": "success", "meeting_id": recent_meeting.id, "state": recent_meeting.status, "teams_link": None, "message": "Duplicate request ignored."}
    
    # EXTERNAL CHECK
    company_domain = user["username"].split('@')[1] if '@' in user["username"] else "sync.com"
    is_external = any(company_domain.lower() not in a.email.lower() for a in request.attendees)
    
    # Check if VIP is present
    has_vip = any(getattr(a, "is_vip", False) for a in request.attendees)
    
    # VIPs pend ONLY if it's strictly internal
    status = "Scheduled" if is_external else ("Pending VIP Approval" if has_vip else "Scheduled")
    
    # Create Meeting in DB
    meeting = models.MeetingEvent(
        title=request.title,
        start_time=start_dt,
        end_time=datetime.fromisoformat(request.end_time.replace('Z', '+00:00')),
        location="Microsoft Teams",
        status=status,
        organizer_email=user["username"],
        remark=request.remark
    )
    db.add(meeting)
    db.commit()
    db.refresh(meeting)
    
    # Handle Rebook Cancellation
    if request.cancel_meeting_id:
        old_meeting = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == request.cancel_meeting_id).first()
        if old_meeting:
            _cancel_graph_for_meeting(old_meeting, user, comment="Rebooked")
            old_meeting.status = "Cancelled"
            _mark_meeting_tasks_cancelled(db, old_meeting.id)
            db.commit()
            logger.info(f"[Meetings] Cancelled old meeting {request.cancel_meeting_id} during rebook")
            
    # Create Attendee Tasks in DB
    for a in request.attendees:
        task_title = a.prep_task if (a.prep_task and a.prep_task.strip()) else f"Attend: {meeting.title}"
        task_desc = f"Preparation for meeting: {meeting.title}" if (a.prep_task and a.prep_task.strip()) else ""
        
        task = models.Task(
            meeting_id=meeting.id,
            title=task_title,
            description=task_desc,
            status="todo",
            priority="high" if getattr(a, "is_vip", False) else "medium",
            assignor_email=_norm_email(user.get("username")),
            source_type="meeting",
            source_id=str(meeting.id),
            target_date=start_dt.strftime("%Y-%m-%d"),
            hard_deadline=start_dt.strftime("%Y-%m-%d")
        )
        db.add(task)
        db.commit()
        db.refresh(task)
        
        attendee_email = _norm_email(a.email)
        _add_initial_assignees(db, task.id, [attendee_email], user.get("username") or "", is_vip=getattr(a, "is_vip", False))
        db.commit()
        assignment_fields = _task_assignment_fields(db, task)

        task_dict = {
            "id": str(task.id),
            "title": task.title,
            "description": task.description,
            "status": task.status,
            "priority": task.priority,
            "meeting": meeting.title,
            "email": attendee_email,
            "assigneeIds": assignment_fields["assigneeIds"],
            "creditedEmails": assignment_fields["creditedEmails"],
            "assignorEmail": assignment_fields["assignorEmail"],
            "credits": assignment_fields["credits"],
            "projectId": None,
            "meetingId": str(meeting.id),
            "targetDate": task.target_date,
            "due": task.hard_deadline
        }
        await event_hub.emit_task_event("task_created", task_dict, target_emails=[attendee_email], project_id=meeting.id)

    db.commit()

    teams_link = None
    attendees_list = [{"email": a.email, "is_vip": getattr(a, "is_vip", False)} for a in request.attendees]
    prep_tasks = [{"email": a.email, "task": a.prep_task} for a in request.attendees]
    graph_show_as = "tentative" if status == "Pending VIP Approval" else "busy"
    try:
        graph_event = _create_or_skip_graph_event(
            token, request.title, request.start_time, request.end_time,
            attendees_list, prep_tasks, show_as=graph_show_as,
        )
        if graph_event:
            _persist_graph_event(meeting, graph_event)
            teams_link = _join_url_from_graph(graph_event)
            db.commit()
    except GraphAPIError as e:
        meeting.status = "Cancelled"
        db.commit()
        raise HTTPException(status_code=502, detail=str(e))

    if status == "Pending VIP Approval":
        from graph import send_vip_confirmation_email
        for a in request.attendees:
            if getattr(a, "is_vip", False):
                send_vip_confirmation_email(token, a.email, meeting.id, meeting.title)

    organizer = _norm_email(user.get("username"))
    for a in request.attendees:
        attendee_email = _norm_email(a.email)
        if not attendee_email or attendee_email == organizer:
            continue
        if teams_link:
            _notify(
                db,
                attendee_email,
                f"Meeting '{meeting.title}' scheduled — join link ready",
                kind="meeting",
                link=teams_link if teams_link.startswith("http") else "/meetings",
            )
        else:
            _notify(
                db,
                attendee_email,
                f"You're invited to meeting '{meeting.title}'",
                kind="meeting",
                link="/meetings",
            )
    db.commit()

    logger.info(f"[Meetings] Meeting '{meeting.title}' scheduled with status='{status}', meeting_id={meeting.id}")
    return {"status": "success", "meeting_id": meeting.id, "state": status, "teams_link": teams_link}

class ApproveMeetingRequest(BaseModel):
    meeting_id: int

@app.post("/api/approve-meeting")
async def api_approve_meeting(request: ApproveMeetingRequest, user: dict = Depends(get_current_user), db: Session = Depends(get_db)):
    token = user["token"]
    user_email = user["username"].lower()
    logger.info(f"[Meetings] Approving meeting {request.meeting_id} requested by '{user_email}'")
    
    meeting = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == request.meeting_id).first()
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")
        
    attendees = db.query(models.Task).filter(models.Task.meeting_id == meeting.id).all()
    is_admin = is_admin_email(user_email) or (user.get("user", {}).get("role") or "").lower() == "admin"
    is_vip_attendee = _is_vip_attendee_email(db, meeting.id, user_email) or any(
        (a.priority == "high") and a.email and a.email.lower() == user_email for a in attendees
    )

    if not (is_admin or is_vip_attendee):
        raise HTTPException(status_code=403, detail="Forbidden: You are not authorized to approve this meeting")

    attendees_list = [{"email": a.email, "is_vip": (a.priority == "high")} for a in attendees if a.email]
    prep_tasks = [{"email": a.email, "task": a.title} for a in attendees if a.email]

    teams_link = meeting.teams_join_url
    start_iso = _iso_utc(meeting.start_time) if meeting.start_time else None
    end_iso = _iso_utc(meeting.end_time) if meeting.end_time else None
    try:
        if is_real_graph_event_id(meeting.graph_event_id):
            _patch_graph_for_meeting(meeting, user, show_as="busy")
        elif start_iso and end_iso:
            graph_event = _create_or_skip_graph_event(
                token, meeting.title, start_iso, end_iso, attendees_list, prep_tasks, show_as="busy"
            )
            if graph_event:
                _persist_graph_event(meeting, graph_event)
                teams_link = _join_url_from_graph(graph_event) or teams_link
    except GraphAPIError as e:
        raise HTTPException(status_code=502, detail=str(e))

    meeting.status = "Scheduled"
    db.commit()

    # Broadcast real-time SSE update for all attendees
    attendee_emails = [a.email for a in attendees if a.email]
    all_targets = list(set(attendee_emails + ([meeting.organizer_email] if meeting.organizer_email else [])))
    for a in attendees:
        task_dict = {
            "id": str(a.id),
            "title": a.title or f"Attend: {meeting.title}",
            "meeting": meeting.title,
            "status": "done",
            "meetingStatus": "Scheduled",
            "email": a.email,
            "meetingId": str(meeting.id),
        }
        await event_hub.emit_task_event("task_updated", task_dict, target_emails=all_targets, project_id=meeting.id)
        
    return {"status": "success", "state": "Scheduled", "teams_link": teams_link}

class DeclineMeetingRequest(BaseModel):
    meeting_id: int
    remark: Optional[str] = None

@app.post("/api/decline-meeting")
async def api_decline_meeting(request: DeclineMeetingRequest, user: dict = Depends(get_current_user), db: Session = Depends(get_db)):
    user_email = user["username"].lower()
    logger.info(f"[Meetings] Declining meeting {request.meeting_id} requested by '{user_email}'")
    meeting = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == request.meeting_id).first()
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")

    attendees = db.query(models.Task).filter(models.Task.meeting_id == meeting.id).all()
    is_admin = is_admin_email(user_email) or (user.get("user", {}).get("role") or "").lower() == "admin"
    is_organizer = (meeting.organizer_email and meeting.organizer_email.lower() == user_email)
    is_vip_attendee = _is_vip_attendee_email(db, meeting.id, user_email) or any((a.priority == "high") and a.email and a.email.lower() == user_email for a in attendees)
    is_attendee = any(a.email and a.email.lower() == user_email for a in attendees)

    if not (is_admin or is_organizer or is_vip_attendee or is_attendee):
        raise HTTPException(status_code=403, detail="Forbidden: You are not authorized to decline this meeting")

    _cancel_graph_for_meeting(meeting, user, comment=request.remark or "Declined")
    meeting.status = "Declined"
    if request.remark:
        meeting.remark = request.remark
    cancelled_tasks = _mark_meeting_tasks_cancelled(db, meeting.id)
    db.commit()

    attendees = cancelled_tasks or db.query(models.Task).filter(models.Task.meeting_id == meeting.id).all()
    attendee_emails = [a.email for a in attendees if a.email]
    all_targets = list(set(attendee_emails + ([meeting.organizer_email] if meeting.organizer_email else [])))
    for a in attendees:
        task_dict = {
            "id": str(a.id),
            "title": a.title or f"Attend: {meeting.title}",
            "meeting": meeting.title,
            "status": "cancelled",
            "meetingStatus": "Declined",
            "email": a.email,
            "meetingId": str(meeting.id),
        }
        await event_hub.emit_task_event("task_updated", task_dict, target_emails=all_targets, project_id=meeting.id)

    return {"status": "success", "state": "Declined"}


# ==========================================
# ADMIN ROUTES (EXTENDED & CONSOLIDATED)
# ==========================================

class MailApprovalDecision(BaseModel):
    approver_email: str = ""


@app.get("/api/admin/mail-approvals")
def admin_mail_approvals(db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    rows = db.query(models.MailApproval).order_by(models.MailApproval.created_at.desc()).limit(50).all()
    titles = {}
    project_ids = {row.project_id for row in rows if row.project_id}
    if project_ids:
        for project in db.query(models.MeetingEvent).filter(models.MeetingEvent.id.in_(project_ids)).all():
            titles[project.id] = project.title
    return [
        {
            "id": row.id,
            "project_id": row.project_id,
            "project_title": titles.get(row.project_id) or "",
            "step_number": row.step_number,
            "subject": row.subject,
            "requested_by": row.requested_by,
            "approver_email": row.approver_email,
            "admin_approved": row.admin_approved,
            "person_approved": row.person_approved,
            "csv_sent": row.csv_sent,
            "status": row.status,
        }
        for row in rows
    ]


@app.post("/api/admin/mail-approvals/{approval_id}/approve")
def admin_approve_mail(approval_id: int, payload: MailApprovalDecision, db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    row = db.query(models.MailApproval).filter(models.MailApproval.id == approval_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Approval not found")
    from pipeline_routes import _notify_person
    row.admin_approved = True
    row.person_approved = True
    row.status = "approved"
    row.updated_at = datetime.utcnow()
    if row.template_id:
        saved = db.query(models.CampaignEmailTemplate).filter(models.CampaignEmailTemplate.id == row.template_id).first()
        if saved:
            saved.admin_approved = True
            saved.updated_at = datetime.utcnow()
    if row.requested_by:
        _notify_person(
            db,
            row.requested_by,
            f"Your step {row.step_number} template “{row.subject}” is approved. You can send that mail.",
            "/notifications",
        )
    db.commit()
    logger.info("[MailApproval] admin %s approved step %s for %s", admin.get("username"), row.step_number, row.requested_by)
    return {"status": "success"}


@app.get("/api/admin/security")
def admin_security(admin: dict = Depends(get_current_admin)):
    from dotenv import dotenv_values
    env_path = os.path.join(os.path.dirname(__file__), ".env")
    vals = dotenv_values(env_path)
    test_mail = str(vals.get("CAMPAIGN_EMAIL_TEST_MODE") or "false").lower() in ("true", "1", "yes")
    test_auth = str(vals.get("ALLOW_TEST_AUTH") or "false").lower() in ("true", "1", "yes")
    return {
        "dev_tools": False,
        "campaign_email_test_mode": test_mail,
        "allow_test_auth": test_auth,
        "lead_access": "Only the project owner, a granted step, or the assigned telecaller can open a lead.",
        "survey_tokens": "Survey links stay on the server. They are not sent to other users.",
        "admin": admin["username"],
    }


@app.get("/api/admin/check")
def admin_check(admin: dict = Depends(get_current_admin)):
    return {
        "status": "ok",
        "is_admin": True,
        "email": admin["username"],
        "admin": admin["username"]
    }

@app.get("/api/admin/stats")
def admin_get_stats(db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    total_users = db.query(models.User).count()
    total_meetings = db.query(models.MeetingEvent).filter(models.MeetingEvent.is_project.isnot(True)).count()
    pending_approvals = db.query(models.MeetingEvent).filter(models.MeetingEvent.status == "Pending VIP Approval").count()

    total_tasks = db.query(models.Task).count()
    completed_tasks = db.query(models.Task).filter(models.Task.status.in_(["done", "completed"])).count()
    
    return {
        "total_users": total_users,
        "total_meetings": total_meetings,
        "pending_approvals": pending_approvals,
        "total_tasks": total_tasks,
        "completed_tasks": completed_tasks,
        "system_health": "operational"
    }

@app.get("/api/admin/tasks")
def admin_get_tasks(db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    tasks = db.query(models.Task).all()
    unified_tasks = []
    for t in tasks:
        assignees = _live_assignments(db, t.id)
        unified_tasks.append({
            "id": t.id,
            "sourceType": t.source_type or "manual",
            "source_table": "attendee_tasks" if t.meeting_id else "project_tasks",
            "title": t.title,
            "description": t.description or "",
            "status": t.status,
            "priority": t.priority,
            "assignor_email": t.assignor_email or "",
            "assignee_email": assignees[0].email if assignees else "",
            "assignees": [a.email for a in assignees],
            "credited_emails": _credited_emails(db, t.id),
            "start_date": t.start_date or "",
            "due_date": t.hard_deadline or t.target_date or "",
            "project_id": t.project_id,
            "meeting_id": t.meeting_id,
            "weight": t.weight or 1
        })
    return unified_tasks

class AdminTaskUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    status: Optional[str] = None
    priority: Optional[str] = None
    assignee_email: Optional[str] = None
    start_date: Optional[str] = None
    due_date: Optional[str] = None
    source_table: Optional[str] = None

@app.put("/api/admin/tasks/{task_id}")
async def admin_update_task(task_id: int, update: AdminTaskUpdate, db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    logger.info(f"[Admin] Updating task {task_id} by admin='{admin.get('username')}'")

    task = db.query(models.Task).filter(models.Task.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")

    if update.title is not None:
        task.title = update.title
    if update.description is not None:
        task.description = update.description
    if update.status is not None:
        task.status = update.status
    if update.priority is not None:
        task.priority = update.priority
    if update.start_date is not None:
        task.start_date = update.start_date
    if update.due_date is not None:
        task.hard_deadline = update.due_date

    assignee_email = ""
    if update.assignee_email is not None:
        desired = [_norm_email(update.assignee_email)] if update.assignee_email.strip() else []
        _apply_live_assignees(db, task_id, desired, admin.get("username") or "")
        live = _live_assignee_emails(db, task_id)
        assignee_email = live[0] if live else ""
    else:
        live = _live_assignee_emails(db, task_id)
        assignee_email = live[0] if live else ""
        
    db.commit()
    task_dict = {
        "id": str(task.id),
        "sourceType": task.source_type or "manual",
        "title": task.title,
        "status": task.status,
        "priority": task.priority,
        "assignee_email": assignee_email
    }
    target_emails = [assignee_email] if assignee_email else []
    project_id = task.project_id or task.meeting_id
    await event_hub.emit_task_event("task_updated", task_dict, target_emails=target_emails, project_id=project_id)
    return {"status": "success", "task": task_dict}

@app.delete("/api/admin/tasks/{task_id}")
async def admin_delete_task(task_id: int, db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    logger.info(f"[Admin] Deleting task id={task_id} requested by admin='{admin.get('username')}'")
    task = db.query(models.Task).filter(models.Task.id == task_id).first()
    if task:
        project_id = task.project_id or task.meeting_id
        db.delete(task)
        db.commit()
        await event_hub.emit_task_event("task_deleted", {"id": str(task_id)}, project_id=project_id)
        return {"status": "deleted"}
    raise HTTPException(status_code=404, detail="Task not found")

@app.get("/api/admin/meetings")
def admin_get_meetings(db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    meetings = db.query(models.MeetingEvent).order_by(models.MeetingEvent.start_time.desc()).all()
    result = []
    for m in meetings:
        tasks = db.query(models.Task).filter(models.Task.meeting_id == m.id).all()
        has_vip = False
        attendee_list = []
        for t in tasks:
            assignees = db.query(models.TaskAssignment).filter(models.TaskAssignment.task_id == t.id).all()
            if any(a.is_vip for a in assignees):
                has_vip = True
            for a in assignees:
                attendee_list.append({
                    "email": a.email,
                    "is_vip": a.is_vip,
                    "title": t.title,
                    "task_description": t.title,
                    "status": t.status
                })
        
        result.append({
            "id": m.id,
            "title": m.title,
            "start_time": m.start_time.isoformat() + "Z" if m.start_time else None,
            "end_time": m.end_time.isoformat() + "Z" if m.end_time else None,
            "location": m.location,
            "status": m.status,
            "organizer_email": m.organizer_email,
            "is_project": m.is_project,
            "project_id": m.project_id,
            "remark": m.remark,
            "has_vip": has_vip,
            "attendees": attendee_list
        })
    return result

class AdminMeetingStatusUpdate(BaseModel):
    status: str
    remark: Optional[str] = None

@app.put("/api/admin/meetings/{meeting_id}/status")
async def admin_update_meeting_status(meeting_id: int, update: AdminMeetingStatusUpdate, db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    meeting = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == meeting_id).first()
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")
    
    meeting.status = update.status
    if update.remark is not None:
        meeting.remark = update.remark
    if _is_cancelled_status(update.status):
        _mark_meeting_tasks_cancelled(db, meeting.id)
    db.commit()

    tasks = db.query(models.Task).filter(models.Task.meeting_id == meeting.id).all()
    for t in tasks:
        assignees = db.query(models.TaskAssignment).filter(models.TaskAssignment.task_id == t.id).all()
        attendee_emails = [a.email for a in assignees]
        targets = list(set(attendee_emails + ([meeting.organizer_email] if meeting.organizer_email else [])))
        
        task_dict = {
            "id": str(t.id),
            "title": t.title or f"Attend: {meeting.title}",
            "meeting": meeting.title,
            "status": "done" if update.status == "Scheduled" else t.status,
            "meetingStatus": update.status,
            "email": attendee_emails[0] if attendee_emails else "",
            "meetingId": str(meeting.id)
        }
        await event_hub.emit_task_event("task_updated", task_dict, target_emails=targets, project_id=meeting.id)

    return {"status": "success", "new_status": meeting.status, "meeting_id": meeting.id}

@app.delete("/api/admin/meetings/{meeting_id}")
async def admin_delete_meeting(meeting_id: int, db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    meeting = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == meeting_id).first()
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")
    
    # Broadcast and delete associated attendee tasks
    tasks = db.query(models.Task).filter(models.Task.meeting_id == meeting_id).all()
    for t in tasks:
        await event_hub.emit_task_event("task_deleted", {"id": str(t.id)}, target_emails=[t.email] if t.email else [], project_id=meeting_id)
        db.delete(t)

    db.delete(meeting)
    db.commit()
    return {"status": "deleted"}

@app.get("/api/admin/users")
def admin_get_users(db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    users = db.query(models.User).all()
    roles = {r.id: r for r in db.query(models.OrgRole).all()}
    return [
        {
            "email": u.email,
            "name": u.name,
            "photo_url": u.photo_url,
            "role": (roles.get(u.org_role_id).name if u.org_role_id and roles.get(u.org_role_id) else u.role),
            "orgRoleId": u.org_role_id,
            "orgRole": roles.get(u.org_role_id).name if u.org_role_id and roles.get(u.org_role_id) else u.role,
            "globalPowers": parse_powers(roles[u.org_role_id].global_powers) if u.org_role_id and roles.get(u.org_role_id) else [],
            "created_at": u.created_at,
            "last_login": u.last_login
        }
        for u in users
    ]


def _admin_task_row(db: Session, t: models.Task) -> dict:
    assignees = _live_assignments(db, t.id)
    assignee_emails = [a.email for a in assignees if a.email]
    return {
        "id": t.id,
        "title": t.title,
        "description": t.description or "",
        "status": t.status,
        "priority": t.priority,
        "assignor_email": t.assignor_email or "",
        "assignee_email": assignee_emails[0] if assignee_emails else "",
        "assignees": assignee_emails,
        "credited_emails": _credited_emails(db, t.id),
        "start_date": t.start_date or "",
        "due_date": t.hard_deadline or t.target_date or "",
        "project_id": t.project_id,
        "meeting_id": t.meeting_id,
        "source_type": t.source_type or "manual",
    }


def _admin_meeting_row(db: Session, m: models.MeetingEvent) -> dict:
    _, emails = _meeting_attendee_emails(db, m.id)
    return {
        "id": m.id,
        "title": m.title,
        "start_time": m.start_time.isoformat() + "Z" if m.start_time else None,
        "end_time": m.end_time.isoformat() + "Z" if m.end_time else None,
        "status": m.status,
        "location": m.location or "",
        "organizer_email": m.organizer_email or "",
        "attendees": emails,
        "is_project": bool(m.is_project),
    }


@app.get("/api/admin/users/overview")
def admin_user_overview(email: str, db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    """Export-ready per-user dossier: assigned tasks, delegated tasks, meetings, issues."""
    target = (email or "").strip().lower()
    if not target:
        raise HTTPException(status_code=400, detail="email is required")

    user_row = db.query(models.User).filter(models.User.email.ilike(target)).first()
    profile = {
        "email": user_row.email if user_row else target,
        "name": user_row.name if user_row else target,
        "photo_url": user_row.photo_url if user_row else None,
        "role": user_row.role if user_row else "Standard",
        "created_at": user_row.created_at if user_row else None,
        "last_login": user_row.last_login if user_row else None,
    }

    assigned_ids = [
        row.task_id
        for row in db.query(models.TaskAssignment).filter(models.TaskAssignment.email.ilike(target)).all()
    ]
    tasks_assigned = []
    if assigned_ids:
        for t in db.query(models.Task).filter(models.Task.id.in_(assigned_ids)).all():
            if (t.status or "").lower().find("cancel") >= 0:
                continue
            tasks_assigned.append(_admin_task_row(db, t))

    tasks_delegated = []
    for t in db.query(models.Task).filter(models.Task.assignor_email.ilike(target)).all():
        if (t.status or "").lower().find("cancel") >= 0:
            continue
        assignees = db.query(models.TaskAssignment).filter(models.TaskAssignment.task_id == t.id).all()
        assignee_emails = [a.email.lower() for a in assignees if a.email]
        if target in assignee_emails:
            continue
        tasks_delegated.append(_admin_task_row(db, t))

    meetings_organized = []
    for m in db.query(models.MeetingEvent).filter(
        models.MeetingEvent.organizer_email.ilike(target),
        models.MeetingEvent.is_project == False,
    ).order_by(models.MeetingEvent.start_time.desc()).all():
        meetings_organized.append(_admin_meeting_row(db, m))

    attended_ids = set()
    for t in db.query(models.Task).join(models.TaskAssignment).filter(
        models.TaskAssignment.email.ilike(target),
        models.Task.meeting_id.isnot(None),
    ).all():
        if t.meeting_id:
            attended_ids.add(t.meeting_id)

    meetings_attended = []
    if attended_ids:
        for m in db.query(models.MeetingEvent).filter(
            models.MeetingEvent.id.in_(list(attended_ids)),
            models.MeetingEvent.is_project == False,
        ).order_by(models.MeetingEvent.start_time.desc()).all():
            meetings_attended.append(_admin_meeting_row(db, m))

    issues = []
    for issue in db.query(models.Issue).filter(
        (models.Issue.creator_email.ilike(target)) | (models.Issue.assigned_to.ilike(target))
    ).all():
        issues.append({
            "id": issue.id,
            "title": issue.title,
            "status": issue.status,
            "creator_email": issue.creator_email,
            "assigned_to": issue.assigned_to,
            "created_at": issue.created_at,
            "task_id": issue.task_id,
        })

    return {
        "user": profile,
        "summary": {
            "tasks_assigned": len(tasks_assigned),
            "tasks_delegated": len(tasks_delegated),
            "meetings_organized": len(meetings_organized),
            "meetings_attended": len(meetings_attended),
            "issues": len(issues),
        },
        "tasks_assigned": tasks_assigned,
        "tasks_delegated": tasks_delegated,
        "meetings_organized": meetings_organized,
        "meetings_attended": meetings_attended,
        "issues": issues,
    }

class AdminBroadcastRequest(BaseModel):
    message: str
    level: Optional[str] = "info"

@app.post("/api/admin/broadcast")
async def admin_broadcast(req: AdminBroadcastRequest, db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    from datetime import datetime
    users = db.query(models.User).all()
    now_str = datetime.utcnow().isoformat() + "Z"
    for u in users:
        _notify(db, u.email, f"[{(req.level or 'info').upper()}] {req.message}", kind="system", link="/notifications")
    db.commit()

    broadcast_payload = {
        "type": "system_broadcast",
        "message": req.message,
        "level": req.level,
        "sender": admin["username"],
        "timestamp": now_str
    }
    await event_hub.emit_task_event("system_broadcast", broadcast_payload)
    return {"status": "success", "recipients": len(users), "message": req.message}

@app.get("/api/admin/issues")
def admin_get_issues(db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    issues = db.query(models.Issue).all()
    return issues

@app.delete("/api/admin/issues/{issue_id}")
def admin_delete_issue(issue_id: int, db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    issue = db.query(models.Issue).filter(models.Issue.id == issue_id).first()
    if not issue:
        raise HTTPException(status_code=404, detail="Issue not found")
    db.delete(issue)
    db.commit()
    return {"status": "deleted"}

class GlobalAnnouncementCreate(BaseModel):
    content: str
    style: Optional[str] = "default"
    image_data: Optional[str] = None
    status: Optional[str] = None # 'pending' or 'approved'

class GlobalAnnouncementUpdate(BaseModel):
    content: Optional[str] = None
    style: Optional[str] = None
    image_data: Optional[str] = None
    status: Optional[str] = None # 'pending', 'approved', 'rejected'
    is_active: Optional[bool] = None

@app.get("/api/announcements")
def get_global_announcements(db: Session = Depends(get_db)):
    anns = db.query(models.GlobalAnnouncement).filter(
        models.GlobalAnnouncement.is_active == True,
        models.GlobalAnnouncement.status == "approved"
    ).order_by(models.GlobalAnnouncement.id.desc()).all()
    res = []
    for a in anns:
        u = db.query(models.User).filter(models.User.email == a.author_email).first()
        author_name = u.name if (u and u.name) else (a.author_email.split("@")[0].replace(".", " ").title() if a.author_email else "Operations")
        res.append({
            "id": a.id,
            "content": a.content,
            "style": a.style,
            "author_email": a.author_email,
            "author_name": author_name,
            "created_at": a.created_at,
            "image_data": a.image_data,
            "status": a.status or "approved",
            "is_active": a.is_active
        })
    return res

@app.post("/api/announcements")
def create_global_announcement(ann: GlobalAnnouncementCreate, db: Session = Depends(get_db), current_user: dict = Depends(get_current_user)):
    from datetime import datetime
    email = current_user.get("username", "").lower()
    is_admin = is_admin_email(email) or (current_user.get("user", {}).get("role") or "").lower() == "admin"
    
    # If admin submits, status is approved by default (or as requested). If non-admin submits, it requires approval (status: 'pending')
    if is_admin:
        status = ann.status if ann.status in ["approved", "pending"] else "approved"
        approved_by = email if status == "approved" else None
        approved_at = (datetime.utcnow().isoformat() + "Z") if status == "approved" else None
    else:
        status = "pending"
        approved_by = None
        approved_at = None

    db_ann = models.GlobalAnnouncement(
        content=ann.content,
        style=ann.style or "default",
        author_email=email,
        created_at=datetime.utcnow().isoformat() + "Z",
        is_active=True,
        image_data=ann.image_data,
        status=status,
        approved_by=approved_by,
        approved_at=approved_at
    )
    db.add(db_ann)
    db.commit()
    db.refresh(db_ann)
    return {
        "status": "success",
        "id": db_ann.id,
        "announcement_status": db_ann.status,
        "requires_approval": status == "pending"
    }

@app.get("/api/admin/announcements")
def admin_get_all_announcements(db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    anns = db.query(models.GlobalAnnouncement).order_by(models.GlobalAnnouncement.id.desc()).all()
    res = []
    for a in anns:
        u = db.query(models.User).filter(models.User.email == a.author_email).first()
        author_name = u.name if (u and u.name) else (a.author_email.split("@")[0].replace(".", " ").title() if a.author_email else "Operations")
        res.append({
            "id": a.id,
            "content": a.content,
            "style": a.style,
            "author_email": a.author_email,
            "author_name": author_name,
            "created_at": a.created_at,
            "image_data": a.image_data,
            "status": a.status or "approved",
            "is_active": a.is_active,
            "approved_by": a.approved_by,
            "approved_at": a.approved_at
        })
    return res

@app.put("/api/admin/announcements/{ann_id}")
def admin_update_global_announcement(ann_id: int, body: GlobalAnnouncementUpdate, db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    from datetime import datetime
    db_ann = db.query(models.GlobalAnnouncement).filter(models.GlobalAnnouncement.id == ann_id).first()
    if not db_ann:
        raise HTTPException(status_code=404, detail="Announcement not found")
    
    if body.content is not None:
        db_ann.content = body.content
    if body.style is not None:
        db_ann.style = body.style
    if body.image_data is not None:
        db_ann.image_data = body.image_data
    if body.is_active is not None:
        db_ann.is_active = body.is_active
    if body.status is not None:
        db_ann.status = body.status
        if body.status == "approved":
            db_ann.approved_by = admin.get("username", "admin")
            db_ann.approved_at = datetime.utcnow().isoformat() + "Z"
            db_ann.is_active = True
        elif body.status == "rejected":
            db_ann.is_active = False

    db.commit()
    db.refresh(db_ann)
    return {"status": "success", "id": db_ann.id, "announcement_status": db_ann.status, "is_active": db_ann.is_active}

@app.delete("/api/admin/announcements/{ann_id}")
def admin_delete_global_announcement(ann_id: int, db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    db_ann = db.query(models.GlobalAnnouncement).filter(models.GlobalAnnouncement.id == ann_id).first()
    if not db_ann:
        raise HTTPException(status_code=404, detail="Announcement not found")
    db.delete(db_ann)
    db.commit()
    return {"status": "success"}

@app.delete("/api/announcements/{ann_id}")
def delete_global_announcement(ann_id: int, db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    db_ann = db.query(models.GlobalAnnouncement).filter(models.GlobalAnnouncement.id == ann_id).first()
    if not db_ann:
        raise HTTPException(status_code=404, detail="Not found")
    db.delete(db_ann)
    db.commit()
    return {"status": "success"}

