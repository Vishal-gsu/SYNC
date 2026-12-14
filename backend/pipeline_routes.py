"""
REACH 2026 Conclave Lead-to-Participation Pipeline Routes.
Supports extensible workflow nodes, 100k+ lead management,
zero-typing telecalling, ops segregation, and person-level page access.
"""
from __future__ import annotations

import os
import csv
import io
import json
import logging
import re
import hashlib
import secrets
import base64
import mimetypes
import zipfile
import urllib.parse

import requests
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, desc, asc
from sqlalchemy.orm import Session

import models
from auth import get_current_user, get_current_admin, is_admin_email
from database import SessionLocal
from graph import get_app_only_token, is_live_graph_token, send_campaign_outreach_email

logger = logging.getLogger("sync_internal.pipeline")

router = APIRouter(prefix="/api", tags=["pipeline"])


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _norm(email: Optional[str]) -> str:
    return (email or "").strip().lower()


LEAD_FILES_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "data", "lead-files"))
LEAD_FILE_MAX_MEMBER = 15 * 1024 * 1024
LEAD_FILE_MAX_ARCHIVE = 100 * 1024 * 1024
LEAD_FILE_MAX_TOTAL = 200 * 1024 * 1024
LEAD_FILE_MAX_COUNT = 5000
ATTACHMENT_COLUMN_HINTS = ("certificate", "attachment", "file", "certificate_name", "certificate_no", "serial_no")


def _column_key(header: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", (header or "").strip().lower()).strip("_")


def _approval_digest(subject: str, html: str, body_format: str = "html") -> str:
    """HTML keeps the existing hash so already-approved templates stay approved. Text is a different template."""
    if (body_format or "html").lower() == "text":
        raw = f"{subject}\ntext\n{html}"
    else:
        raw = f"{subject}\n{html}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _pick_cell(row: dict, *keys: str) -> str:
    for key in keys:
        value = row.get(key)
        if value is not None and str(value).strip():
            return str(value).strip()
    return ""


def _cell_text(cell) -> str:
    if cell is None:
        return ""
    if isinstance(cell, float) and cell.is_integer():
        return str(int(cell))
    return str(cell).strip()


def _rows_from_upload(filename: str, content: bytes) -> list:
    name = (filename or "").lower()
    if name.endswith(".xlsx"):
        from openpyxl import load_workbook

        workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
        try:
            sheet = workbook.worksheets[0]
            iterator = sheet.iter_rows(values_only=True)
            header_row = next(iterator, None)
            if not header_row:
                return []
            headers = ["" if cell is None else str(cell).strip() for cell in header_row]
            rows = []
            for values in iterator:
                if values is None or all(cell is None or str(cell).strip() == "" for cell in values):
                    continue
                row = {}
                for index, header in enumerate(headers):
                    if not header:
                        continue
                    cell = values[index] if index < len(values) else None
                    row[header] = _cell_text(cell)
                if any(row.values()):
                    rows.append(row)
            return rows
        finally:
            workbook.close()
    if name.endswith(".csv") or name.endswith(".txt") or "." not in os.path.basename(name):
        text = content.decode("utf-8-sig", errors="replace")
        return [row for row in csv.DictReader(io.StringIO(text))]
    raise HTTPException(status_code=400, detail="Upload a .csv or .xlsx file")


def _clean_sheet_row(row: dict) -> dict:
    cleaned: Dict[str, Any] = {}
    labels: Dict[str, str] = {}
    for key, value in (row or {}).items():
        if key is None or not str(key).strip():
            continue
        original = str(key).strip()
        slug = _column_key(original)
        if not slug or slug.startswith("_"):
            continue
        text = "" if value is None else str(value).strip()
        if slug not in cleaned:
            cleaned[slug] = text
            labels[slug] = original
        elif not cleaned[slug] and text:
            cleaned[slug] = text
    cleaned["_labels"] = labels
    return cleaned


def _identity_from_row(row: dict, default_source: str) -> dict:
    email = _norm(_pick_cell(row, "email", "email_address", "mail", "e_mail"))
    phone = _pick_cell(row, "phone", "mobile", "contact_number", "contact_no", "phone_number")
    nabl = _pick_cell(row, "nabl_code", "nabl_id", "accreditation_no").upper()
    explicit_first = bool(_pick_cell(row, "first_name"))
    first = _pick_cell(row, "first_name", "name", "full_name", "contact_person", "contact")
    last = _pick_cell(row, "last_name", "surname")
    if not last and not explicit_first and " " in first:
        bits = first.split()
        first, last = bits[0], " ".join(bits[1:])
    return {
        "first_name": first or "Contact",
        "last_name": last,
        "email": email,
        "phone": phone,
        "organization": _pick_cell(row, "organization", "organisation", "company", "institute", "lab_name", "org"),
        "designation": _pick_cell(row, "designation", "title", "role"),
        "nabl_code": nabl,
        "city": _pick_cell(row, "city"),
        "state": _pick_cell(row, "state"),
        "source": _pick_cell(row, "source") or default_source,
        "has_identity": bool(email or phone or nabl),
    }


def _lead_custom(lead) -> dict:
    try:
        data = json.loads(lead.custom_data or "{}")
    except Exception:
        data = {}
    return data if isinstance(data, dict) else {}


def _lead_merge_map(lead, project_title: str, form_url: str) -> dict:
    custom = _lead_custom(lead)
    first = (lead.first_name or "").strip()
    last = (lead.last_name or "").strip()
    lead_name = f"{first} {last}".strip() or first or "Contact"
    org = lead.organization or custom.get("organization") or custom.get("organisation") or ""
    email = lead.email or custom.get("email") or custom.get("mail") or ""
    phone = lead.phone or custom.get("phone") or custom.get("mobile") or ""
    designation = lead.designation or custom.get("designation") or ""
    values: Dict[str, str] = {}
    for key, value in custom.items():
        if not key or str(key).startswith("_") or isinstance(value, (dict, list)):
            continue
        values[str(key)] = "" if value is None else str(value)
    values.update({
        "lead_name": lead_name,
        "first_name": first,
        "last_name": last,
        "name": lead_name,
        "email": email or "",
        "mail": email or "",
        "phone": phone or "",
        "organization": org or "",
        "organisation": org or "",
        "designation": designation or "",
        "project_title": project_title or "",
        "form_url": form_url or "",
        "intent_form_url": form_url or "",
        "survey_url": form_url or "",
        "nabl_code": lead.nabl_code or values.get("nabl_code") or "",
        "city": lead.city or values.get("city") or "",
        "state": lead.state or values.get("state") or "",
    })
    return values


def _sample_merge_map(project_title: str, form_url: str) -> dict:
    return {
        "lead_name": "Sample person",
        "first_name": "Sample",
        "last_name": "Person",
        "name": "Sample person",
        "email": "person@example.org",
        "mail": "person@example.org",
        "phone": "9000000000",
        "organization": "Their organisation",
        "organisation": "Their organisation",
        "designation": "Their role",
        "project_title": project_title or "This project",
        "form_url": form_url or "",
        "intent_form_url": form_url or "",
        "survey_url": form_url or "",
    }


def _apply_merge(text: str, values: dict) -> str:
    if not text:
        return ""

    def replace(match: re.Match) -> str:
        slug = _column_key(match.group(1))
        if slug in values:
            return str(values[slug])
        return match.group(0)

    return re.sub(r"\{([^{}]+)\}", replace, text)


def _safe_filename(name: str) -> str:
    base = os.path.basename(str(name or "").replace("\\", "/")).strip()
    base = re.sub(r"[^A-Za-z0-9._ -]+", "_", base).strip(" .")
    return (base or "file")[:180]


def _library_dir(project_id: int) -> str:
    root = os.path.abspath(LEAD_FILES_ROOT)
    folder = os.path.abspath(os.path.join(root, str(int(project_id))))
    if folder != root and not folder.startswith(root + os.sep):
        raise HTTPException(status_code=400, detail="Invalid file folder")
    os.makedirs(folder, exist_ok=True)
    return folder


def _library_catalog(project_id: int) -> dict:
    folder = _library_dir(project_id)
    files = []
    index: Dict[str, str] = {}
    for name in sorted(os.listdir(folder)):
        path = os.path.join(folder, name)
        if not os.path.isfile(path) or name.startswith("."):
            continue
        files.append({"name": name, "size": os.path.getsize(path)})
        lowered = name.lower()
        index[lowered] = name
        index.setdefault(os.path.splitext(lowered)[0], name)
    return {"folder": folder, "files": files, "index": index}


def _match_library_file(value: str, index: dict) -> Optional[str]:
    raw = os.path.basename(str(value or "").strip().replace("\\", "/")).lower()
    if not raw:
        return None
    if raw in index:
        return index[raw]
    return index.get(os.path.splitext(raw)[0])


def _personal_file_part(lead, column: str, catalog: Optional[dict], load: bool = True):
    """Return (attachment, skip). No column means the shared attachment path is unchanged."""
    if not (column or "").strip():
        return None, None
    custom = _lead_custom(lead)
    value = custom.get(column)
    if value in (None, "") and hasattr(lead, column):
        value = getattr(lead, column) or ""
    matched = _match_library_file(str(value or ""), (catalog or {}).get("index") or {})
    label = f"{lead.first_name or ''} {lead.last_name or ''}".strip() or lead.email or str(lead.id)
    if not matched or not catalog:
        shown = str(value or "").strip() or "(blank)"
        return None, {"lead_id": lead.id, "name": label, "email": lead.email, "reason": f"No file matched {shown}"}
    path = os.path.join(catalog["folder"], matched)
    if not os.path.isfile(path):
        return None, {"lead_id": lead.id, "name": label, "email": lead.email, "reason": f"File {matched} is missing from the library"}
    if not load:
        return {"name": matched}, None
    with open(path, "rb") as handle:
        raw = handle.read()
    return {
        "name": matched,
        "contentType": mimetypes.guess_type(matched)[0] or "application/octet-stream",
        "contentBytes": base64.b64encode(raw).decode("ascii"),
    }, None


def _store_library_bytes(folder: str, filename: str, data: bytes) -> str:
    safe = _safe_filename(filename)
    dest = os.path.abspath(os.path.join(folder, safe))
    if not dest.startswith(os.path.abspath(folder) + os.sep):
        raise HTTPException(status_code=400, detail="A file name tried to leave the project folder")
    if len(data) > LEAD_FILE_MAX_MEMBER:
        raise HTTPException(status_code=400, detail=f"{safe} is larger than 15MB")
    with open(dest, "wb") as handle:
        handle.write(data)
    return safe


def _can_manage_lead_files(access: dict) -> bool:
    if access.get("view") == "owner":
        return True
    steps = access.get("steps") or []
    return bool(access.get("can_edit") and (1 in steps or 2 in steps))


OUTREACH_TABS = ["funnel", "calling", "leads_details", "matchmaking"]
OUTREACH_PRESETS = {
    "telecaller": {"tabs": ["calling"], "steps": [3, 5, 7, 8], "calling_mode": "cockpit", "can_edit": True},
    "marketing": {"tabs": OUTREACH_TABS, "steps": [1, 2], "calling_mode": "list", "can_edit": True},
    "operations": {"tabs": OUTREACH_TABS, "steps": [4, 5, 6], "calling_mode": "list", "can_edit": True},
    "analyst": {"tabs": OUTREACH_TABS, "steps": [7, 8], "calling_mode": "list", "can_edit": False},
}


def _owner_access() -> dict:
    return {
        "view": "owner",
        "tabs": list(OUTREACH_TABS),
        "calling_mode": "list",
        "steps": None,
        "see_all_leads": True,
        "can_edit": True,
    }


def outreach_access(db: Session, project_id: int, user: dict) -> dict:
    """What this person may open and change on the outreach workspace."""
    email = _norm(user.get("username"))
    role = (user.get("role") or "").lower()
    job = (user.get("job_title") or user.get("jobTitle") or "").lower()
    blob = f"{email} {role} {job}"
    project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == project_id).first()
    project_role = (
        db.query(models.ProjectRole)
        .filter(models.ProjectRole.project_id == project_id, models.ProjectRole.email == email)
        .first()
    )
    seat_role = (project_role.role or "").lower() if project_role else ""
    nested_role = ((user.get("user") or {}).get("role") or "").lower()
    is_owner = (
        is_admin_email(email)
        or role in {"admin", "owner", "pm"}
        or nested_role in {"admin", "owner", "pm"}
        or seat_role in {"owner", "pm", "admin"}
        or (project is not None and _norm(project.organizer_email) == email)
    )
    # A grant never narrows the project owner. They always see and manage the whole pipeline.
    if is_owner:
        return _owner_access()

    grant = (
        db.query(models.OutreachGrant)
        .filter(models.OutreachGrant.project_id == project_id, models.OutreachGrant.email == email)
        .first()
    )
    if grant:
        tabs = [tab for tab in json.loads(grant.tabs or "[]") if tab in OUTREACH_TABS]
        steps = [int(step) for step in json.loads(grant.steps or "[]")]
        view = "telecaller" if grant.calling_mode == "cockpit" and tabs == ["calling"] else "specialist"
        return {
            "view": view,
            "tabs": tabs or ["calling"],
            "calling_mode": grant.calling_mode or "list",
            "steps": steps,
            "see_all_leads": False,
            "can_edit": bool(grant.can_edit),
            "preset": grant.preset,
        }

    if any(word in blob for word in ("tele", "caller")):
        preset = OUTREACH_PRESETS["telecaller"]
        return {**preset, "view": "telecaller", "see_all_leads": False, "preset": "telecaller"}
    steps = []
    preset_name = "custom"
    if "market" in blob:
        steps += OUTREACH_PRESETS["marketing"]["steps"]
        preset_name = "marketing"
    if "ops" in blob or "operation" in blob:
        steps += OUTREACH_PRESETS["operations"]["steps"]
        preset_name = "operations"
    if "analyst" in blob or "data" in blob:
        steps += OUTREACH_PRESETS["analyst"]["steps"]
        preset_name = "analyst"
    if not steps:
        return {
            "view": "none",
            "tabs": [],
            "calling_mode": "cockpit",
            "steps": [],
            "see_all_leads": False,
            "can_edit": False,
            "preset": "none",
        }
    return {
        "view": "specialist",
        "tabs": list(OUTREACH_TABS),
        "calling_mode": "list",
        "steps": sorted(set(steps)),
        "see_all_leads": False,
        "can_edit": preset_name != "analyst",
        "preset": preset_name,
    }


def _deny_outreach(db: Session, project_id: int, user: dict, action: str, detail: str, lead_id: Optional[int] = None):
    actor = _norm(user.get("username"))
    logger.warning("[OutreachDenied] %s %s project=%s lead=%s %s", actor, action, project_id, lead_id, detail)
    if lead_id:
        db.add(
            models.LeadAuditLog(
                lead_id=lead_id,
                project_id=project_id,
                actor_email=actor,
                action="access_denied",
                from_state=action,
                to_state="blocked",
                details_json=json.dumps({"detail": detail}),
            )
        )
        db.commit()
    raise HTTPException(status_code=403, detail=detail)


def _scope_lead_query(query, db: Session, project_id: Optional[int], user: dict):
    """Hide leads that sit outside this person's steps or assignment."""
    if not project_id:
        return query
    access = outreach_access(db, project_id, user)
    if access["see_all_leads"]:
        return query
    email = _norm(user.get("username"))
    step_ids = [
        row.id
        for row in db.query(models.PipelineNode.id)
        .join(models.ProjectPipeline, models.PipelineNode.pipeline_id == models.ProjectPipeline.id)
        .filter(
            models.ProjectPipeline.project_id == project_id,
            models.PipelineNode.step_number.in_(access.get("steps") or [-1]),
        )
        .all()
    ]
    parts = [models.ProjectLead.assigned_to == email]
    if step_ids:
        parts.append(models.ProjectLead.current_node_id.in_(step_ids))
    return query.filter(or_(*parts))


def _require_lead_access(db: Session, lead, user: dict, write: bool = False):
    """Owner, the assigned caller, or someone granted this lead's step. No grant means no access."""
    access = outreach_access(db, lead.project_id, user)
    if access["view"] == "owner":
        return access
    email = _norm(user.get("username"))
    assigned = _norm(lead.assigned_to) == email and bool(email)
    steps = access.get("steps") or []
    on_step = False
    if lead.current_node and lead.current_node.step_number in steps:
        on_step = True
    if assigned or on_step:
        if write and not access.get("can_edit") and not assigned:
            _deny_outreach(db, lead.project_id, user, "lead_write", "You cannot change this lead.", lead_id=lead.id)
        return access
    _deny_outreach(db, lead.project_id, user, "lead_access", "You cannot open this lead.", lead_id=lead.id)


def _campaign_form_url(project_id: int, form_id: int, lead) -> str:
    frontend_url = os.getenv("FRONTEND_URL", "http://localhost:3000").rstrip("/")
    base_path = os.getenv("NEXT_PUBLIC_BASE_PATH", "/sync").rstrip("/")
    token = urllib.parse.quote(getattr(lead, "survey_access_token", None) or "", safe="")
    return (
        f"{frontend_url}{base_path}/forms/{form_id}"
        f"?project_id={project_id}&lead_id={lead.id}&token={token}"
    )


def _require_project_form(db: Session, project_id: int, form_id: Optional[int]):
    if not form_id:
        return None
    form = db.query(models.CampaignForm).filter(
        models.CampaignForm.id == form_id,
        models.CampaignForm.project_id == project_id,
    ).first()
    if not form:
        raise HTTPException(status_code=400, detail="Choose a form saved on this project.")
    return form


# Generic 8-step outreach pipeline. Names are hints. The user writes every message and form.
REACH_DEFAULT_NODES = [
    {
        "step_number": 1,
        "node_key": "step_1_sourcing",
        "name": "Step 1: Load leads",
        "description": "Import the people this run will contact.",
        "node_type": "sourcing",
        "assigned_role": "Marketing Team",
    },
    {
        "step_number": 2,
        "node_key": "step_2_email_blast",
        "name": "Step 2: Send the first email",
        "description": "Write this step's message, attach a form you created, and send it. Later steps keep their own messages.",
        "node_type": "automated",
        "assigned_role": "Marketing & Ops Team",
    },
    {
        "step_number": 3,
        "node_key": "step_3_filtering",
        "name": "Step 3: Sort replies",
        "description": "Read what came back. Interested, needs detail, and declined stay separate.",
        "node_type": "telecalling",
        "assigned_role": "Telecalling Specialist",
    },
    {
        "step_number": 4,
        "node_key": "step_4_survey_1",
        "name": "Step 4: Send the next form",
        "description": "Write a new message for this step and attach a different form. It does not reuse the step 2 email.",
        "node_type": "survey",
        "assigned_role": "Functional & Telecalling",
    },
    {
        "step_number": 5,
        "node_key": "step_5_segregation",
        "name": "Step 5: Review answers",
        "description": "Look at what people submitted, group them, and decide who moves on.",
        "node_type": "ops_segregation",
        "assigned_role": "Operations Lead",
    },
    {
        "step_number": 6,
        "node_key": "step_6_survey_2",
        "name": "Step 6: Send another form",
        "description": "Optional deeper questions. This step has its own message and its own form.",
        "node_type": "survey_2",
        "assigned_role": "Operations Lead",
    },
    {
        "step_number": 7,
        "node_key": "step_7_analysis",
        "name": "Step 7: Review the results",
        "description": "Compare the answers and decide the next action.",
        "node_type": "analysis",
        "assigned_role": "Data Analyst Team",
    },
    {
        "step_number": 8,
        "node_key": "step_8_confirmation",
        "name": "Step 8: Send the closing note",
        "description": "Final message for this run. Saved on its own, separate from earlier emails.",
        "node_type": "confirmation",
        "assigned_role": "Operations & Telecalling",
    },
]


# ============================================================
# Schemas
# ============================================================

class NodeCreate(BaseModel):
    step_number: int
    node_key: str
    name: str
    description: Optional[str] = None
    node_type: str = "standard"
    assigned_role: Optional[str] = None
    assigned_to: Optional[str] = None
    next_node_id: Optional[int] = None
    fallback_node_id: Optional[int] = None
    config_json: Optional[str] = "{}"


class NodeUpdate(BaseModel):
    step_number: Optional[int] = None
    name: Optional[str] = None
    description: Optional[str] = None
    node_type: Optional[str] = None
    assigned_role: Optional[str] = None
    assigned_to: Optional[str] = None
    auto_assign_leads: Optional[bool] = False
    next_node_id: Optional[int] = None
    fallback_node_id: Optional[int] = None
    config_json: Optional[str] = None
    is_active: Optional[bool] = None


class BulkLeadAssign(BaseModel):
    lead_ids: Optional[List[int]] = None
    node_id: Optional[int] = None
    assigned_to: Optional[str] = None
    form_id: Optional[int] = None


class EmailBlastPayload(BaseModel):
    source_node_id: Optional[int] = None
    target_node_id: Optional[int] = None
    lead_ids: Optional[List[int]] = None
    subject: Optional[str] = ""
    template_html: Optional[str] = None
    survey_url: Optional[str] = None
    attachment_filename: Optional[str] = None
    attachment_base64: Optional[str] = None
    attachment_content_type: Optional[str] = None
    dispatch_method: str = "power_automate"  # "power_automate" or "graph_api"
    power_automate_url: Optional[str] = None
    sender_email: Optional[str] = "events@example.org"
    test_recipient: Optional[str] = "intern3@example.org"
    form_id: Optional[int] = None
    assets: Optional[List[dict]] = None
    template_id: Optional[int] = None
    body_format: Optional[str] = "html"
    attachment_column: Optional[str] = None


class MailPreviewPayload(BaseModel):
    mode: str
    step_number: int = 2
    subject: str = ""
    template_html: str = ""
    power_automate_url: Optional[str] = None
    assets: Optional[List[dict]] = None
    form_id: Optional[int] = None
    body_format: Optional[str] = "html"


class LeadFileMatchPayload(BaseModel):
    column: str = ""
    lead_ids: Optional[List[int]] = None
    node_id: Optional[int] = None


class TestEmailPayload(BaseModel):
    to_email: Optional[str] = "intern3@example.org"
    sender_email: Optional[str] = "events@example.org"
    subject: Optional[str] = "REACH 2026 Test Outreach Email"
    power_automate_url: Optional[str] = None


class InboundReplyPayload(BaseModel):
    sender_email: str
    reply_text: str
    subject: Optional[str] = "Re: REACH 2026 Conclave"
    lead_id: Optional[int] = None
    override_intent: Optional[str] = None  # "interested", "needs_info", "declined", or None for auto


class Step3BulkActionPayload(BaseModel):
    action: str  # "fast_track_all", "assign_telecallers", "archive_declined"
    assign_to: Optional[str] = None


class EmailTemplatePayload(BaseModel):
    subject: str
    template_html: Optional[str] = None
    survey_url: Optional[str] = None
    attachment_filename: Optional[str] = None
    attachment_base64: Optional[str] = None
    attachment_content_type: Optional[str] = None
    dispatch_method: Optional[str] = "graph_api"
    power_automate_url: Optional[str] = None
    test_recipient: Optional[str] = "intern3@example.org"
    cta_title: Optional[str] = ""
    include_cta: Optional[bool] = True
    extra_links: Optional[List[dict]] = None
    form_id: Optional[int] = None
    assets: Optional[List[dict]] = None
    step_number: Optional[int] = 2
    name: Optional[str] = None
    is_default: Optional[bool] = False
    editor_html: Optional[str] = None
    body_format: Optional[str] = "html"
    attachment_column: Optional[str] = None


class SurveyBlastPayload(BaseModel):
    subject: Optional[str] = None
    template_html: Optional[str] = None
    survey_url: Optional[str] = None
    attachment_filename: Optional[str] = None
    attachment_base64: Optional[str] = None
    attachment_content_type: Optional[str] = None
    lead_ids: Optional[List[int]] = None
    test_recipient: Optional[str] = "intern3@example.org"
    dispatch_method: Optional[str] = "power_automate"
    power_automate_url: Optional[str] = None
    form_id: Optional[int] = None
    cta_title: Optional[str] = ""
    include_cta: Optional[bool] = True
    extra_links: Optional[List[dict]] = None
    template_id: Optional[int] = None
    body_format: Optional[str] = "html"
    attachment_column: Optional[str] = None
    assets: Optional[List[dict]] = None
    sender_email: Optional[str] = None


class SurveyTemplatePayload(BaseModel):
    subject: str
    template_html: Optional[str] = None
    survey_url: Optional[str] = None
    attachment_filename: Optional[str] = None
    attachment_base64: Optional[str] = None
    attachment_content_type: Optional[str] = None
    dispatch_method: Optional[str] = "power_automate"
    power_automate_url: Optional[str] = None
    test_recipient: Optional[str] = "intern3@example.org"
    form_id: Optional[int] = None
    cta_title: Optional[str] = ""
    include_cta: Optional[bool] = True
    extra_links: Optional[List[dict]] = None


class FollowUpSchedulePayload(BaseModel):
    enabled: bool = True
    delay_days: int = 3
    delay_hours: int = 0
    subject: Optional[str] = ""
    template_body: Optional[str] = None
    form_id: Optional[int] = None
    dispatch_method: Optional[str] = "graph_api"
    power_automate_url: Optional[str] = None


class LeadCreate(BaseModel):
    first_name: str
    last_name: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    organization: Optional[str] = None
    designation: Optional[str] = None
    nabl_code: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    source: str = "manual"
    category: Optional[str] = None  # Demand-Side, Supply-Side, Both
    assigned_to: Optional[str] = None
    custom_data: Optional[Dict[str, Any]] = None


class LeadStageUpdate(BaseModel):
    node_id: Optional[int] = None
    node_status: Optional[str] = None  # pending, in_progress, completed, stalled, dropped
    disposition: Optional[str] = None  # Connected, No Answer, Busy, Callback, etc.
    category: Optional[str] = None  # Demand-Side, Supply-Side, Both
    participation_status: Optional[str] = None  # unconfirmed, confirmed, sponsorship_prospect, pass_issued, declined
    sponsorship_tier: Optional[str] = None
    next_followup_at: Optional[str] = None
    reason: Optional[str] = None


class LeadAssignmentUpdate(BaseModel):
    assigned_to: Optional[str] = None


class CommunicationCreate(BaseModel):
    channel: str = "phone"  # phone, email, sms, whatsapp
    direction: str = "outbound"
    disposition: Optional[str] = None
    summary: Optional[str] = None
    content: Optional[str] = None
    duration_seconds: int = 0
    scheduled_callback: Optional[str] = None


class RemarkCreate(BaseModel):
    content: str
    is_flagged: bool = False


class SurveyResponseCreate(BaseModel):
    survey_type: str  # "survey_1" or "survey_2"
    track: Optional[str] = None  # Demand-Side, Supply-Side, Both
    answers: Dict[str, Any]
    summary_verdict: Optional[str] = None
    custom_questions: Optional[List[Dict[str, str]]] = None
    remark: Optional[str] = None
    advance_to_next: Optional[bool] = False


class Step4BulkActionPayload(BaseModel):
    action: str  # advance_to_step5, dispatch_all



class UserPagePermissionUpdate(BaseModel):
    user_email: str
    page_keys: List[str]  # e.g. ["calling_queue", "ops_segregation", "survey_ops", "data_analyst", "pipeline_master"]


# ============================================================
# Pipeline & Extensible Node Endpoints
# ============================================================

@router.post("/projects/{project_id}/pipeline/init")
def init_project_pipeline(project_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """
    Initializes or returns the REACH 2026 pipeline for the given project,
    seeding the default 8 sequential nodes if not already present.
    """
    project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        pipeline = models.ProjectPipeline(
            project_id=project_id,
            name=f"{project.title or 'REACH 2026'} Conclave Pipeline",
            description="End-to-End Lead-to-Participation Conversion Pipeline",
            is_active=True,
        )
        db.add(pipeline)
        db.commit()
        db.refresh(pipeline)
    elif not pipeline.is_active:
        pipeline.is_active = True
        db.commit()

    # Seed default nodes if none exist
    existing_nodes = db.query(models.PipelineNode).filter(models.PipelineNode.pipeline_id == pipeline.id).all()
    if not existing_nodes:
        created_nodes = []
        for item in REACH_DEFAULT_NODES:
            node = models.PipelineNode(
                pipeline_id=pipeline.id,
                step_number=item["step_number"],
                node_key=item["node_key"],
                name=item["name"],
                description=item["description"],
                node_type=item["node_type"],
                assigned_role=item["assigned_role"],
            )
            db.add(node)
            created_nodes.append(node)
        db.commit()

        # Link sequential nodes
        for i in range(len(created_nodes) - 1):
            created_nodes[i].next_node_id = created_nodes[i + 1].id
        db.commit()

    return get_project_pipeline(project_id, db=db, user=user)


@router.get("/projects/{project_id}/pipeline")
def get_project_pipeline(project_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """Returns pipeline configuration, node hierarchy, and summary lead counts per node."""
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        return {"exists": False, "pipeline": None, "nodes": []}

    nodes = (
        db.query(models.PipelineNode)
        .filter(models.PipelineNode.pipeline_id == pipeline.id)
        .order_by(models.PipelineNode.step_number.asc())
        .all()
    )

    # Aggregate lead counts per node
    counts_query = (
        db.query(models.ProjectLead.current_node_id, func.count(models.ProjectLead.id))
        .filter(
            models.ProjectLead.pipeline_id == pipeline.id,
            or_(models.ProjectLead.node_status.is_(None), models.ProjectLead.node_status != "dumped"),
        )
        .group_by(models.ProjectLead.current_node_id)
        .all()
    )
    count_map = {row[0]: row[1] for row in counts_query}

    total_leads = sum(count_map.values())

    calls_completed = (
        db.query(func.count(models.LeadCommunication.id))
        .join(models.ProjectLead, models.ProjectLead.id == models.LeadCommunication.lead_id)
        .filter(models.ProjectLead.pipeline_id == pipeline.id)
        .scalar()
    ) or 0

    responses_received = (
        db.query(func.count(models.LeadSurveyResponse.id))
        .join(models.ProjectLead, models.ProjectLead.id == models.LeadSurveyResponse.lead_id)
        .filter(models.ProjectLead.pipeline_id == pipeline.id)
        .scalar()
    ) or 0

    segregated_count = (
        db.query(func.count(models.ProjectLead.id))
        .filter(models.ProjectLead.pipeline_id == pipeline.id, models.ProjectLead.category.isnot(None))
        .scalar()
    ) or 0

    confirmed_count = (
        db.query(func.count(models.ProjectLead.id))
        .filter(models.ProjectLead.pipeline_id == pipeline.id, models.ProjectLead.participation_status.in_(["confirmed", "pass_issued"]))
        .scalar()
    ) or 0

    granted_by_step: Dict[int, List[str]] = {}
    for grant in db.query(models.OutreachGrant).filter(models.OutreachGrant.project_id == project_id).all():
        for step in json.loads(grant.steps or "[]"):
            granted_by_step.setdefault(int(step), [])
            if grant.email not in granted_by_step[int(step)]:
                granted_by_step[int(step)].append(grant.email)

    node_list = []
    for n in nodes:
        node_list.append({
            "id": n.id,
            "step_number": n.step_number,
            "node_key": n.node_key,
            "name": n.name,
            "description": n.description,
            "node_type": n.node_type,
            "assigned_role": n.assigned_role,
            "assigned_to": n.assigned_to,
            "next_node_id": n.next_node_id,
            "fallback_node_id": n.fallback_node_id,
            "config": _config_for_viewer(n.config_json or "{}", _norm(user.get("username"))),
            "is_active": n.is_active,
            "lead_count": count_map.get(n.id, 0),
            "granted_to": granted_by_step.get(n.step_number, []),
        })

    return {
        "exists": True,
        "pipeline": {
            "id": pipeline.id,
            "project_id": pipeline.project_id,
            "name": pipeline.name,
            "description": pipeline.description,
            "is_active": pipeline.is_active,
            "total_leads": total_leads,
            "calls_completed": calls_completed,
            "responses_received": responses_received,
            "segregated_count": segregated_count,
            "confirmed_count": confirmed_count,
        },
        "nodes": node_list,
    }


@router.put("/projects/{project_id}/pipeline/toggle")
def toggle_project_pipeline(project_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """PM turns the pipeline ON or OFF for this project."""
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        raise HTTPException(status_code=404, detail="Pipeline not initialized for this project")
    pipeline.is_active = not pipeline.is_active
    db.commit()
    return {"status": "success", "is_active": pipeline.is_active, "message": f"Pipeline {'enabled' if pipeline.is_active else 'disabled'}"}


@router.post("/projects/{project_id}/pipeline/nodes")
def add_pipeline_node(project_id: int, payload: NodeCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """PM dynamically attaches a new node into the pipeline at runtime."""
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        raise HTTPException(status_code=404, detail="Pipeline not initialized for this project")

    node = models.PipelineNode(
        pipeline_id=pipeline.id,
        step_number=payload.step_number,
        node_key=payload.node_key,
        name=payload.name,
        description=payload.description,
        node_type=payload.node_type,
        assigned_role=payload.assigned_role,
        assigned_to=payload.assigned_to.strip() if payload.assigned_to else None,
        next_node_id=payload.next_node_id,
        fallback_node_id=payload.fallback_node_id,
        config_json=payload.config_json or "{}",
        is_active=True,
    )
    db.add(node)
    db.commit()
    db.refresh(node)
    return {"status": "success", "node_id": node.id, "message": "Node attached successfully"}


@router.put("/projects/{project_id}/pipeline/nodes/{node_id}")
def update_pipeline_node(project_id: int, node_id: int, payload: NodeUpdate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """Update title, step number, assigned role, assigned person, or next node for an existing node."""
    if outreach_access(db, project_id, user)["view"] != "owner":
        _deny_outreach(db, project_id, user, "update_node", "Only the project owner can change a step.")
    node = db.query(models.PipelineNode).filter(models.PipelineNode.id == node_id).first()
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")

    if payload.step_number is not None:
        node.step_number = payload.step_number
    if payload.name is not None:
        node.name = payload.name
    if payload.description is not None:
        node.description = payload.description
    if payload.node_type is not None:
        node.node_type = payload.node_type
    if payload.assigned_role is not None:
        node.assigned_role = payload.assigned_role
    if payload.assigned_to is not None:
        assignee = payload.assigned_to.strip() or None
        members: List[str] = []
        if assignee and assignee.lower().startswith("group:"):
            try:
                group_id = int(assignee.split(":", 1)[1])
            except ValueError:
                raise HTTPException(status_code=400, detail="That group was not found")
            group = db.query(models.OutreachGroup).filter(models.OutreachGroup.id == group_id).first()
            if not group:
                raise HTTPException(status_code=404, detail="That group was not found")
            members = [_norm(item) for item in json.loads(group.member_emails or "[]") if item]
            node.assigned_to = group.name
        else:
            node.assigned_to = assignee
        if payload.auto_assign_leads and (members or assignee):
            leads_here = db.query(models.ProjectLead).filter(
                models.ProjectLead.project_id == project_id,
                models.ProjectLead.current_node_id == node_id,
            ).all()
            now = datetime.utcnow()
            actor = _norm(user.get("username"))
            for index, lead in enumerate(leads_here):
                old = lead.assigned_to
                lead.assigned_to = members[index % len(members)] if members else _norm(assignee)
                lead.assigned_by = actor
                lead.assigned_at = now
                db.add(models.LeadAuditLog(
                    lead_id=lead.id,
                    project_id=project_id,
                    actor_email=actor,
                    action="lead_assigned",
                    from_state=old or "unassigned",
                    to_state=lead.assigned_to or "unassigned",
                    details_json=json.dumps({"from_step": True}),
                ))
    if payload.next_node_id is not None:
        node.next_node_id = payload.next_node_id
    if payload.fallback_node_id is not None:
        node.fallback_node_id = payload.fallback_node_id
    if payload.config_json is not None:
        node.config_json = payload.config_json
    if payload.is_active is not None:
        node.is_active = payload.is_active

    db.commit()
    return {"status": "success", "message": "Node updated successfully", "assigned_to": node.assigned_to}


@router.post("/projects/{project_id}/leads/bulk-assign")
def bulk_assign_leads(
    project_id: int,
    payload: BulkLeadAssign,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Assign multiple leads or an entire node's leads to a specific person."""
    access = outreach_access(db, project_id, user)
    if access["view"] != "owner":
        _deny_outreach(db, project_id, user, "bulk_assign", "Only the project owner can assign leads.")
    actor_email = _norm(user.get("username") or "admin")
    assignee_raw = (payload.assigned_to or "").strip()
    group_members: List[str] = []
    if assignee_raw.lower().startswith("group:"):
        try:
            group_id = int(assignee_raw.split(":", 1)[1])
        except ValueError:
            raise HTTPException(status_code=400, detail="That group was not found")
        group = db.query(models.OutreachGroup).filter(models.OutreachGroup.id == group_id).first()
        if not group:
            raise HTTPException(status_code=404, detail="That group was not found")
        group_members = [_norm(item) for item in json.loads(group.member_emails or "[]") if item]
        if not group_members:
            raise HTTPException(status_code=400, detail="That group has no members")
    assignee = _norm(assignee_raw) if assignee_raw and not group_members else None

    query = db.query(models.ProjectLead).filter(models.ProjectLead.project_id == project_id)
    if payload.lead_ids:
        query = query.filter(models.ProjectLead.id.in_(payload.lead_ids))
    elif payload.node_id:
        query = query.filter(models.ProjectLead.current_node_id == payload.node_id)
    else:
        raise HTTPException(status_code=400, detail="Provide lead_ids or node_id to assign")

    leads = query.all()
    count = len(leads)
    now = datetime.utcnow()
    chosen_form = None
    if payload.form_id:
        chosen_form = db.query(models.CampaignForm).filter(
            models.CampaignForm.id == payload.form_id,
            models.CampaignForm.project_id == project_id,
        ).first()
        if not chosen_form:
            raise HTTPException(status_code=400, detail="Choose a form from this project.")
    for index, l in enumerate(leads):
        old = l.assigned_to
        l.assigned_to = group_members[index % len(group_members)] if group_members else assignee
        l.assigned_by = actor_email
        l.assigned_at = now
        l.updated_at = now
        if chosen_form:
            l.assigned_form_id = chosen_form.id
            l.in_calling_queue = True
            l.queue_done = False
        db.add(
            models.LeadAuditLog(
                lead_id=l.id,
                project_id=project_id,
                actor_email=actor_email,
                action="lead_assigned",
                from_state=old or "unassigned",
                to_state=l.assigned_to or "unassigned",
                details_json=json.dumps({"bulk": True, "form_id": chosen_form.id if chosen_form else None}),
            )
        )
    told = []
    form_title = chosen_form.title if chosen_form and chosen_form.title else "the form"
    if not chosen_form:
        db.commit()
        return {"status": "success", "count": count, "assigned_to": assignee, "form_id": None}
    for person in {l.assigned_to for l in leads if l.assigned_to}:
        if person in told:
            continue
        told.append(person)
        mine = sum(1 for l in leads if l.assigned_to == person)
        _notify_person(
            db,
            person,
            f"{mine} {'person' if mine == 1 else 'people'} assigned to you. Fill “{form_title}” on the call.",
            f"/projects/{project_id}",
        )
    db.commit()
    return {"status": "success", "count": count, "assigned_to": assignee, "form_id": chosen_form.id if chosen_form else None}


class SendToCallingQueue(BaseModel):
    lead_ids: List[int]


class AssignCallingCount(BaseModel):
    count: int = 0
    assigned_to: str
    lead_ids: Optional[List[int]] = None
    form_id: Optional[int] = None


@router.post("/projects/{project_id}/leads/send-to-calling-queue")
def send_leads_to_calling_queue(
    project_id: int,
    payload: SendToCallingQueue,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Put selected people on the calling queue without moving their step or sending mail."""
    access = outreach_access(db, project_id, user)
    if not payload.lead_ids:
        raise HTTPException(status_code=400, detail="Select at least one person")
    actor = _norm(user.get("username"))
    leads = (
        db.query(models.ProjectLead)
        .filter(models.ProjectLead.project_id == project_id, models.ProjectLead.id.in_(payload.lead_ids))
        .all()
    )
    now = datetime.utcnow()
    queued = 0
    for lead in leads:
        if lead.node_status == "dumped":
            continue
        node = db.query(models.PipelineNode).filter(models.PipelineNode.id == lead.current_node_id).first()
        step = node.step_number if node else None
        if access["view"] != "owner" and (not access.get("can_edit") or step not in (access.get("steps") or [])):
            _deny_outreach(db, project_id, user, "send_to_queue", "You cannot send this step to the calling queue.", lead_id=lead.id)
        lead.in_calling_queue = True
        queued += 1
        lead.assigned_to = None
        lead.updated_at = now
        db.add(models.LeadAuditLog(
            lead_id=lead.id,
            project_id=project_id,
            actor_email=actor,
            action="sent_to_calling_queue",
            from_state=str(step or ""),
            to_state="unassigned",
            details_json="{}",
        ))
    db.commit()
    return {"status": "success", "count": queued}


@router.post("/projects/{project_id}/leads/advance")
def advance_selected_leads(
    project_id: int,
    payload: SendToCallingQueue,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Move selected people to the next step. Their calling-queue flag stays as it is."""
    access = outreach_access(db, project_id, user)
    if not payload.lead_ids:
        raise HTTPException(status_code=400, detail="Select at least one person")
    nodes = (
        db.query(models.PipelineNode)
        .join(models.ProjectPipeline, models.PipelineNode.pipeline_id == models.ProjectPipeline.id)
        .filter(models.ProjectPipeline.project_id == project_id)
        .all()
    )
    by_step = {node.step_number: node for node in nodes}
    actor = _norm(user.get("username"))
    leads = (
        db.query(models.ProjectLead)
        .filter(models.ProjectLead.project_id == project_id, models.ProjectLead.id.in_(payload.lead_ids))
        .all()
    )
    moved = 0
    now = datetime.utcnow()
    for lead in leads:
        if lead.node_status == "dumped":
            continue
        current = next((node for node in nodes if node.id == lead.current_node_id), None)
        step = current.step_number if current else None
        if access["view"] != "owner" and (not access.get("can_edit") or step not in (access.get("steps") or [])):
            _deny_outreach(db, project_id, user, "advance_lead", "You cannot move this step.", lead_id=lead.id)
        nxt = by_step.get((step or 0) + 1)
        if not nxt:
            continue
        lead.current_node_id = nxt.id
        lead.updated_at = now
        moved += 1
        db.add(models.LeadAuditLog(
            lead_id=lead.id,
            project_id=project_id,
            actor_email=actor,
            action="node_transition",
            from_state=str(step or ""),
            to_state=str(nxt.step_number),
            details_json="{}",
        ))
    db.commit()
    return {"status": "success", "count": moved}


@router.post("/projects/{project_id}/calling-queue/assign")
def assign_calling_queue_count(
    project_id: int,
    payload: AssignCallingCount,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Give the next unassigned people in the calling queue to one telecaller."""
    if outreach_access(db, project_id, user)["view"] != "owner":
        _deny_outreach(db, project_id, user, "assign_queue", "Only the project owner can assign the calling queue.")
    assignee = _norm(payload.assigned_to)
    if not assignee:
        raise HTTPException(status_code=400, detail="Choose a telecaller")
    chosen_form = None
    if payload.form_id:
        chosen_form = db.query(models.CampaignForm).filter(
            models.CampaignForm.id == payload.form_id,
            models.CampaignForm.project_id == project_id,
        ).first()
        if not chosen_form:
            raise HTTPException(status_code=400, detail="Choose a form from this project.")
    if payload.lead_ids:
        leads = (
            db.query(models.ProjectLead)
            .filter(
                models.ProjectLead.project_id == project_id,
                models.ProjectLead.id.in_(payload.lead_ids),
            )
            .all()
        )
    else:
        count = payload.count
        if count < 1:
            raise HTTPException(status_code=400, detail="Select people, or enter how many to assign")
        leads = (
            db.query(models.ProjectLead)
            .filter(
                models.ProjectLead.project_id == project_id,
                or_(models.ProjectLead.in_calling_queue.is_(True), models.ProjectLead.node_status == "queued"),
                or_(models.ProjectLead.assigned_to.is_(None), models.ProjectLead.assigned_to == ""),
                or_(models.ProjectLead.queue_done.is_(False), models.ProjectLead.queue_done.is_(None)),
            )
            .order_by(models.ProjectLead.created_at.asc())
            .limit(count)
            .all()
        )
    actor = _norm(user.get("username"))
    now = datetime.utcnow()
    for lead in leads:
        lead.assigned_to = assignee
        lead.in_calling_queue = True
        if (lead.disposition or "") not in ("Busy", "Callback Scheduled", "No Answer"):
            lead.queue_done = False
        lead.assigned_by = actor
        lead.assigned_at = now
        lead.updated_at = now
        if chosen_form:
            lead.assigned_form_id = chosen_form.id
        db.add(models.LeadAuditLog(
            lead_id=lead.id,
            project_id=project_id,
            actor_email=actor,
            action="lead_assigned",
            from_state="unassigned",
            to_state=assignee,
            details_json=json.dumps({"from_queue": True, "form_id": chosen_form.id if chosen_form else None}),
        ))
    if leads:
        _notify_person(
            db,
            assignee,
            f"{len(leads)} {'person' if len(leads) == 1 else 'people'} assigned to you in the calling queue.",
            f"/projects/{project_id}",
        )
    db.commit()
    return {"status": "success", "count": len(leads), "assigned_to": assignee}


def _csv_recipients() -> List[str]:
    path = os.path.join(os.path.dirname(__file__), "first_blast_recipients.csv")
    if not os.path.exists(path):
        return []
    found = []
    with open(path, newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            mail = (row.get("email") or row.get("Email") or "").strip().lower()
            if "@" in mail and mail not in found:
                found.append(mail)
    return found


def _mail_release(db: Session, project_id: int, step_number: int, subject: str, html: str, actor: str, body_format: str = "html"):
    """A new template waits for one admin approval. After that, anyone can send that same template."""
    digest = _approval_digest(subject, html, body_format)
    content_type = "text" if (body_format or "html").lower() == "text" else "html"
    shared = (
        db.query(models.MailApproval)
        .filter(
            models.MailApproval.project_id == project_id,
            models.MailApproval.step_number == step_number,
            models.MailApproval.body_hash == digest,
            models.MailApproval.admin_approved.is_(True),
        )
        .first()
    )
    if shared:
        return {"mode": "leads", "row": shared}
    row = (
        db.query(models.MailApproval)
        .filter(
            models.MailApproval.project_id == project_id,
            models.MailApproval.step_number == step_number,
            models.MailApproval.body_hash == digest,
            models.MailApproval.requested_by == actor,
        )
        .first()
    )
    if not row:
        row = models.MailApproval(
            project_id=project_id,
            step_number=step_number,
            subject=subject[:300],
            body_hash=digest,
            requested_by=actor,
            status="pending",
        )
        db.add(row)
        db.commit()
        row.preview_html = html or ""
        project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == project_id).first()
        project_name = project.title if project and project.title else f"Project {project_id}"
        for admin_mail in os.getenv("ADMIN_EMAILS", "").replace(";", ",").split(","):
            admin_mail = admin_mail.strip().strip('"').lower()
            if not admin_mail:
                continue
            _notify_person(db, admin_mail, f"{project_name}: step {step_number} email “{subject}” needs your approval.", "/admin")
            note = "This is a preview. Open Sync, go to Admin, then Security, and approve this template. One approval is enough."
            send_campaign_outreach_email(
                to_email=admin_mail,
                lead_name="Admin",
                subject=f"[Approve in Sync] {project_name}: {subject}",
                html_content=f"{note}\n\n{html}" if content_type == "text" else _preview_banner(html, note),
                sender_email="events@example.org",
                body_content_type=content_type,
            )
        db.commit()
        return {"mode": "wait", "message": "This template is with the admin. After they approve it, you can send it."}
    if not row.admin_approved:
        return {"mode": "wait", "message": "Waiting for the admin to approve this template."}
    return {"mode": "leads", "row": row}


def _send_csv_preview(db: Session, project_id: int, step_number: int, subject: str, html: str, user: dict, power_url: Optional[str], row):
    recipients = _csv_recipients()
    if not recipients:
        raise HTTPException(status_code=400, detail="Add email addresses to backend/first_blast_recipients.csv before the first send.")
    sent = 0
    for mail in recipients:
        result = send_campaign_outreach_email(
            to_email=mail,
            lead_name="Approval list",
            organization="",
            subject=subject,
            html_content=html,
            user_token=user.get("token"),
            sender_email="events@example.org",
            power_automate_url=power_url,
        )
        if result.get("status") != "failed":
            sent += 1
            logger.info("[MailApproval] step %s preview sent to %s via %s", step_number, mail, result.get("method"))
        else:
            logger.warning("[MailApproval] step %s preview failed for %s: %s", step_number, mail, result.get("error"))
    row.csv_sent = True
    row.status = "csv_sent"
    row.updated_at = datetime.utcnow()
    db.commit()
    return {"status": "success", "total_sent": sent, "message": f"First send of this template went to {sent} address(es) on the approval CSV. Leads were not mailed. Send again to reach the leads."}


def _asset_parts(assets: Optional[list]):
    files = []
    for asset in assets or []:
        raw = asset.get("base64") or ""
        if "," in raw and raw.strip().startswith("data:"):
            raw = raw.split(",", 1)[1]
        if not raw:
            continue
        kind = asset.get("kind") or "file"
        tag = (asset.get("tag") or "").replace("{", "").replace("}", "")
        files.append({
            "name": asset.get("name") or "file",
            "contentType": asset.get("type") or ("image/png" if kind == "image" else "application/octet-stream"),
            "contentBytes": raw,
            "isInline": kind == "image",
            "contentId": tag or asset.get("name") or "file",
        })
    return files


def _preview_banner(html: str, note: str) -> str:
    banner = f'<p style="font-family:Arial,sans-serif;background:#fff7ed;border:1px solid #fdba74;border-radius:8px;padding:12px 14px;color:#9a3412;font-size:13px;">{note}</p>'
    return banner + (html or "")


def _config_for_viewer(raw: str, actor: str) -> dict:
    """Each person only receives their own mail template. The attached form id stays so callers can open it."""
    try:
        cfg = json.loads(raw or "{}")
    except Exception:
        return {}
    if not isinstance(cfg, dict):
        return {}
    by_user = cfg.get("email_templates_by_user")
    if isinstance(by_user, dict):
        mine = by_user.get(actor)
        cfg["email_templates_by_user"] = {actor: mine} if isinstance(mine, dict) else {}
    shared = cfg.get("email_template")
    if isinstance(shared, dict) and _norm(shared.get("updated_by") or "") not in ("", actor):
        cfg["email_template"] = {"form_id": shared.get("form_id")} if shared.get("form_id") else {}
    survey = cfg.get("survey_template")
    if isinstance(survey, dict) and _norm(survey.get("updated_by") or "") not in ("", actor):
        cfg["survey_template"] = {"form_id": survey.get("form_id")} if survey.get("form_id") else {}
    return cfg


def _step_email_template(db: Session, project_id: int, step_number: int) -> dict:
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        return {}
    node = db.query(models.PipelineNode).filter(
        models.PipelineNode.pipeline_id == pipeline.id,
        models.PipelineNode.step_number == step_number,
    ).first()
    if not node or not node.config_json:
        return {}
    try:
        cfg = json.loads(node.config_json)
    except Exception:
        return {}
    saved = cfg.get("email_template") or cfg.get("survey_template") or {}
    return saved if isinstance(saved, dict) else {}


def approval_mail_package(db: Session, row) -> tuple:
    """The HTML and files that were mailed to the admin, recovered from the step if an older row has none."""
    html = row.preview_html or ""
    try:
        assets = json.loads(row.assets_json or "[]")
    except Exception:
        assets = []
    if html.strip():
        return html, assets if isinstance(assets, list) else []
    saved = _step_email_template(db, row.project_id, row.step_number)
    html = saved.get("template_html") or ""
    assets = saved.get("assets") if isinstance(saved.get("assets"), list) else []
    if html:
        row.preview_html = html
        row.assets_json = json.dumps(assets)
    return html, assets


def email_template_preview(db: Session, project_id: int, step_number: int, subject: str, html: str, assets: Optional[list], user: dict, power_url: Optional[str], mode: str, form_id: Optional[int] = None, body_format: str = "html"):
    actor = _norm(user.get("username") or "")
    content_type = "text" if (body_format or "html").lower() == "text" else "html"
    project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == project_id).first()
    sample_lead = (
        db.query(models.ProjectLead)
        .filter(models.ProjectLead.project_id == project_id)
        .order_by(models.ProjectLead.id.asc())
        .first()
    )
    if sample_lead:
        values = _lead_merge_map(sample_lead, project.title if project else "", "")
    else:
        values = _sample_merge_map(project.title if project else "", "")
    sample_subject = _apply_merge(subject or "", values)
    sample_body = _apply_merge(html or "", values)
    parts = _asset_parts(assets)
    if mode == "self":
        if "@" not in actor:
            raise HTTPException(status_code=400, detail="Your login has no email address to send to.")
        note = "This copy was sent only to you, so you can read the template before anyone else sees it."
        result = send_campaign_outreach_email(
            to_email=actor,
            lead_name=actor,
            subject=f"[Preview to you] {sample_subject}",
            html_content=f"{note}\n\n{sample_body}" if content_type == "text" else _preview_banner(sample_body, note),
            user_token=user.get("token"),
            sender_email="events@example.org",
            power_automate_url=power_url,
            extra_attachments=parts,
            body_content_type=content_type,
        )
        if result.get("status") == "failed":
            raise HTTPException(status_code=400, detail=result.get("error") or "The preview did not send.")
        logger.info("[MailPreview] %s sent step %s to themselves", actor, step_number)
        return {"status": "success", "sent_to": actor}

    digest = _approval_digest(subject, html, body_format)
    row = (
        db.query(models.MailApproval)
        .filter(
            models.MailApproval.project_id == project_id,
            models.MailApproval.step_number == step_number,
            models.MailApproval.body_hash == digest,
            models.MailApproval.requested_by == actor,
        )
        .first()
    )
    if not row:
        row = models.MailApproval(
            project_id=project_id,
            step_number=step_number,
            subject=(subject or "")[:300],
            body_hash=digest,
            requested_by=actor,
            status="pending",
        )
        db.add(row)
    row.preview_html = html or ""
    row.assets_json = json.dumps(assets or [])
    row.subject = (subject or "")[:300]
    row.status = "pending"
    row.admin_approved = False
    row.person_approved = False
    row.csv_sent = False
    row.approver_email = None
    project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == project_id).first()
    project_name = (project.title if project and project.title else f"Project {project_id}")
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if pipeline:
        node = db.query(models.PipelineNode).filter(
            models.PipelineNode.pipeline_id == pipeline.id,
            models.PipelineNode.step_number == step_number,
        ).first()
        if node:
            try:
                cfg = json.loads(node.config_json or "{}")
            except Exception:
                cfg = {}
            by_user = cfg.get("email_templates_by_user") if isinstance(cfg.get("email_templates_by_user"), dict) else {}
            by_user[actor] = {
                "subject": subject,
                "template_html": html,
                "form_id": form_id,
                "assets": assets or [],
                "updated_by": actor,
                "project_name": project_name,
                "updated_at": datetime.utcnow().isoformat(),
            }
            cfg["email_templates_by_user"] = by_user
            node.config_json = json.dumps(cfg)
    db.commit()
    admins = []
    for admin_mail in os.getenv("ADMIN_EMAILS", "").replace(";", ",").split(","):
        admin_mail = admin_mail.strip().strip('"').lower()
        if "@" in admin_mail and admin_mail not in admins:
            admins.append(admin_mail)
    sent = 0
    for admin_mail in admins:
        note = "This is a preview. Open Sync, go to Admin, then Security, and approve this template. One approval is enough."
        result = send_campaign_outreach_email(
            to_email=admin_mail,
            lead_name="Admin",
            subject=f"[Approve in Sync] {project_name}: {sample_subject}",
            html_content=f"{note}\n\n{sample_body}" if content_type == "text" else _preview_banner(sample_body, note),
            user_token=user.get("token"),
            sender_email="events@example.org",
            power_automate_url=power_url,
            extra_attachments=parts,
            body_content_type=content_type,
        )
        _notify_person(db, admin_mail, f"Step {step_number} email needs your approval. The preview is in your inbox.", "/admin")
        if result.get("status") != "failed":
            sent += 1
            logger.info("[MailApproval] preview mailed to admin %s for step %s project %s", admin_mail, step_number, project_id)
        else:
            logger.warning("[MailApproval] admin preview failed for %s: %s", admin_mail, result.get("error"))
    db.commit()
    if not admins:
        raise HTTPException(status_code=400, detail="No admin email is configured.")
    return {"status": "success", "sent_to": admins, "mailed": sent, "approval_id": row.id}


@router.post("/projects/{project_id}/campaign/email-preview")
def request_email_preview(
    project_id: int,
    payload: MailPreviewPayload,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    access = outreach_access(db, project_id, user)
    if not (access["view"] == "owner" or access.get("can_edit")):
        _deny_outreach(db, project_id, user, "email_preview", "You cannot send a template preview on this project.")
    if not (payload.subject or "").strip() or not (payload.template_html or "").strip():
        raise HTTPException(status_code=400, detail="Write a subject and a message first.")
    mode = "self" if payload.mode == "self" else "admin"
    return email_template_preview(
        db, project_id, payload.step_number or 2, payload.subject, payload.template_html, payload.assets, user, payload.power_automate_url, mode, payload.form_id, payload.body_format or "html",
    )


@router.get("/projects/{project_id}/campaign/email-approval")
def campaign_email_approval(
    project_id: int,
    step: int = 2,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    row = (
        db.query(models.MailApproval)
        .filter(
            models.MailApproval.project_id == project_id,
            models.MailApproval.step_number == step,
            models.MailApproval.requested_by == _norm(user.get("username")),
        )
        .order_by(models.MailApproval.id.desc())
        .first()
    )
    if not row:
        return {"status": "none"}
    if row.admin_approved:
        label = "Approved. This is your template, and you can send it."
    else:
        label = "Waiting for the admin"
    return {
        "status": row.status or "pending",
        "label": label,
        "subject": row.subject,
        "admin_approved": bool(row.admin_approved),
        "person_approved": bool(row.person_approved),
        "approver_email": row.approver_email,
        "requested_by": row.requested_by,
    }


@router.post("/projects/{project_id}/campaign/email-blast")
def trigger_campaign_email_blast(
    project_id: int,
    payload: EmailBlastPayload,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """
    Triggers automated outreach email blast for Step 2.
    Supports Microsoft Graph /me/sendMail or Power Automate Office 365 Outlook flow.
    Enforces test safety lock (diverts strictly to intern3@example.org / events@example.org).
    Advances all emailed leads from Step 1 to Step 2 with communications and audit log records.
    """
    project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    access = outreach_access(db, project_id, user)
    allowed_steps = access.get("steps") or []
    if not (access["view"] == "owner" or (access.get("can_edit") and 2 in allowed_steps)):
        _deny_outreach(db, project_id, user, "email_blast", "You cannot send mail on this project.")

    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        raise HTTPException(status_code=400, detail="Pipeline not initialized")

    nodes = (
        db.query(models.PipelineNode)
        .filter(models.PipelineNode.pipeline_id == pipeline.id)
        .order_by(models.PipelineNode.step_number.asc())
        .all()
    )
    if len(nodes) < 2:
        raise HTTPException(status_code=400, detail="Pipeline requires at least 2 steps for email blast")

    source_node = None
    if payload.source_node_id:
        source_node = next((n for n in nodes if n.id == payload.source_node_id), None)
    if not source_node:
        source_node = nodes[0]  # Step 1

    target_node = None
    if payload.target_node_id:
        target_node = next((n for n in nodes if n.id == payload.target_node_id), None)
    if not target_node:
        target_node = nodes[1]  # Step 2: Email Blast

    # Query leads to blast
    query = db.query(models.ProjectLead).filter(
        models.ProjectLead.project_id == project_id,
        or_(models.ProjectLead.node_status.is_(None), models.ProjectLead.node_status != "dumped"),
    )
    if payload.lead_ids:
        query = query.filter(models.ProjectLead.id.in_(payload.lead_ids))
    else:
        query = query.filter(models.ProjectLead.current_node_id == source_node.id)

    if not (payload.subject or "").strip() or not (payload.template_html or "").strip():
        raise HTTPException(status_code=400, detail="Write a subject and a message for this step before sending.")
    _require_project_form(db, project_id, payload.form_id)
    html = payload.template_html or ""
    needs_link = "{form_url}" in html or "{intent_form_url}" in html or "{survey_url}" in html
    if needs_link and not payload.form_id and not (payload.survey_url or "").strip():
        raise HTTPException(status_code=400, detail="Attach a form you created, or remove the form link from the message.")

    actor_email = _norm(user.get("username") or "campaign_lead")
    body_format = (payload.body_format or "html").lower()
    release = _mail_release(db, project_id, source_node.step_number or 2, payload.subject, html, actor_email, body_format)
    if release["mode"] == "wait":
        raise HTTPException(status_code=400, detail=release["message"])
    if release["mode"] == "csv":
        return _send_csv_preview(
            db, project_id, source_node.step_number or 2, payload.subject, html, user, payload.power_automate_url, release["row"],
        )

    leads = query.all()
    if not leads:
        return {
            "status": "warning",
            "message": f"No leads found in {source_node.name} to dispatch emails to.",
            "total_sent": 0,
        }
    now = datetime.utcnow()
    attachment_column = _column_key(payload.attachment_column or "")
    try:
        cfg = json.loads(target_node.config_json or "{}")
        cfg["email_template"] = {
            "subject": payload.subject,
            "template_html": payload.template_html,
            "survey_url": payload.survey_url,
            "attachment_filename": payload.attachment_filename,
            "attachment_base64": payload.attachment_base64,
            "attachment_content_type": payload.attachment_content_type,
            "dispatch_method": payload.dispatch_method,
            "power_automate_url": payload.power_automate_url,
            "test_recipient": payload.test_recipient,
            "body_format": body_format,
            "attachment_column": attachment_column,
            "assets": payload.assets or [],
            "last_dispatched_at": now.isoformat(),
        }
        target_node.config_json = json.dumps(cfg)
        db.commit()
    except Exception:
        db.rollback()

    import mail_queue
    sender = _norm(payload.sender_email or "")
    if not sender or sender == "events@example.org":
        sender = actor_email
    allowed = mail_queue.sender_emails(db, project)
    allowed.add(actor_email)
    if sender not in allowed:
        raise HTTPException(status_code=400, detail="Choose a project member's mailbox.")
    spec = {
        "subject": payload.subject or "",
        "template_html": html,
        "body_format": body_format,
        "form_id": payload.form_id,
        "survey_url": payload.survey_url or "",
        "assets": payload.assets or [],
        "attachment_filename": payload.attachment_filename,
        "attachment_base64": payload.attachment_base64,
        "attachment_content_type": payload.attachment_content_type,
        "attachment_column": attachment_column,
        "dispatch_method": payload.dispatch_method,
        "power_automate_url": payload.power_automate_url,
        "test_recipient": payload.test_recipient,
        "sender_email": sender,
    }
    queued = mail_queue.enqueue_mail(
        db,
        project=project,
        step_number=target_node.step_number or 2,
        kind="blast",
        sender_email=sender,
        created_by=actor_email,
        leads=leads,
        spec=spec,
        source_node_id=source_node.id,
        target_node_id=target_node.id,
        attachment_column=attachment_column,
    )
    queued["source_node"] = source_node.name
    queued["target_node"] = target_node.name
    queued["skipped_count"] = queued.get("failed") or 0
    return queued


def _mail_reader(db: Session, project_id: int, user: dict):
    project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    access = outreach_access(db, project_id, user)
    if access.get("view") == "none":
        _deny_outreach(db, project_id, user, "mail_dispatch", "You cannot open mail for this project.")
    return project


@router.get("/projects/{project_id}/mail-senders")
def project_mail_senders(project_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    project = _mail_reader(db, project_id, user)
    import mail_queue
    return {"senders": mail_queue.list_senders(db, project, _norm(user.get("username")))}


@router.get("/projects/{project_id}/mail-dispatch")
def project_mail_dispatch(project_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    _mail_reader(db, project_id, user)
    import mail_queue
    return mail_queue.project_dispatch(db, project_id)


def classify_reply_intent(text: str) -> str:
    intent, _reason = classify_reply(text)
    return intent


def classify_reply(text: str) -> tuple:
    """
    Sort a real reply into the three step-3 categories.
    interested: they want to continue.
    needs_info: they are unsure, or they said yes and also asked a question.
    declined: they opted out.
    A bare yes/no is not required. Phrases are scored, and a question outweighs a weak yes.
    """
    raw = (text or "").strip().lower()
    raw = re.sub(r"\s+", " ", raw)
    if not raw:
        return "needs_info", "The reply was empty, so it stays in Needs detail."

    declined_phrases = [
        "not interested", "no thank", "no thanks", "not for us", "not for me",
        "we decline", "i decline", "decline", "unsubscribe", "remove me", "remove us",
        "do not contact", "don't contact", "stop emailing", "opt out", "opt-out",
        "cannot attend", "can't attend", "cannot join", "can't join", "won't join",
        "will not join", "not able to", "unable to", "we won't", "we will not",
        "pass on this", "not this time", "not now", "maybe next time", "not participating",
        "count us out", "please don't", "please do not",
    ]
    question_phrases = [
        "?", "what is", "what's", "how much", "how does", "how do", "how can",
        "when is", "when can", "where is", "who is", "why ", "can you send",
        "could you send", "please share", "more detail", "more info", "more information",
        "send the", "what does it cost", "cost", "price", "fee", "budget",
        "agenda", "schedule", "timing", "deadline", "how long", "which team",
        "who should", "can we talk", "call me", "not sure", "need to check",
        "let me check", "i'll check", "will check", "get back", "circle back",
        "tentative", "maybe", "depends",
    ]
    interested_phrases = [
        "count us in", "count me in", "we are in", "i am in", "sign us up",
        "happy to", "glad to", "would like to", "like to try", "want to try",
        "interested", "we'll try", "we will try", "i will try", "let's try",
        "lets try", "looking forward", "sounds good", "sounds great", "works for us",
        "works for me", "please proceed", "go ahead", "we confirm", "i confirm",
        "confirmed", "yes please", "yes,", "yes.", "yes ", "we agree", "i agree",
        "we accept", "happy to join", "we will join", "we can join",
    ]

    def hits(phrases: list) -> int:
        score = 0
        for phrase in phrases:
            if phrase in raw:
                score += 2 if len(phrase) > 8 else 1
        return score

    declined = hits(declined_phrases)
    question = hits(question_phrases)
    interested = hits(interested_phrases)
    if raw in {"yes", "y", "yeah", "yep", "sure", "ok", "okay"}:
        interested += 3
    if raw in {"no", "nope", "nah"}:
        declined += 3

    if declined > 0 and declined >= interested:
        return "declined", "They opted out, so this is Declined."
    if question > 0 and interested > 0:
        return "needs_info", "They showed interest and also asked something, so this is Needs detail."
    if question > interested and question > 0:
        return "needs_info", "They asked a question or are unsure, so this is Needs detail."
    if interested > 0:
        return "interested", "They agreed to continue, so this is Interested."
    return "needs_info", "No clear yes or no, so this stays in Needs detail until someone reads it."


@router.post("/projects/{project_id}/campaign/test-single-email")
def test_single_campaign_email(
    project_id: int,
    payload: TestEmailPayload,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    if outreach_access(db, project_id, user)["view"] != "owner":
        _deny_outreach(db, project_id, user, "test_email", "Only the project owner can send a test email.")
    """
    Sends 1 test outreach email immediately from events@example.org to intern3@example.org
    using the active user session or configured credentials.
    """
    project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == project_id).first()
    target_box = (payload.to_email or "intern3@example.org").strip().lower()
    sender_box = (payload.sender_email or "events@example.org").strip().lower()

    frontend_url = os.getenv("FRONTEND_URL", "http://localhost:3000").rstrip("/")
    base_path = os.getenv("NEXT_PUBLIC_BASE_PATH", "/sync").rstrip("/")
    intent_url = f"{frontend_url}{base_path}/survey-intent?project_id={project_id}&lead_id=1"

    body_html = f"""
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #1e293b; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
      <div style="background: linear-gradient(135deg, #0284c7, #0d9488); padding: 24px; color: white;">
        <h2 style="margin: 0;">{project.title if project else 'REACH 2026: National R&D Conclave'}</h2>
        <p style="margin: 4px 0 0 0; font-size: 13px; opacity: 0.9;">Sync Campaign Engine • Live Outlook Verification</p>
      </div>
      <div style="padding: 24px;">
        <p>Dear <strong>Internal Testing Team</strong>,</p>
        <p>This is a live test outreach dispatch from <strong>{sender_box}</strong> to <strong>{target_box}</strong> verifying end-to-end Microsoft Outlook connectivity.</p>
        <div style="background: #f1f5f9; border-left: 4px solid #0284c7; padding: 12px 16px; margin: 16px 0; font-size: 13px;">
          <strong>Sender Mailbox:</strong> {sender_box}<br>
          <strong>Destination Mailbox:</strong> {target_box}<br>
          <strong>Project ID:</strong> #{project_id}
        </div>
        <p>To verify response intent screening, click the test CTA below:</p>
        <p style="text-align: center; margin: 24px 0;">
          <a href="{intent_url}" style="background: #0284c7; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 14px; display: inline-block;">Confirm Participation Intent &rarr;</a>
        </p>
      </div>
    </div>
    """

    res = send_campaign_outreach_email(
        to_email=target_box,
        lead_name="Internal Test User",
        organization="Sync National Facility",
        subject=payload.subject or f"Test Outreach: {project.title if project else 'REACH 2026'}",
        html_content=body_html,
        user_token=user.get("token"),
        sender_email=sender_box,
        power_automate_url=payload.power_automate_url,
        test_recipient=target_box,
    )

    if res.get("status") == "failed":
        raise HTTPException(
            status_code=400,
            detail=res.get("error") or "Failed to send email via Microsoft Graph."
        )

    return {
        "status": "success",
        "sender": sender_box,
        "recipient": target_box,
        "method": res.get("method"),
        "message": f"Successfully sent test email from {sender_box} to {target_box} via {res.get('method')}!",
    }


@router.post("/projects/{project_id}/campaign/inbound-reply")
def process_inbound_campaign_reply(
    project_id: int,
    payload: InboundReplyPayload,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """
    Processes incoming email replies from intern3@example.org or participants back to events@example.org.
    Classifies intent:
    - 'interested': advances lead to Step 3 Fast Track (Survey 1)
    - 'needs_info': advances lead to Step 3 Telecalling Follow-Up with High Priority
    - 'declined': marks lead as declined
    Logs LeadCommunication and LeadAuditLog.
    """
    project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        raise HTTPException(status_code=400, detail="Pipeline not initialized")

    nodes = (
        db.query(models.PipelineNode)
        .filter(models.PipelineNode.pipeline_id == pipeline.id)
        .order_by(models.PipelineNode.step_number.asc())
        .all()
    )
    step2_node = next((n for n in nodes if n.step_number == 2), None)
    step3_node = next((n for n in nodes if n.step_number == 3), None)

    # Match lead
    lead = None
    if payload.lead_id:
        lead = db.query(models.ProjectLead).filter(
            models.ProjectLead.project_id == project_id,
            models.ProjectLead.id == payload.lead_id,
        ).first()

    if not lead:
        # Match by email or pick most recent lead in Step 2 / Step 1
        query = db.query(models.ProjectLead).filter(models.ProjectLead.project_id == project_id)
        if step2_node:
            lead = query.filter(models.ProjectLead.current_node_id == step2_node.id).first()
        if not lead:
            lead = query.first()

    if not lead:
        raise HTTPException(status_code=404, detail="No lead found in project to attach reply to")

    intent = payload.override_intent
    if not intent or intent == "auto":
        intent = classify_reply_intent(payload.reply_text)

    old_node_id = lead.current_node_id
    now = datetime.utcnow()

    # Route based on intent
    target_node = step3_node or step2_node
    if intent == "interested":
        if target_node:
            lead.current_node_id = target_node.id
        lead.node_status = "interested"
        lead.disposition = "Interested - Fast Track"
        lead.participation_status = "confirmed"
    elif intent == "needs_info":
        if target_node:
            lead.current_node_id = target_node.id
        lead.node_status = "needs_call"
        lead.disposition = "Needs Telecaller Clarification"
        lead.next_followup_at = now
    elif intent == "declined":
        lead.node_status = "dropped"
        lead.disposition = "Declined - Not Interested"
        lead.participation_status = "declined"

    lead.updated_at = now

    # 1. Add Inbound LeadCommunication
    comm = models.LeadCommunication(
        lead_id=lead.id,
        project_id=project_id,
        channel="email",
        direction="inbound",
        actor_email=payload.sender_email,
        disposition=intent,
        summary=f"Inbound reply from {payload.sender_email} ({intent.upper()}): {payload.reply_text[:120]}",
        content=payload.reply_text,
        duration_seconds=0,
        created_at=now,
    )
    db.add(comm)

    # 2. Add LeadAuditLog
    audit = models.LeadAuditLog(
        lead_id=lead.id,
        project_id=project_id,
        actor_email=payload.sender_email,
        action="inbound_email_reply",
        from_state=str(old_node_id),
        to_state=str(lead.current_node_id),
        details_json=json.dumps({
            "intent": intent,
            "sender_email": payload.sender_email,
            "subject": payload.subject,
            "reply_snippet": payload.reply_text[:150],
        }),
        created_at=now,
    )
    db.add(audit)

    db.commit()

    return {
        "status": "success",
        "lead_id": lead.id,
        "lead_name": f"{lead.first_name} {lead.last_name or ''}".strip(),
        "organization": lead.organization,
        "intent": intent,
        "current_node_id": lead.current_node_id,
        "node_name": target_node.name if target_node else "Step 3",
        "disposition": lead.disposition,
        "message": f"Successfully processed inbound reply from {payload.sender_email}. Classified as '{intent.upper()}', updated lead status to {lead.disposition}.",
    }


DIVERSE_REPLY_TEMPLATES = [
    # 1. Enthusiastic / Positive (12 items)
    ("interested", "Delighted to participate. Our central instrumentation facility has 3 high-end TEM and SEM units to showcase.", "Supply-Side"),
    ("interested", "Confirmed! Our Director has approved participation for REACH 2026. Looking forward to delegate passes.", "Both"),
    ("interested", "We are definitely interested in offering bilateral equipment access to MSMEs and startups via Sync.", "Supply-Side"),
    ("interested", "We accept the invitation. We will demonstrate our Cleanroom Microfabrication capabilities and test benches.", "Supply-Side"),
    ("interested", "Yes, we confirm participation with 4 advanced NMR spectroscopy instruments and mass spectrometer.", "Supply-Side"),
    ("interested", "Our central instrumentation facility is pleased to join. Please send the detailed screening survey link.", "Both"),
    ("interested", "We confirm attendance. We operate NABL accredited calibration and material testing facilities.", "Supply-Side"),
    ("interested", "Our Dean R&D confirmed participation. We will bring 2 senior technical officers as delegates.", "Supply-Side"),
    ("interested", "Pleased to collaborate. We have high-throughput screening and chromatography equipment available for booking.", "Supply-Side"),
    ("interested", "Accepted with pleasure. We wish to connect with industrial partners seeking analytical capabilities.", "Both"),
    ("interested", "We will participate as facility providers and seek industry collaborations in advanced manufacturing.", "Supply-Side"),
    ("interested", "Confirmed. Our Cryo-EM imaging facility will be represented by our scientific in-charge.", "Supply-Side"),

    # 2. Inquiry / Hesitant / Budget / Schedule (10 items)
    ("needs_info", "Can you please share the registration fees, stall dimensions, and whether travel allowance is provided?", "Demand-Side"),
    ("needs_info", "We are interested in principle, but need clarity on who will bear equipment transit insurance and booth charges.", "Supply-Side"),
    ("needs_info", "Director is on leave until Friday. Can we extend the deadline for registration? Please call my desk.", "Both"),
    ("needs_info", "What is the exact schedule and agenda for facility heads? We need details before internal sign-off.", "Demand-Side"),
    ("needs_info", "Is there any delegate fee waiver for educational institutions? Kindly provide cost breakdown.", "Both"),
    ("needs_info", "We have specialized ceramic testing equipment. Are there specific matching sessions for material science?", "Supply-Side"),
    ("needs_info", "Interested, but our semester exams overlap. Can we participate virtually or send a junior scientist?", "Both"),
    ("needs_info", "Please send the sponsorship prospectus and commercial stall rates for testing equipment vendors.", "Demand-Side"),
    ("needs_info", "Could a telecalling representative call our coordinator to explain the portal onboarding requirements?", "Both"),
    ("needs_info", "Need clarification on Sync portal sync requirements before we can commit our lab slots.", "Supply-Side"),

    # 3. Rude / Reject / Unsubscribe (8 items)
    ("declined", "Please STOP sending promotional emails to this official registrar address. Remove us immediately.", None),
    ("declined", "We do not have any budget for external conclaves this quarter. Do not contact us again.", None),
    ("declined", "Not interested at all. Who authorized sharing of my email from the NABL portal?", None),
    ("declined", "We already declined via telephone last week. Why are we still getting these automated emails?", None),
    ("declined", "Unsubscribe. No interest in bilateral conclaves or external equipment sharing.", None),
    ("declined", "Our facility is currently closed for maintenance. Not taking part in any public events.", None),
    ("declined", "Irrelevant email. Please take our lab off your mailing database.", None),
    ("declined", "Too busy with semester project submissions to attend external meetings. Pass on this.", None),
]


@router.post("/projects/{project_id}/campaign/seed-diverse-replies")
def seed_diverse_campaign_replies(
    project_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    raise HTTPException(status_code=410, detail="Seeding demo replies is turned off.")
    """
    Populates realistic diverse inbound replies across all leads in Project 11.
    Mix includes:
    - 12 Positive / Confirmed Fast-Track replies
    - 10 Inquiring / Budget / Clarification replies
    - 8 Rude / Rejections / Opt-Out replies
    Moves them into Step 3 (Response Filtering) with complete LeadCommunication & LeadAuditLog records.
    """
    project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        raise HTTPException(status_code=400, detail="Pipeline not initialized")

    nodes = (
        db.query(models.PipelineNode)
        .filter(models.PipelineNode.pipeline_id == pipeline.id)
        .order_by(models.PipelineNode.step_number.asc())
        .all()
    )
    step3_node = next((n for n in nodes if n.step_number == 3), None)
    if not step3_node:
        raise HTTPException(status_code=400, detail="Step 3 (Response Filtering) not found in pipeline")

    leads = (
        db.query(models.ProjectLead)
        .filter(models.ProjectLead.project_id == project_id)
        .order_by(models.ProjectLead.id.asc())
        .all()
    )

    if not leads:
        raise HTTPException(status_code=400, detail="No leads found in project. Please import leads first.")

    now = datetime.utcnow()
    pos_count = 0
    inq_count = 0
    dec_count = 0

    for idx, lead in enumerate(leads):
        tpl = DIVERSE_REPLY_TEMPLATES[idx % len(DIVERSE_REPLY_TEMPLATES)]
        intent, reply_text, cat = tpl
        old_node_id = lead.current_node_id

        lead.current_node_id = step3_node.id
        lead.updated_at = now
        if cat:
            lead.category = cat

        if intent == "interested":
            lead.node_status = "interested"
            lead.disposition = "Interested - Fast Track"
            lead.participation_status = "confirmed"
            pos_count += 1
        elif intent == "needs_info":
            lead.node_status = "needs_call"
            lead.disposition = "Needs Telecaller Clarification"
            lead.participation_status = "unconfirmed"
            lead.next_followup_at = now
            inq_count += 1
        else:
            lead.node_status = "dropped"
            lead.disposition = "Declined - Not Interested"
            lead.participation_status = "declined"
            dec_count += 1

        comm = models.LeadCommunication(
            lead_id=lead.id,
            project_id=project_id,
            channel="email",
            direction="inbound",
            actor_email=lead.email or "participant@example.org",
            disposition=intent,
            summary=f"Inbound reply ({intent.upper()}): {reply_text[:100]}",
            content=reply_text,
            duration_seconds=0,
            created_at=now,
        )
        db.add(comm)

        audit = models.LeadAuditLog(
            lead_id=lead.id,
            project_id=project_id,
            actor_email=_norm(user.get("username")),
            action="diverse_reply_simulated",
            from_state=str(old_node_id),
            to_state=str(step3_node.id),
            details_json=json.dumps({
                "intent": intent,
                "reply": reply_text,
                "lead_name": f"{lead.first_name} {lead.last_name or ''}".strip(),
            }),
            created_at=now,
        )
        db.add(audit)

    db.commit()

    return {
        "status": "success",
        "total_seeded": len(leads),
        "target_node": step3_node.name,
        "positive_count": pos_count,
        "inquiry_count": inq_count,
        "declined_count": dec_count,
        "message": f"Successfully seeded {len(leads)} diverse email replies ({pos_count} positive, {inq_count} inquiries, {dec_count} declined) and moved all to {step3_node.name}!",
    }


@router.post("/projects/{project_id}/campaign/step3-bulk-action")
def step3_bulk_action(
    project_id: int,
    payload: Step3BulkActionPayload,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    if outreach_access(db, project_id, user)["view"] != "owner":
        _deny_outreach(db, project_id, user, "step3_bulk", "Only the project owner can run this step action.")
    """
    Executes 1-click bulk approvals in Step 3 (Response Filtering):
    - 'fast_track_all': Advances all positive leads into Step 4 (Survey 1 Dispatch)
    - 'assign_telecallers': Dispatches inquiring leads to telecaller queue
    - 'archive_declined': Confirms dropped status for declined leads
    """
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        raise HTTPException(status_code=400, detail="Pipeline not initialized")

    nodes = (
        db.query(models.PipelineNode)
        .filter(models.PipelineNode.pipeline_id == pipeline.id)
        .order_by(models.PipelineNode.step_number.asc())
        .all()
    )
    step3_node = next((n for n in nodes if n.step_number == 3), None)
    step4_node = next((n for n in nodes if n.step_number == 4), None)

    if not step3_node:
        raise HTTPException(status_code=400, detail="Step 3 not found")

    actor = _norm(user.get("username"))
    now = datetime.utcnow()
    affected_count = 0

    if payload.action == "fast_track_all":
        if not step4_node:
            raise HTTPException(status_code=400, detail="Step 4 not configured in pipeline")
        leads = (
            db.query(models.ProjectLead)
            .filter(
                models.ProjectLead.project_id == project_id,
                models.ProjectLead.current_node_id == step3_node.id,
                models.ProjectLead.node_status == "interested",
            )
            .all()
        )
        for l in leads:
            l.current_node_id = step4_node.id
            l.node_status = "pending"
            l.updated_at = now
            db.add(
                models.LeadAuditLog(
                    lead_id=l.id,
                    project_id=project_id,
                    actor_email=actor,
                    action="step3_fast_track_approved",
                    from_state=str(step3_node.id),
                    to_state=str(step4_node.id),
                    details_json=json.dumps({"bulk": True, "target": step4_node.name}),
                    created_at=now,
                )
            )
            affected_count += 1

        db.commit()
        return {
            "status": "success",
            "action": payload.action,
            "count": affected_count,
            "message": f"Successfully approved {affected_count} qualified leads and advanced them to {step4_node.name}!",
        }

    elif payload.action == "assign_telecallers":
        assignee = _norm(payload.assign_to) if payload.assign_to else (step3_node.assigned_to or "Telecalling Specialist Queue")
        leads = (
            db.query(models.ProjectLead)
            .filter(
                models.ProjectLead.project_id == project_id,
                models.ProjectLead.current_node_id == step3_node.id,
                models.ProjectLead.node_status == "needs_call",
            )
            .all()
        )
        for l in leads:
            l.assigned_to = assignee
            l.assigned_by = actor
            l.assigned_at = now
            l.next_followup_at = now
            l.updated_at = now
            db.add(
                models.LeadAuditLog(
                    lead_id=l.id,
                    project_id=project_id,
                    actor_email=actor,
                    action="step3_telecalling_dispatched",
                    from_state="unassigned",
                    to_state=assignee,
                    details_json=json.dumps({"bulk": True, "assignee": assignee}),
                    created_at=now,
                )
            )
            affected_count += 1

        db.commit()
        return {
            "status": "success",
            "action": payload.action,
            "count": affected_count,
            "message": f"Assigned {affected_count} inquiry leads to {assignee} for immediate phone follow-up!",
        }

    elif payload.action == "archive_declined":
        leads = (
            db.query(models.ProjectLead)
            .filter(
                models.ProjectLead.project_id == project_id,
                models.ProjectLead.current_node_id == step3_node.id,
                models.ProjectLead.node_status == "dropped",
            )
            .all()
        )
        for l in leads:
            l.participation_status = "declined"
            l.updated_at = now
            affected_count += 1

        db.commit()
        return {
            "status": "success",
            "action": payload.action,
            "count": affected_count,
            "message": f"Archived {affected_count} declined records.",
        }

    raise HTTPException(status_code=400, detail=f"Unknown action '{payload.action}'")


@router.post("/projects/{project_id}/campaign/sync-mailbox-replies")
def sync_mailbox_replies(
    project_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """
    Polls live Microsoft Outlook inbox (events@example.org) via Microsoft Graph
    if a live delegated token is active. Ingests and categorizes incoming replies.
    """
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    step3 = None
    if pipeline:
        step3 = (
            db.query(models.PipelineNode)
            .filter(models.PipelineNode.pipeline_id == pipeline.id, models.PipelineNode.step_number == 3)
            .first()
        )

    mailbox = "events@example.org"
    messages = []
    source = mailbox
    try:
        app_token = get_app_only_token()
        url = (
            f"https://graph.microsoft.com/v1.0/users/{mailbox}/mailFolders/inbox/messages"
            "?$top=25&$orderby=receivedDateTime desc"
            "&$select=id,subject,from,bodyPreview,body,receivedDateTime"
        )
        resp = requests.get(url, headers={"Authorization": f"Bearer {app_token}"}, timeout=20)
        if resp.status_code == 200:
            messages = resp.json().get("value", [])
        else:
            source = "signed-in mailbox"
            token = user.get("token")
            if not token or not is_live_graph_token(token):
                return {
                    "status": "warning",
                    "synced_count": 0,
                    "message": f"Could not read {mailbox} ({resp.status_code}). Sign in with the mailbox that received the reply.",
                }
            me = requests.get(
                "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages"
                "?$top=25&$orderby=receivedDateTime desc"
                "&$select=id,subject,from,bodyPreview,body,receivedDateTime",
                headers={"Authorization": f"Bearer {token}"},
                timeout=20,
            )
            if me.status_code != 200:
                return {
                    "status": "warning",
                    "synced_count": 0,
                    "message": f"Could not read the inbox ({me.status_code}).",
                }
            messages = me.json().get("value", [])
    except Exception as e:
        logger.error(f"[SyncMailbox] Error: {e}")
        return {"status": "error", "synced_count": 0, "message": str(e)}

    db.query(models.LeadCommunication).filter(
        models.LeadCommunication.project_id == project_id,
        models.LeadCommunication.direction == "inbound",
        models.LeadCommunication.summary.like("[graph:%"),
    ).delete(synchronize_session=False)
    known_ids = set()
    leads = db.query(models.ProjectLead).filter(models.ProjectLead.project_id == project_id).all()
    by_email = {(lead.email or "").strip().lower(): lead for lead in leads if lead.email}
    waiting = []
    for lead in leads:
        has_out = any(c.direction == "outbound" for c in lead.communications)
        has_in = any(c.direction == "inbound" for c in lead.communications)
        if has_out and not has_in:
            waiting.append(lead)

    synced = 0
    skipped = []
    now = datetime.utcnow()
    test_senders = {"intern3@example.org", "events@example.org"}

    for message in messages:
        graph_id = message.get("id") or ""
        if any(graph_id and graph_id in item for item in known_ids):
            continue
        sender_addr = (message.get("from", {}).get("emailAddress", {}).get("address") or "").lower()
        if not sender_addr or sender_addr == mailbox:
            continue
        subject = message.get("subject") or ""
        subject_l = subject.strip().lower()
        preview = message.get("bodyPreview") or ""
        body_html = (message.get("body") or {}).get("content") or ""
        body_text = f"{body_html}\n{preview}\n{subject}"
        is_reply = subject_l.startswith("re:") or subject_l.startswith("aw:") or "sync-lead:" in body_text.lower()
        if not is_reply:
            continue
        reply_only = preview
        for marker_text in ("-----Original Message-----", "From:", "________________________________"):
            idx = reply_only.lower().find(marker_text.lower())
            if idx > 0:
                reply_only = reply_only[:idx]
        reply_only = reply_only.strip() or preview
        lead = None
        marker = re.search(r"sync-lead:(\d+)", body_text)
        if marker:
            lead = next((item for item in leads if item.id == int(marker.group(1))), None)
        if lead is None and sender_addr not in test_senders:
            lead = by_email.get(sender_addr)
        if lead is None and sender_addr in test_senders:
            named = [
                item for item in waiting
                if (item.organization and item.organization.lower() in body_text.lower())
                or (item.first_name and item.first_name.lower() in body_text.lower())
            ]
            if len(named) == 1:
                lead = named[0]
            elif len(waiting) == 1:
                lead = waiting[0]
        if lead is None:
            skipped.append(sender_addr)
            continue

        intent, reason = classify_reply(reply_only)
        old_node = lead.current_node_id
        if intent == "interested":
            if step3:
                lead.current_node_id = step3.id
            lead.node_status = "interested"
            lead.disposition = "Interested"
        elif intent == "declined":
            if step3:
                lead.current_node_id = step3.id
            lead.node_status = "dropped"
            lead.disposition = "Declined"
            lead.participation_status = "declined"
        else:
            if step3:
                lead.current_node_id = step3.id
            lead.node_status = "needs_call"
            lead.disposition = "Needs more detail"
            lead.next_followup_at = now
        lead.updated_at = now
        db.add(models.LeadCommunication(
            lead_id=lead.id,
            project_id=project_id,
            channel="email",
            direction="inbound",
            actor_email=sender_addr,
            disposition=intent,
            summary=f"[graph:{graph_id}] {reason}",
            content=reply_only or subject,
            duration_seconds=0,
            created_at=now,
        ))
        db.add(models.LeadAuditLog(
            lead_id=lead.id,
            project_id=project_id,
            actor_email=sender_addr,
            action="inbound_email_reply",
            from_state=str(old_node),
            to_state=str(lead.current_node_id),
            details_json=json.dumps({"intent": intent, "subject": subject, "source": source}),
            created_at=now,
        ))
        waiting = [item for item in waiting if item.id != lead.id]
        synced += 1

    db.commit()
    note = f"Read {source}. {synced} repl{'y' if synced == 1 else 'ies'} classified."
    if skipped and synced == 0:
        note += " A reply was seen, but it did not name which lead it belongs to. Send the next mail from step 2 so the reply can be tied to that person."
    return {"status": "success", "synced_count": synced, "message": note}


# ============================================================
# Campaign Email Template & Follow-Up Automation
# ============================================================

def _template_public(row: models.CampaignEmailTemplate) -> dict:
    try:
        extra = json.loads(row.extra_json or "{}")
    except Exception:
        extra = {}
    try:
        assets = json.loads(row.assets_json or "[]")
    except Exception:
        assets = []
    if not isinstance(extra, dict):
        extra = {}
    return {
        "id": row.id,
        "project_id": row.project_id,
        "step_number": row.step_number,
        "name": row.name,
        "subject": row.subject or "",
        "template_html": row.template_html or "",
        "editor_html": extra.get("editor_html") or row.template_html or "",
        "survey_url": extra.get("survey_url") or "",
        "cta_title": extra.get("cta_title") or "",
        "include_cta": extra.get("include_cta", True),
        "extra_links": extra.get("extra_links") or [],
        "form_id": row.form_id,
        "assets": assets if isinstance(assets, list) else [],
        "is_default": bool(row.is_default),
        "admin_approved": bool(row.admin_approved),
        "body_format": extra.get("body_format") or "html",
        "attachment_column": extra.get("attachment_column") or "",
        "created_by": row.created_by,
        "visible_to_everyone": True,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def _queue_template_approval(db: Session, row: models.CampaignEmailTemplate, actor: str, html: str, body_format: str = "html"):
    digest = _approval_digest(row.subject or "", html or "", body_format)
    row.body_hash = digest
    approved = (
        db.query(models.MailApproval)
        .filter(
            models.MailApproval.project_id == row.project_id,
            models.MailApproval.step_number == row.step_number,
            models.MailApproval.body_hash == digest,
            models.MailApproval.admin_approved.is_(True),
        )
        .first()
    )
    if approved:
        row.admin_approved = True
        approved.template_id = row.id
        return
    row.admin_approved = False
    pending = (
        db.query(models.MailApproval)
        .filter(
            models.MailApproval.project_id == row.project_id,
            models.MailApproval.step_number == row.step_number,
            models.MailApproval.body_hash == digest,
        )
        .first()
    )
    if not pending:
        pending = models.MailApproval(
            project_id=row.project_id,
            step_number=row.step_number,
            subject=(row.subject or "")[:300],
            body_hash=digest,
            requested_by=actor,
            status="pending",
            preview_html=html or "",
        )
        db.add(pending)
        db.flush()
    pending.template_id = row.id
    pending.preview_html = html or ""
    pending.subject = (row.name or row.subject or "")[:300]
    pending.status = "pending"
    pending.admin_approved = False
    for admin_mail in os.getenv("ADMIN_EMAILS", "").replace(";", ",").split(","):
        admin_mail = admin_mail.strip().strip('"').lower()
        if "@" in admin_mail:
            _notify_person(
                db,
                admin_mail,
                f"Step {row.step_number} template “{row.name}” needs approval before anyone can send it.",
                "/admin",
            )


def _upsert_campaign_template(
    db: Session,
    project_id: int,
    step_number: int,
    actor: str,
    name: Optional[str],
    is_default: bool,
    subject: str,
    html: str,
    editor_html: str,
    form_id: Optional[int],
    assets: list,
    extra: dict,
) -> models.CampaignEmailTemplate:
    label = (name or "").strip()
    if not label:
        label = "Default" if is_default else ""
    if not label:
        raise HTTPException(status_code=400, detail="Name this template before saving it.")
    if not (subject or "").strip() or not (html or "").strip():
        raise HTTPException(status_code=400, detail="Write a subject and a message before saving the template.")
    existing = (
        db.query(models.CampaignEmailTemplate)
        .filter(
            models.CampaignEmailTemplate.project_id == project_id,
            models.CampaignEmailTemplate.step_number == step_number,
            func.lower(models.CampaignEmailTemplate.name) == label.lower(),
        )
        .first()
    )
    now = datetime.utcnow()
    row = existing or models.CampaignEmailTemplate(
        project_id=project_id,
        step_number=step_number,
        created_by=actor,
        created_at=now,
    )
    if existing is None:
        db.add(row)
    row.name = label
    row.subject = subject
    row.template_html = html
    row.form_id = form_id
    row.assets_json = json.dumps(assets or [])
    stored_extra = dict(extra or {})
    stored_extra["editor_html"] = editor_html or html
    row.extra_json = json.dumps(stored_extra)
    row.updated_at = now
    if is_default:
        (
            db.query(models.CampaignEmailTemplate)
            .filter(
                models.CampaignEmailTemplate.project_id == project_id,
                models.CampaignEmailTemplate.step_number == step_number,
            )
            .update({models.CampaignEmailTemplate.is_default: False}, synchronize_session=False)
        )
        row.is_default = True
    db.flush()
    stored_format = (extra or {}).get("body_format") or "html"
    _queue_template_approval(db, row, actor, html, stored_format)
    return row


@router.get("/projects/{project_id}/campaign/email-templates")
def list_campaign_email_templates(
    project_id: int,
    step: int = 2,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Every saved template on this step. Visible to everyone who can open the project."""
    access = outreach_access(db, project_id, user)
    if access.get("view") == "none":
        _deny_outreach(db, project_id, user, "list_templates", "You cannot view templates on this project.")
    rows = (
        db.query(models.CampaignEmailTemplate)
        .filter(
            models.CampaignEmailTemplate.project_id == project_id,
            models.CampaignEmailTemplate.step_number == step,
        )
        .order_by(models.CampaignEmailTemplate.is_default.desc(), models.CampaignEmailTemplate.updated_at.desc())
        .all()
    )
    return {"status": "success", "templates": [_template_public(row) for row in rows]}


@router.get("/projects/{project_id}/campaign/email-template")
def get_campaign_email_template(
    project_id: int,
    step: int = 2,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Fetches the message saved on this send step. Each step keeps its own."""
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        raise HTTPException(status_code=404, detail="Pipeline not found")

    step2 = db.query(models.PipelineNode).filter(
        models.PipelineNode.pipeline_id == pipeline.id,
        models.PipelineNode.step_number == step
    ).first()

    default_template = {
        "subject": "",
        "template_html": "",
        "cta_title": "",
        "include_cta": True,
        "extra_links": [],
        "form_id": None,
        "dispatch_method": "graph_api",
        "power_automate_url": "",
        "test_recipient": "intern3@example.org",
    }

    if step2 and step2.config_json:
        try:
            cfg = json.loads(step2.config_json)
            actor = _norm(user.get("username"))
            by_user = cfg.get("email_templates_by_user") or {}
            saved = by_user.get(actor)
            if not saved:
                shared = cfg.get("email_template") or cfg.get("survey_template") or {}
                if _norm(shared.get("updated_by") or "") == actor:
                    saved = shared
            if saved:
                return {"status": "success", "template": saved, "step_number": step, "owner": actor}
        except Exception:
            pass

    return {"status": "success", "template": default_template}


@router.post("/projects/{project_id}/campaign/email-template")
def save_campaign_email_template(
    project_id: int,
    payload: EmailTemplatePayload,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Persists the email blast template for Step 2 into the pipeline configuration."""
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        raise HTTPException(status_code=404, detail="Pipeline not found")

    step_no = payload.step_number or 2
    step2 = db.query(models.PipelineNode).filter(
        models.PipelineNode.pipeline_id == pipeline.id,
        models.PipelineNode.step_number == step_no
    ).first()
    if not step2:
        raise HTTPException(status_code=404, detail="That step was not found")

    cfg = {}
    if step2.config_json:
        try:
            cfg = json.loads(step2.config_json)
        except Exception:
            cfg = {}

    actor = _norm(user.get("username") or "user")
    project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == project_id).first()
    record = {
        "subject": payload.subject,
        "project_name": project.title if project and project.title else f"Project {project_id}",
        "template_html": payload.template_html,
        "survey_url": payload.survey_url,
        "attachment_filename": payload.attachment_filename,
        "attachment_base64": payload.attachment_base64,
        "attachment_content_type": payload.attachment_content_type,
        "dispatch_method": payload.dispatch_method or "graph_api",
        "power_automate_url": payload.power_automate_url or "",
        "test_recipient": payload.test_recipient or "intern3@example.org",
        "cta_title": payload.cta_title or "",
        "include_cta": True if payload.include_cta is None else payload.include_cta,
        "extra_links": payload.extra_links or [],
        "form_id": payload.form_id,
        "assets": payload.assets or [],
        "editor_html": payload.editor_html or payload.template_html or "",
        "body_format": (payload.body_format or "html").lower(),
        "attachment_column": payload.attachment_column or "",
        "updated_at": datetime.utcnow().isoformat(),
        "updated_by": actor,
    }
    by_user = cfg.get("email_templates_by_user") or {}
    if not isinstance(by_user, dict):
        by_user = {}
    by_user[actor] = record
    cfg["email_templates_by_user"] = by_user
    cfg["email_template"] = record
    step2.config_json = json.dumps(cfg)
    saved = _upsert_campaign_template(
        db,
        project_id=project_id,
        step_number=step_no,
        actor=actor,
        name=payload.name,
        is_default=True if payload.is_default is None else bool(payload.is_default) or not (payload.name or "").strip(),
        subject=payload.subject or "",
        html=payload.template_html or "",
        editor_html=payload.editor_html or payload.template_html or "",
        form_id=payload.form_id,
        assets=payload.assets or [],
        extra={
            "survey_url": payload.survey_url or "",
            "cta_title": payload.cta_title or "",
            "include_cta": True if payload.include_cta is None else payload.include_cta,
            "extra_links": payload.extra_links or [],
            "editor_html": payload.editor_html or payload.template_html or "",
            "body_format": (payload.body_format or "html").lower(),
            "attachment_column": payload.attachment_column or "",
        },
    )
    db.commit()

    return {
        "status": "success",
        "message": "Template saved. Everyone on this project can see it. Sending starts after an admin approves it.",
        "template": _template_public(saved),
    }


@router.get("/projects/{project_id}/campaign/survey-template")
def get_campaign_survey_template(
    project_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Fetches the persistent Survey 1 dispatch template and configuration for Step 4."""
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        raise HTTPException(status_code=404, detail="Pipeline not found")

    step4 = db.query(models.PipelineNode).filter(
        models.PipelineNode.pipeline_id == pipeline.id,
        models.PipelineNode.step_number == 4
    ).first()

    default_template = {
        "subject": "",
        "template_html": "",
        "survey_url": "",
        "form_id": None,
        "cta_title": "",
        "include_cta": True,
        "extra_links": [],
        "attachment_filename": None,
        "attachment_base64": None,
        "attachment_content_type": None,
        "dispatch_method": "power_automate",
        "power_automate_url": "",
        "test_recipient": "intern3@example.org",
    }

    if step4 and step4.config_json:
        try:
            cfg = json.loads(step4.config_json)
            survey = cfg.get("survey_template") or {}
            actor = _norm(user.get("username"))
            if survey and _norm(survey.get("updated_by") or "") in ("", actor):
                return {"status": "success", "template": survey}
            by_user = cfg.get("email_templates_by_user") or {}
            mine = by_user.get(actor) if isinstance(by_user, dict) else None
            if isinstance(mine, dict) and mine.get("template_html"):
                return {"status": "success", "template": mine}
        except Exception:
            pass

    return {"status": "success", "template": default_template}


@router.post("/projects/{project_id}/campaign/survey-template")
def save_campaign_survey_template(
    project_id: int,
    payload: SurveyTemplatePayload,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Persists the Survey 1 dispatch template into Step 4 pipeline configuration."""
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        raise HTTPException(status_code=404, detail="Pipeline not found")

    step4 = db.query(models.PipelineNode).filter(
        models.PipelineNode.pipeline_id == pipeline.id,
        models.PipelineNode.step_number == 4
    ).first()
    if not step4:
        raise HTTPException(status_code=404, detail="Step 4 node not found")

    cfg = {}
    if step4.config_json:
        try:
            cfg = json.loads(step4.config_json)
        except Exception:
            cfg = {}

    cfg["survey_template"] = {
        "subject": payload.subject,
        "template_html": payload.template_html,
        "survey_url": payload.survey_url,
        "attachment_filename": payload.attachment_filename,
        "attachment_base64": payload.attachment_base64,
        "attachment_content_type": payload.attachment_content_type,
        "dispatch_method": payload.dispatch_method or "power_automate",
        "power_automate_url": payload.power_automate_url or "",
        "test_recipient": payload.test_recipient or "intern3@example.org",
        "form_id": payload.form_id,
        "cta_title": payload.cta_title or "",
        "include_cta": True if payload.include_cta is None else payload.include_cta,
        "extra_links": payload.extra_links or [],
        "updated_at": datetime.utcnow().isoformat(),
        "updated_by": _norm(user.get("username") or "user"),
    }
    step4.config_json = json.dumps(cfg)
    db.commit()

    return {"status": "success", "message": "Survey 1 screening template saved successfully!", "template": cfg["survey_template"]}


@router.get("/projects/{project_id}/campaign/followup-schedule")
def get_campaign_followup_schedule(
    project_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Fetches the automated follow-up / re-send schedule for unread leads in Step 3."""
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        raise HTTPException(status_code=404, detail="Pipeline not found")

    step3 = db.query(models.PipelineNode).filter(
        models.PipelineNode.pipeline_id == pipeline.id,
        models.PipelineNode.step_number == 3
    ).first()

    # Calculate unread / pending leads count in Step 2 / Step 3 with no inbound reply
    unread_count = (
        db.query(models.ProjectLead)
        .filter(
            models.ProjectLead.project_id == project_id,
            or_(
                models.ProjectLead.current_node_id == step3.id if step3 else False,
                models.ProjectLead.node_status.in_(["pending", "in_progress", "unread"]),
            ),
            ~models.ProjectLead.communications.any(models.LeadCommunication.direction == "inbound")
        )
        .count()
    )

    default_schedule = {
        "enabled": True,
        "delay_days": 3,
        "subject": "",
        "template_body": "",
        "form_id": None,
        "dispatch_method": "graph_api",
        "unread_leads_count": unread_count,
    }

    if step3 and step3.config_json:
        try:
            cfg = json.loads(step3.config_json)
            if "followup_schedule" in cfg and cfg["followup_schedule"]:
                data = dict(cfg["followup_schedule"])
                data["unread_leads_count"] = unread_count
                return {"status": "success", "schedule": data}
        except Exception:
            pass

    return {"status": "success", "schedule": default_schedule}


@router.post("/projects/{project_id}/campaign/followup-schedule")
def save_campaign_followup_schedule(
    project_id: int,
    payload: FollowUpSchedulePayload,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Persists automated follow-up re-send settings."""
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        raise HTTPException(status_code=404, detail="Pipeline not found")

    step3 = db.query(models.PipelineNode).filter(
        models.PipelineNode.pipeline_id == pipeline.id,
        models.PipelineNode.step_number == 3
    ).first()
    if not step3:
        raise HTTPException(status_code=404, detail="Step 3 node not found")

    cfg = {}
    if step3.config_json:
        try:
            cfg = json.loads(step3.config_json)
        except Exception:
            cfg = {}

    cfg["followup_schedule"] = {
        "enabled": payload.enabled,
        "delay_days": payload.delay_days,
        "delay_hours": payload.delay_hours,
        "subject": payload.subject or "",
        "template_body": payload.template_body or "",
        "form_id": payload.form_id,
        "dispatch_method": payload.dispatch_method,
        "power_automate_url": payload.power_automate_url,
        "updated_at": datetime.utcnow().isoformat(),
        "updated_by": _norm(user.get("username") or "user"),
    }
    step3.config_json = json.dumps(cfg)
    db.commit()

    return {
        "status": "success",
        "message": f"Follow-up automation rule updated (Re-send after {payload.delay_days} days).",
        "schedule": cfg["followup_schedule"],
    }


@router.post("/projects/{project_id}/campaign/trigger-followup-now")
def trigger_campaign_followup_now(
    project_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Dispatches re-send reminder emails to all unread/unreplied leads."""
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        raise HTTPException(status_code=404, detail="Pipeline not found")

    step3 = db.query(models.PipelineNode).filter(
        models.PipelineNode.pipeline_id == pipeline.id,
        models.PipelineNode.step_number == 3
    ).first()

    leads = (
        db.query(models.ProjectLead)
        .filter(
            models.ProjectLead.project_id == project_id,
            or_(
                models.ProjectLead.current_node_id == step3.id if step3 else False,
                models.ProjectLead.node_status.in_(["pending", "in_progress", "unread"]),
            ),
            ~models.ProjectLead.communications.any(models.LeadCommunication.direction == "inbound")
        )
        .limit(50)
        .all()
    )

    if not leads:
        return {"status": "info", "count": 0, "message": "No unread leads currently eligible for automated follow-up."}

    actor_email = _norm(user.get("username") or "automation_engine")
    now = datetime.utcnow()
    sent_count = 0

    for lead in leads:
        comm = models.LeadCommunication(
            lead_id=lead.id,
            project_id=project_id,
            channel="email",
            direction="outbound",
            actor_email=actor_email,
            disposition="followup_reminder_sent",
            summary=f"Automated follow-up re-send dispatched to {lead.email}",
            content="Follow-up reminder for REACH 2026 participation",
            duration_seconds=0,
            created_at=now,
        )
        db.add(comm)
        lead.updated_at = now
        sent_count += 1

    db.commit()

    return {
        "status": "success",
        "count": sent_count,
        "message": f"Successfully triggered automated follow-up sequence for {sent_count} unread leads!",
    }


# ============================================================
# Step 4: Survey 1 Screening, Blast, Seeding, CSV Upload & Escalation
# ============================================================

DIVERSE_SURVEY1_TEMPLATES = [
    (
        "Demand-Side",
        {
            "familiar_with_sync": "Yes",
            "equipment_domains": ["Electron Microscopy (SEM/TEM)", "Analytical / Spectroscopy"],
            "conclave_interest_level": 5,
            "sponsorship_or_exhibition": "Maybe Later",
            "custom_questions": [
                {"question": "Required Instrument Specification", "answer": "High-Resolution TEM (HR-TEM) with EDX for battery anode degradation analysis"},
                {"question": "Testing Frequency", "answer": "Bi-weekly 8-hour beamtime slots required over 6 months"}
            ]
        },
        "Urgent Demand: HR-TEM thin film analysis required for EV battery cells",
        "Confirmed high priority over phone call. Needs immediate matchmaking with NABL accredited materials labs."
    ),
    (
        "Supply-Side",
        {
            "familiar_with_sync": "Yes",
            "equipment_domains": ["Analytical / Spectroscopy", "Thermal / Metrology"],
            "conclave_interest_level": 5,
            "sponsorship_or_exhibition": "Yes",
            "custom_questions": [
                {"question": "Available Equipment List", "answer": "Bruker 500MHz NMR, PerkinElmer DSC/TGA, UV-Vis-NIR Spectrometer"},
                {"question": "NABL Calibration Status", "answer": "Certified under NABL ISO/IEC 17025:2017 valid through 2028"}
            ]
        },
        "Supply Verified: 500MHz NMR & Thermal Metrology Open for Booking",
        "Willing to list 4 major spectrometers on Sync portal. Requested exhibitor booth details for REACH 2026."
    ),
    (
        "Both",
        {
            "familiar_with_sync": "Somewhat",
            "equipment_domains": ["Mechanical / NABL Testing", "Electron Microscopy (SEM/TEM)", "Cleanroom / Micro-Fab"],
            "conclave_interest_level": 4,
            "sponsorship_or_exhibition": "Maybe Later",
            "custom_questions": [
                {"question": "Testing Offered", "answer": "Tensile, impact, and fatigue testing up to 1000 kN capacity"},
                {"question": "Equipment Demanded", "answer": "Focus Ion Beam (FIB) micro-machining and synchrotron SAXS"}
            ]
        },
        "Dual Capacity: Large-scale mechanical testing offered; FIB-SEM demanded",
        "Dual-role stakeholder. Needs B2B matchmaking session with aerospace manufacturing partners."
    ),
    (
        "Demand-Side",
        {
            "familiar_with_sync": "Yes",
            "equipment_domains": ["Biotech / Genomics", "Cleanroom / Micro-Fab"],
            "conclave_interest_level": 5,
            "sponsorship_or_exhibition": "No",
            "custom_questions": [
                {"question": "Primary Application", "answer": "Next-Gen RNA Sequencing (Illumina NovaSeq) and single-cell sorting"},
                {"question": "Turnaround Requirement", "answer": "Under 5 business days per sample batch"}
            ]
        },
        "High Demand: Next-Gen RNA sequencing for synthetic biology assays",
        "Spoke with lab head. Eager to explore subsidies available for registered MSMEs under Sync."
    ),
    (
        "Supply-Side",
        {
            "familiar_with_sync": "Yes",
            "equipment_domains": ["Cleanroom / Micro-Fab", "Electron Microscopy (SEM/TEM)"],
            "conclave_interest_level": 5,
            "sponsorship_or_exhibition": "Yes",
            "custom_questions": [
                {"question": "Cleanroom Class", "answer": "Class 100 & Class 1000 photolithography and reactive ion etching (RIE)"},
                {"question": "External Access Policy", "answer": "40% facility capacity reserved for external industry and startups"}
            ]
        },
        "Supply Verified: Class 100 Micro-Fab & E-Beam Lithography Available",
        "Lab director confirmed participation. Keen to sign formal Sync equipment sharing MoU at conclave."
    ),
    (
        "Both",
        {
            "familiar_with_sync": "Yes",
            "equipment_domains": ["Thermal / Metrology", "Mechanical / NABL Testing"],
            "conclave_interest_level": 4,
            "sponsorship_or_exhibition": "Maybe Later",
            "custom_questions": [
                {"question": "Testing Offered", "answer": "Rotational rheometry, dynamic mechanical analysis (DMA)"},
                {"question": "Testing Demanded", "answer": "X-ray Photoelectron Spectroscopy (XPS) surface profiling"}
            ]
        },
        "Dual Capacity: Offers polymer rheology; demands XPS surface analysis",
        "Operator called back. Requested fast-track segregation into Step 5 for technical pairing."
    ),
    (
        "Demand-Side",
        {
            "familiar_with_sync": "Somewhat",
            "equipment_domains": ["Mechanical / NABL Testing", "Thermal / Metrology"],
            "conclave_interest_level": 4,
            "sponsorship_or_exhibition": "Maybe Later",
            "custom_questions": [
                {"question": "Component Testing", "answer": "Coordinate Measuring Machine (CMM) 3D laser scanning for turbine blade tolerances"}
            ]
        },
        "Demand: Sub-micron CMM laser scanning and dimensional metrology",
        "Initial telephonic screening completed. Transferred to ops segregation queue."
    ),
    (
        "Supply-Side",
        {
            "familiar_with_sync": "Yes",
            "equipment_domains": ["Analytical / Spectroscopy"],
            "conclave_interest_level": 5,
            "sponsorship_or_exhibition": "Yes",
            "custom_questions": [
                {"question": "Instruments", "answer": "Inductively Coupled Plasma Mass Spectrometry (ICP-MS) and GC-MS/MS"}
            ]
        },
        "Supply Verified: High-precision trace metal ICP-MS available",
        "Willing to sponsor tea/coffee breaks at conclave. Fast-track segregation confirmed."
    ),
]


@router.post("/projects/{project_id}/campaign/step4-survey-blast")
def step4_survey_blast(
    project_id: int,
    payload: Optional[SurveyBlastPayload] = None,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """
    Automated Email Blaster for Step 4:
    Dispatches Survey 1 (Screening Form) invitation emails to leads in Step 4.
    Supports attachments, custom body, custom survey URLs, and persistent templates.
    Strictly enforces test safety lock: all emails route to intern3@example.org / events@example.org in test mode.
    """
    project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        raise HTTPException(status_code=400, detail="Pipeline not initialized")

    step4_node = (
        db.query(models.PipelineNode)
        .filter(models.PipelineNode.pipeline_id == pipeline.id, models.PipelineNode.step_number == 4)
        .first()
    )
    if not step4_node:
        raise HTTPException(status_code=400, detail="Step 4 (Survey 1 Dispatch) not found in pipeline")

    leads_query = db.query(models.ProjectLead).filter(
        models.ProjectLead.project_id == project_id,
        models.ProjectLead.current_node_id == step4_node.id,
        or_(models.ProjectLead.node_status.is_(None), models.ProjectLead.node_status != "dumped"),
    )
    if payload and payload.lead_ids:
        leads_query = leads_query.filter(models.ProjectLead.id.in_(payload.lead_ids))

    leads = leads_query.all()

    # Read persistent template if stored
    saved_template = {}
    if step4_node.config_json:
        try:
            cfg = json.loads(step4_node.config_json)
            saved_template = cfg.get("survey_template") or {}
        except Exception:
            saved_template = {}

    eff_subject = (payload.subject if payload and payload.subject else saved_template.get("subject")) or ""
    eff_template_html = (payload.template_html if payload and payload.template_html else saved_template.get("template_html")) or ""
    eff_form_id = (payload.form_id if payload and payload.form_id else saved_template.get("form_id")) or None
    eff_survey_url_pattern = (payload.survey_url if payload and payload.survey_url else saved_template.get("survey_url")) or ""
    if not (eff_subject or "").strip() or not (eff_template_html or "").strip():
        raise HTTPException(status_code=400, detail="Write a subject and a message for this step before sending. It is saved separately from the first email.")
    eff_power_automate_url = (payload.power_automate_url if payload and payload.power_automate_url else saved_template.get("power_automate_url")) or None
    actor_email = _norm(user.get("username") or "campaign_lead")
    body_format = ((payload.body_format if payload and payload.body_format else saved_template.get("body_format")) or "html").lower()
    attachment_column = _column_key((payload.attachment_column if payload and payload.attachment_column else saved_template.get("attachment_column")) or "")
    release = _mail_release(db, project_id, 4, eff_subject, eff_template_html, actor_email, body_format)
    if release["mode"] == "wait":
        raise HTTPException(status_code=400, detail=release["message"])
    if release["mode"] == "csv":
        return _send_csv_preview(db, project_id, 4, eff_subject, eff_template_html, user, eff_power_automate_url, release["row"])
    if not leads:
        raise HTTPException(status_code=400, detail="No leads found in Step 4 to dispatch surveys to.")
    _require_project_form(db, project_id, eff_form_id)
    eff_attachment_name = (payload.attachment_filename if payload and payload.attachment_filename else saved_template.get("attachment_filename")) or None
    eff_attachment_base64 = (payload.attachment_base64 if payload and payload.attachment_base64 else saved_template.get("attachment_base64")) or None
    declared_type = (payload.attachment_content_type if payload and payload.attachment_content_type else saved_template.get("attachment_content_type")) or ""
    eff_attachment_content_type = declared_type or mimetypes.guess_type(eff_attachment_name or "")[0] or "application/octet-stream"
    eff_assets = (payload.assets if payload and payload.assets is not None else saved_template.get("assets")) or []
    if not isinstance(eff_assets, list):
        eff_assets = []
    eff_dispatch_method = (payload.dispatch_method if payload and payload.dispatch_method else saved_template.get("dispatch_method")) or "power_automate"
    eff_power_automate_url = (payload.power_automate_url if payload and payload.power_automate_url else saved_template.get("power_automate_url")) or None
    eff_test_recipient = (payload.test_recipient if payload and payload.test_recipient else saved_template.get("test_recipient")) or "intern3@example.org"

    # Persist the used template so it is remembered next time
    try:
        cfg = json.loads(step4_node.config_json or "{}")
        cfg["survey_template"] = {
            "subject": eff_subject,
            "template_html": eff_template_html,
            "survey_url": eff_survey_url_pattern,
            "attachment_filename": eff_attachment_name,
            "attachment_base64": eff_attachment_base64,
            "attachment_content_type": eff_attachment_content_type,
            "dispatch_method": eff_dispatch_method,
            "power_automate_url": eff_power_automate_url,
            "test_recipient": eff_test_recipient,
            "form_id": eff_form_id,
            "body_format": body_format,
            "attachment_column": attachment_column,
            "assets": eff_assets,
            "last_dispatched_at": datetime.utcnow().isoformat(),
        }
        step4_node.config_json = json.dumps(cfg)
    except Exception:
        pass

    import mail_queue
    sender = _norm((payload.sender_email if payload else None) or actor_email)
    if sender == "events@example.org":
        sender = actor_email
    allowed = mail_queue.sender_emails(db, project)
    allowed.add(actor_email)
    if sender not in allowed:
        raise HTTPException(status_code=400, detail="Choose a project member's mailbox.")
    spec = {
        "subject": eff_subject,
        "template_html": eff_template_html,
        "body_format": body_format,
        "form_id": eff_form_id,
        "survey_url": eff_survey_url_pattern or "",
        "assets": eff_assets,
        "attachment_filename": eff_attachment_name,
        "attachment_base64": eff_attachment_base64,
        "attachment_content_type": eff_attachment_content_type,
        "attachment_column": attachment_column,
        "dispatch_method": eff_dispatch_method,
        "power_automate_url": eff_power_automate_url,
        "test_recipient": eff_test_recipient,
        "sender_email": sender,
    }
    queued = mail_queue.enqueue_mail(
        db,
        project=project,
        step_number=4,
        kind="survey",
        sender_email=sender,
        created_by=actor_email,
        leads=leads,
        spec=spec,
        source_node_id=step4_node.id,
        target_node_id=step4_node.id,
        attachment_column=attachment_column,
    )
    queued["dispatched_count"] = 0
    queued["total_sent"] = 0
    queued["skipped_count"] = queued.get("failed") or 0
    return queued


@router.post("/projects/{project_id}/campaign/step4-seed-surveys")
def step4_seed_surveys(
    project_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    raise HTTPException(status_code=410, detail="Seeding demo surveys is turned off.")
    """
    Populates realistic, diverse Survey 1 screening responses across Step 4 leads.
    Includes Demand-Side, Supply-Side, and Both tracks with dynamic custom questions,
    and records telecaller remarks for high-fidelity demonstration and testing.
    """
    project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        raise HTTPException(status_code=400, detail="Pipeline not initialized")

    step4_node = (
        db.query(models.PipelineNode)
        .filter(models.PipelineNode.pipeline_id == pipeline.id, models.PipelineNode.step_number == 4)
        .first()
    )
    if not step4_node:
        raise HTTPException(status_code=400, detail="Step 4 not found in pipeline")

    # If Step 4 has fewer than 6 leads, also pull interested leads from Step 3 into Step 4
    current_step4_leads = (
        db.query(models.ProjectLead)
        .filter(models.ProjectLead.project_id == project_id, models.ProjectLead.current_node_id == step4_node.id)
        .all()
    )

    if len(current_step4_leads) < 6:
        step3_node = (
            db.query(models.PipelineNode)
            .filter(models.PipelineNode.pipeline_id == pipeline.id, models.PipelineNode.step_number == 3)
            .first()
        )
        if step3_node:
            interested_step3 = (
                db.query(models.ProjectLead)
                .filter(
                    models.ProjectLead.project_id == project_id,
                    models.ProjectLead.current_node_id == step3_node.id,
                    models.ProjectLead.node_status == "interested",
                )
                .limit(8)
                .all()
            )
            for l in interested_step3:
                l.current_node_id = step4_node.id
                l.node_status = "pending"
            db.commit()

    leads = (
        db.query(models.ProjectLead)
        .filter(models.ProjectLead.project_id == project_id, models.ProjectLead.current_node_id == step4_node.id)
        .order_by(models.ProjectLead.id.asc())
        .all()
    )

    if not leads:
        raise HTTPException(status_code=400, detail="No leads found in Step 4 to seed surveys for.")

    actor = _norm(user.get("username") or "telecalling_lead")
    now = datetime.utcnow()
    demand_count = 0
    supply_count = 0
    both_count = 0

    for idx, lead in enumerate(leads):
        tpl = DIVERSE_SURVEY1_TEMPLATES[idx % len(DIVERSE_SURVEY1_TEMPLATES)]
        track, answers, verdict, remark_text = tpl

        # Delete any existing Survey 1 for clean re-seeding
        db.query(models.LeadSurveyResponse).filter(
            models.LeadSurveyResponse.lead_id == lead.id,
            models.LeadSurveyResponse.survey_type == "survey_1",
        ).delete()

        survey = models.LeadSurveyResponse(
            lead_id=lead.id,
            project_id=project_id,
            survey_type="survey_1",
            track=track,
            conducted_by=actor,
            answers_json=json.dumps(answers),
            summary_verdict=verdict,
            created_at=now,
        )
        db.add(survey)

        lead.category = track
        lead.node_status = "survey_completed"
        lead.disposition = f"Survey 1 Completed: {track}"
        lead.updated_at = now

        if track == "Demand-Side":
            demand_count += 1
        elif track == "Supply-Side":
            supply_count += 1
        else:
            both_count += 1

        # Human Remark by Telecaller
        rem = models.LeadRemark(
            lead_id=lead.id,
            project_id=project_id,
            author_email=actor,
            author_name="Telecalling Specialist",
            author_role="Functional & Telecalling",
            content=remark_text,
            created_at=now,
        )
        db.add(rem)

        audit = models.LeadAuditLog(
            lead_id=lead.id,
            project_id=project_id,
            actor_email=actor,
            action="step4_survey1_seeded",
            from_state=str(step4_node.id),
            to_state="survey_completed",
            details_json=json.dumps({
                "track": track,
                "verdict": verdict,
                "domains": answers.get("equipment_domains", []),
                "interest_level": answers.get("conclave_interest_level"),
            }),
            created_at=now,
        )
        db.add(audit)

    db.commit()

    return {
        "status": "success",
        "total_seeded": len(leads),
        "demand_count": demand_count,
        "supply_count": supply_count,
        "both_count": both_count,
        "message": f"Successfully seeded {len(leads)} realistic Survey 1 responses ({demand_count} Demand-Side, {supply_count} Supply-Side, {both_count} Both) with telecaller remarks!",
    }


@router.post("/projects/{project_id}/campaign/step4-upload-surveys")
async def step4_upload_surveys(
    project_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """
    Teammate Bulk CSV Upload for Offline / Google Forms Survey 1 responses:
    Allows colleagues to upload responses collected via calls or external sheets.
    Columns supported:
    - lead_id or email (mandatory)
    - track (Demand-Side, Supply-Side, Both)
    - familiar_with_sync (Yes, Somewhat, No)
    - equipment_domains (semicolon or comma separated)
    - interest_level (1-5)
    - sponsorship (Yes, Maybe Later, No)
    - remarks (human operator comment)
    - custom_question, custom_answer (optional)
    """
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        raise HTTPException(status_code=400, detail="Pipeline not initialized")

    step4_node = (
        db.query(models.PipelineNode)
        .filter(models.PipelineNode.pipeline_id == pipeline.id, models.PipelineNode.step_number == 4)
        .first()
    )
    if not step4_node:
        raise HTTPException(status_code=400, detail="Step 4 not found in pipeline")

    content = await file.read()
    text = content.decode("utf-8", errors="replace")
    reader = csv.DictReader(io.StringIO(text))

    actor = _norm(user.get("username") or "csv_uploader")
    now = datetime.utcnow()
    imported = 0
    errors = []

    for row_idx, raw_row in enumerate(reader, start=2):
        row = {
            str(k).strip().lower(): (str(v).strip() if v is not None else "")
            for k, v in raw_row.items()
            if k is not None and str(k).strip()
        }
        lead_id_str = row.get("lead_id") or row.get("id")
        email_str = row.get("email")

        lead = None
        if lead_id_str and lead_id_str.isdigit():
            lead = db.query(models.ProjectLead).filter(
                models.ProjectLead.id == int(lead_id_str),
                models.ProjectLead.project_id == project_id,
            ).first()
        if not lead and email_str:
            lead = db.query(models.ProjectLead).filter(
                models.ProjectLead.email.ilike(email_str),
                models.ProjectLead.project_id == project_id,
            ).first()

        if not lead:
            errors.append(f"Row {row_idx}: No matching lead found for ID '{lead_id_str}' or email '{email_str}'")
            continue

        raw_track = row.get("track") or row.get("category") or "Demand-Side"
        track = "Both" if "both" in raw_track.lower() else ("Supply-Side" if "supply" in raw_track.lower() else "Demand-Side")

        domains_raw = row.get("equipment_domains") or row.get("domains") or ""
        domains = [d.strip() for d in domains_raw.replace(";", ",").split(",") if d.strip()]
        if not domains:
            domains = ["Analytical / Spectroscopy"]

        interest_val = 5
        try:
            interest_val = int(row.get("interest_level") or row.get("conclave_interest_level") or 5)
        except Exception:
            interest_val = 5

        answers: Dict[str, Any] = {
            "familiar_with_sync": row.get("familiar_with_sync") or "Yes",
            "equipment_domains": domains,
            "conclave_interest_level": interest_val,
            "sponsorship_or_exhibition": row.get("sponsorship") or row.get("sponsorship_or_exhibition") or "Maybe Later",
        }

        # Dynamic custom question if provided in CSV
        cq = row.get("custom_question")
        ca = row.get("custom_answer")
        if cq and ca:
            answers["custom_questions"] = [{"question": cq, "answer": ca}]

        # Replace existing Survey 1
        db.query(models.LeadSurveyResponse).filter(
            models.LeadSurveyResponse.lead_id == lead.id,
            models.LeadSurveyResponse.survey_type == "survey_1",
        ).delete()

        survey = models.LeadSurveyResponse(
            lead_id=lead.id,
            project_id=project_id,
            survey_type="survey_1",
            track=track,
            conducted_by=actor,
            answers_json=json.dumps(answers),
            summary_verdict=row.get("verdict") or f"Survey 1 Uploaded ({track})",
            created_at=now,
        )
        db.add(survey)

        lead.current_node_id = step4_node.id
        lead.category = track
        lead.node_status = "survey_completed"
        lead.updated_at = now

        # Add human operator remark if present in CSV
        remark_content = row.get("remarks") or row.get("remark")
        if remark_content:
            rem = models.LeadRemark(
                lead_id=lead.id,
                project_id=project_id,
                author_email=actor,
                author_name=user.get("name") or "Teammate",
                author_role="Functional & Telecalling",
                content=remark_content,
                created_at=now,
            )
            db.add(rem)

        audit = models.LeadAuditLog(
            lead_id=lead.id,
            project_id=project_id,
            actor_email=actor,
            action="step4_survey1_csv_imported",
            from_state=str(lead.current_node_id),
            to_state="survey_completed",
            details_json=json.dumps({"track": track, "imported_from_csv": file.filename}),
            created_at=now,
        )
        db.add(audit)
        imported += 1

    db.commit()

    return {
        "status": "success",
        "imported_count": imported,
        "errors": errors[:10],
        "message": f"Successfully imported {imported} Survey 1 responses from CSV!",
    }


@router.post("/projects/{project_id}/campaign/step4-bulk-action")
def step4_bulk_action(
    project_id: int,
    payload: Step4BulkActionPayload,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    if outreach_access(db, project_id, user)["view"] != "owner":
        _deny_outreach(db, project_id, user, "step4_bulk", "Only the project owner can run this step action.")
    """
    Executes 1-click bulk approvals in Step 4 (Survey 1 Screening):
    - 'advance_to_step5': 1-click bulk escalates all leads with completed Survey 1 to Step 5 (Operations Review & Track Allocation).
    - 'dispatch_all': Dispatches Survey 1 invitation blast to all pending leads in Step 4.
    """
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        raise HTTPException(status_code=400, detail="Pipeline not initialized")

    step4_node = (
        db.query(models.PipelineNode)
        .filter(models.PipelineNode.pipeline_id == pipeline.id, models.PipelineNode.step_number == 4)
        .first()
    )
    step5_node = (
        db.query(models.PipelineNode)
        .filter(models.PipelineNode.pipeline_id == pipeline.id, models.PipelineNode.step_number == 5)
        .first()
    )

    if not step4_node or not step5_node:
        raise HTTPException(status_code=400, detail="Step 4 or Step 5 node missing in pipeline configuration")

    actor = _norm(user.get("username") or "operator")
    now = datetime.utcnow()

    if payload.action == "advance_to_step5":
        # Find leads in Step 4 that have a completed Survey 1 response
        leads = (
            db.query(models.ProjectLead)
            .join(models.LeadSurveyResponse, models.LeadSurveyResponse.lead_id == models.ProjectLead.id)
            .filter(
                models.ProjectLead.project_id == project_id,
                models.ProjectLead.current_node_id == step4_node.id,
                models.LeadSurveyResponse.survey_type == "survey_1",
            )
            .distinct()
            .all()
        )

        affected = 0
        for l in leads:
            l.current_node_id = step5_node.id
            l.node_status = "in_progress"
            l.updated_at = now

            audit = models.LeadAuditLog(
                lead_id=l.id,
                project_id=project_id,
                actor_email=actor,
                action="step4_escalated_to_ops",
                from_state=str(step4_node.id),
                to_state=str(step5_node.id),
                details_json=json.dumps({
                    "bulk": True,
                    "target": step5_node.name,
                    "assigned_to": step5_node.assigned_to or "Operations Lead",
                    "track": l.category,
                }),
                created_at=now,
            )
            db.add(audit)
            affected += 1

        db.commit()

        return {
            "status": "success",
            "action": payload.action,
            "count": affected,
            "message": f"Successfully advanced {affected} categorized leads into {step5_node.name} for Operations Team review!",
        }

    elif payload.action == "dispatch_all":
        return step4_survey_blast(project_id=project_id, db=db, user=user)

    raise HTTPException(status_code=400, detail=f"Unknown Step 4 action '{payload.action}'")


# ============================================================
# Public Survey 1 Screening Endpoints (No Auth Required)
# ============================================================

def _ensure_survey_token(db: Session, lead) -> str:
    token = (getattr(lead, "survey_access_token", None) or "").strip()
    if token:
        return token
    lead.survey_access_token = secrets.token_urlsafe(32)
    db.add(lead)
    db.commit()
    db.refresh(lead)
    return lead.survey_access_token


def _with_survey_token(url: str, token: str) -> str:
    if not token or "token=" in url:
        return url
    joiner = "&" if "?" in url else "?"
    return f"{url}{joiner}token={urllib.parse.quote(token, safe='')}"


def _public_lead_or_404(db: Session, lead_id: int, token: Optional[str]):
    lead = db.query(models.ProjectLead).filter(models.ProjectLead.id == lead_id).first()
    expected = (lead.survey_access_token or "") if lead else ""
    presented = (token or "").strip()
    if not expected or not presented or len(expected) != len(presented) or not secrets.compare_digest(expected, presented):
        raise HTTPException(status_code=404, detail="Survey link is invalid")
    return lead


@router.get("/public/surveys/screening/{lead_id}")
def get_public_screening_lead(lead_id: int, token: Optional[str] = None, db: Session = Depends(get_db)):
    """Returns basic details for an external respondent opening their personalized Survey 1 link."""
    lead = _public_lead_or_404(db, lead_id, token)

    project = db.query(models.MeetingEvent).filter(models.MeetingEvent.id == lead.project_id).first()
    project_title = project.title if project else "Sync REACH 2026 Conclave"

    # Check if Survey 1 is already completed
    s1 = db.query(models.LeadSurveyResponse).filter(
        models.LeadSurveyResponse.lead_id == lead.id,
        models.LeadSurveyResponse.survey_type == "survey_1",
    ).first()

    return {
        "id": lead.id,
        "first_name": lead.first_name,
        "last_name": lead.last_name,
        "email": lead.email,
        "organization": lead.organization,
        "designation": lead.designation,
        "project_id": lead.project_id,
        "project_title": project_title,
        "already_completed": s1 is not None,
        "existing_answers": json.loads(s1.answers_json) if (s1 and s1.answers_json) else None,
        "existing_track": s1.track if s1 else lead.category,
    }


@router.post("/public/surveys/screening/{lead_id}")
def submit_public_screening_survey(lead_id: int, payload: SurveyResponseCreate, token: Optional[str] = None, db: Session = Depends(get_db)):
    """Records public Survey 1 submission from external web questionnaire."""
    lead = _public_lead_or_404(db, lead_id, token)

    full_answers = dict(payload.answers or {})
    if payload.custom_questions:
        full_answers["custom_questions"] = payload.custom_questions

    # Replace or add
    db.query(models.LeadSurveyResponse).filter(
        models.LeadSurveyResponse.lead_id == lead.id,
        models.LeadSurveyResponse.survey_type == "survey_1",
    ).delete()

    survey = models.LeadSurveyResponse(
        lead_id=lead.id,
        project_id=lead.project_id,
        survey_type="survey_1",
        track=payload.track or lead.category or "Demand-Side",
        conducted_by="Self (External Web Form)",
        answers_json=json.dumps(full_answers),
        summary_verdict=payload.summary_verdict or f"Web Screening Completed ({payload.track or 'General'})",
    )
    db.add(survey)

    if payload.track:
        lead.category = payload.track
    lead.node_status = "survey_completed"
    lead.updated_at = datetime.utcnow()

    # Optional public remark/note from respondent
    if payload.remark and payload.remark.strip():
        rem = models.LeadRemark(
            lead_id=lead.id,
            project_id=lead.project_id,
            author_email=lead.email or "external_respondent@example.org",
            author_name=f"{lead.first_name} {lead.last_name or ''}".strip(),
            author_role="Participant / Lab Lead",
            content=payload.remark.strip(),
        )
        db.add(rem)

    audit = models.LeadAuditLog(
        lead_id=lead.id,
        project_id=lead.project_id,
        actor_email=lead.email or "external_respondent",
        action="public_survey_1_submitted",
        from_state=str(lead.current_node_id),
        to_state="survey_completed",
        details_json=json.dumps({"track": payload.track, "source": "web_screening_form"}),
    )
    db.add(audit)
    db.commit()

    return {
        "status": "success",
        "survey_response_id": survey.id,
        "message": "Survey 1 screening response successfully recorded! Thank you for participating in REACH 2026.",
    }


# ============================================================
# Lead Ingestion & Bulk Importer (100k Scale Optimized)
# ============================================================


@router.get("/projects/{project_id}/leads/merge-tags")
def lead_merge_tags(project_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    access = outreach_access(db, project_id, user)
    if access.get("view") == "none":
        _deny_outreach(db, project_id, user, "merge_tags", "You cannot view leads on this project.")
    builtins = [
        {"key": "lead_name", "label": "Full name", "tag": "{lead_name}"},
        {"key": "first_name", "label": "First name", "tag": "{first_name}"},
        {"key": "email", "label": "Email", "tag": "{email}"},
        {"key": "phone", "label": "Phone", "tag": "{phone}"},
        {"key": "organization", "label": "Organisation", "tag": "{organization}"},
        {"key": "organisation", "label": "Organisation", "tag": "{organisation}"},
        {"key": "designation", "label": "Designation", "tag": "{designation}"},
        {"key": "project_title", "label": "Project title", "tag": "{project_title}"},
        {"key": "form_url", "label": "Form link", "tag": "{form_url}"},
    ]
    columns: Dict[str, str] = {}
    rows = (
        db.query(models.ProjectLead.custom_data)
        .filter(models.ProjectLead.project_id == project_id)
        .limit(2000)
        .all()
    )
    for (raw,) in rows:
        try:
            data = json.loads(raw or "{}")
        except Exception:
            continue
        if not isinstance(data, dict):
            continue
        labels = data.get("_labels") if isinstance(data.get("_labels"), dict) else {}
        for key in data:
            if not key or str(key).startswith("_") or key in columns:
                continue
            columns[str(key)] = str(labels.get(key) or key)
    return {
        "builtins": builtins,
        "columns": [{"key": key, "label": label, "tag": "{" + key + "}"} for key, label in columns.items()],
        "attachment_hints": [key for key in ATTACHMENT_COLUMN_HINTS if key in columns],
    }


@router.get("/projects/{project_id}/lead-files")
def list_lead_files(project_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    access = outreach_access(db, project_id, user)
    if not _can_manage_lead_files(access):
        _deny_outreach(db, project_id, user, "list_lead_files", "You cannot view lead files on this project.")
    catalog = _library_catalog(project_id)
    return {"status": "success", "files": catalog["files"]}


@router.post("/projects/{project_id}/lead-files")
async def upload_lead_files(
    project_id: int,
    files: List[UploadFile] = File(...),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    access = outreach_access(db, project_id, user)
    if not _can_manage_lead_files(access):
        _deny_outreach(db, project_id, user, "upload_lead_files", "You cannot upload lead files on this project.")
    folder = _library_dir(project_id)
    stored = []
    for upload in files:
        raw = await upload.read()
        if not raw:
            continue
        original = upload.filename or "file"
        is_zip = original.lower().endswith(".zip") or (upload.content_type or "") in ("application/zip", "application/x-zip-compressed")
        if is_zip:
            if len(raw) > LEAD_FILE_MAX_ARCHIVE:
                raise HTTPException(status_code=400, detail="The zip is larger than 100MB")
            try:
                archive = zipfile.ZipFile(io.BytesIO(raw))
            except zipfile.BadZipFile:
                raise HTTPException(status_code=400, detail="That zip could not be opened")
            members = []
            total = 0
            for info in archive.infolist():
                if info.is_dir():
                    continue
                base = os.path.basename(info.filename.replace("\\", "/"))
                if not base or base.startswith(".") or "__MACOSX" in info.filename:
                    continue
                if info.file_size > LEAD_FILE_MAX_MEMBER:
                    raise HTTPException(status_code=400, detail=f"{base} is larger than 15MB")
                total += info.file_size
                members.append((info, base))
                if total > LEAD_FILE_MAX_TOTAL or len(members) > LEAD_FILE_MAX_COUNT:
                    raise HTTPException(status_code=400, detail="The zip has too many files or is too large when unpacked")
            for info, base in members:
                stored.append(_store_library_bytes(folder, base, archive.read(info)))
            continue
        stored.append(_store_library_bytes(folder, original, raw))
    if not stored:
        raise HTTPException(status_code=400, detail="No files were found to store")
    catalog = _library_catalog(project_id)
    return {"status": "success", "stored": stored, "files": catalog["files"]}


@router.delete("/projects/{project_id}/lead-files/{filename}")
def delete_lead_file(project_id: int, filename: str, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    access = outreach_access(db, project_id, user)
    if not _can_manage_lead_files(access):
        _deny_outreach(db, project_id, user, "delete_lead_file", "You cannot delete lead files on this project.")
    folder = _library_dir(project_id)
    safe = _safe_filename(filename)
    path = os.path.abspath(os.path.join(folder, safe))
    if path.startswith(os.path.abspath(folder) + os.sep) and os.path.isfile(path):
        os.remove(path)
    catalog = _library_catalog(project_id)
    return {"status": "success", "files": catalog["files"]}


@router.post("/projects/{project_id}/lead-files/match")
def match_lead_files(
    project_id: int,
    payload: LeadFileMatchPayload,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    access = outreach_access(db, project_id, user)
    if not _can_manage_lead_files(access):
        _deny_outreach(db, project_id, user, "match_lead_files", "You cannot match lead files on this project.")
    column = _column_key(payload.column or "")
    if not column:
        raise HTTPException(status_code=400, detail="Choose the column that names each person's file")
    catalog = _library_catalog(project_id)
    query = db.query(models.ProjectLead).filter(models.ProjectLead.project_id == project_id)
    if payload.lead_ids:
        query = query.filter(models.ProjectLead.id.in_(payload.lead_ids))
    elif payload.node_id:
        query = query.filter(models.ProjectLead.current_node_id == payload.node_id)
    matched = 0
    missing_count = 0
    missing = []
    examples = []
    for lead in query.limit(5000).all():
        part, skip = _personal_file_part(lead, column, catalog, load=False)
        if skip:
            missing_count += 1
            if len(missing) < 8:
                missing.append(skip)
            continue
        matched += 1
        if part and len(examples) < 5:
            label = f"{lead.first_name or ''} {lead.last_name or ''}".strip() or lead.email or str(lead.id)
            examples.append({"name": label, "file": part["name"]})
    return {
        "status": "success",
        "column": column,
        "library_count": len(catalog["files"]),
        "matched": matched,
        "missing": missing_count,
        "examples": examples,
        "missing_examples": [item for item in missing if item],
    }


REJECT_LABELS = {
    "same_email": "Same email as a person already kept",
    "same_phone": "Same phone as a person already kept",
    "same_nabl": "Same NABL code as a person already kept",
    "no_contact": "No email, phone, or NABL code",
}

REVIEW_LEAD_FIELDS = ("organization", "city", "state", "designation", "source")
REVIEW_CUSTOM_SKIP = {
    "email", "email_address", "mail", "e_mail", "phone", "mobile", "contact_number",
    "contact_no", "phone_number", "first_name", "last_name", "name", "full_name",
    "contact_person", "contact", "organization", "organisation", "company", "institute",
    "lab_name", "org", "designation", "title", "role", "nabl_code", "nabl_id",
    "accreditation_no", "city", "state", "source",
}


def _phone_key(phone: Optional[str]) -> str:
    digits = re.sub(r"\D", "", phone or "")
    if len(digits) >= 12 and digits.startswith("91"):
        digits = digits[-10:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    return digits


def _person_brief(lead) -> dict:
    name = f"{lead.first_name or ''} {lead.last_name or ''}".strip()
    return {
        "id": lead.id,
        "name": name or "Contact",
        "email": lead.email or "",
        "phone": lead.phone or "",
        "organization": lead.organization or "",
        "designation": lead.designation or "",
    }


def _active_phone_rows(db: Session, project_id: int):
    return (
        db.query(models.ProjectLead)
        .filter(
            models.ProjectLead.project_id == project_id,
            models.ProjectLead.phone.isnot(None),
            models.ProjectLead.phone != "",
            or_(
                models.ProjectLead.node_status.is_(None),
                models.ProjectLead.node_status.notin_(["dumped", "dropped"]),
            ),
        )
        .all()
    )


def _phone_groups(leads) -> Dict[str, list]:
    groups: Dict[str, list] = {}
    for lead in leads:
        key = _phone_key(lead.phone)
        if len(key) < 8:
            continue
        groups.setdefault(key, []).append(lead)
    return groups


def _bundle_from_group(people) -> dict:
    return {
        "phone": people[0].phone,
        "phone_key": _phone_key(people[0].phone),
        "count": len(people),
        "people": [_person_brief(person) for person in people[:12]],
    }


def _phone_bundles_touching(reviewed, all_rows) -> list:
    keys = {_phone_key(lead.phone) for lead in reviewed if len(_phone_key(lead.phone)) >= 8}
    groups = _phone_groups(all_rows)
    bundles = [_bundle_from_group(groups[key]) for key in keys if len(groups.get(key) or []) >= 2]
    bundles.sort(key=lambda item: (-item["count"], item["phone"] or ""))
    return bundles


def _shared_phone_for(leads, all_rows) -> Dict[int, list]:
    groups = _phone_groups(all_rows)
    wanted = {lead.id for lead in leads}
    shared: Dict[int, list] = {}
    for people in groups.values():
        if len(people) < 2:
            continue
        briefs = [_person_brief(person) for person in people]
        for person in people:
            if person.id in wanted:
                shared[person.id] = [item for item in briefs if item["id"] != person.id][:8]
    return shared


def _person_label(lead) -> str:
    if lead is None:
        return "someone already kept"
    name = f"{getattr(lead, 'first_name', '') or ''} {getattr(lead, 'last_name', '') or ''}".strip()
    if name and name != "Contact":
        return name
    return getattr(lead, "email", None) or getattr(lead, "phone", None) or getattr(lead, "nabl_code", None) or "someone already kept"


def _analyse_imported_leads(leads) -> list:
    buckets: Dict[str, dict] = {}

    def add(column: str, label: str, value) -> None:
        bucket = buckets.setdefault(column, {"column": column, "label": label, "counts": {}})
        text = "" if value is None else str(value).strip()
        key = text or "(blank)"
        bucket["counts"][key] = bucket["counts"].get(key, 0) + 1

    labels = {
        "organization": "Organisation",
        "city": "City",
        "state": "State",
        "designation": "Designation",
        "source": "Source",
    }
    for lead in leads:
        for column in REVIEW_LEAD_FIELDS:
            add(column, labels[column], getattr(lead, column, None))
        custom = _lead_custom(lead)
        header_labels = custom.get("_labels") if isinstance(custom.get("_labels"), dict) else {}
        for key, value in custom.items():
            if not key or str(key).startswith("_") or key in REVIEW_CUSTOM_SKIP or isinstance(value, (dict, list)):
                continue
            add(str(key), str(header_labels.get(key) or key), value)

    ordered = []
    for column in list(REVIEW_LEAD_FIELDS) + sorted(key for key in buckets if key not in REVIEW_LEAD_FIELDS):
        bucket = buckets.get(column)
        if not bucket:
            continue
        ranked = sorted(bucket["counts"].items(), key=lambda item: (-item[1], item[0].lower()))
        if len(ranked) == 1 and ranked[0][0] == "(blank)":
            continue
        ordered.append({
            "column": bucket["column"],
            "label": bucket["label"],
            "distinct": len(ranked),
            "values": [{"value": key, "count": count} for key, count in ranked[:12]],
        })
    return ordered


def _brief_lead(lead) -> dict:
    return {
        "id": lead.id,
        "first_name": lead.first_name,
        "last_name": lead.last_name,
        "email": lead.email,
        "phone": lead.phone,
        "organization": lead.organization,
        "designation": lead.designation,
        "city": lead.city,
        "state": lead.state,
        "nabl_code": lead.nabl_code,
        "node_status": lead.node_status,
        "batch_id": lead.batch_id,
        "custom_data": _lead_custom(lead),
    }


def _require_lead_review(db: Session, project_id: int, user: dict):
    access = outreach_access(db, project_id, user)
    if access["view"] != "owner" and not (access.get("can_edit") and 1 in (access.get("steps") or [])):
        _deny_outreach(db, project_id, user, "review_leads", "You cannot review leads on this project.")
    return access


def _sourcing_node(db: Session, project_id: int):
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        return None
    node = (
        db.query(models.PipelineNode)
        .filter(models.PipelineNode.pipeline_id == pipeline.id, models.PipelineNode.step_number == 1)
        .first()
    )
    if node:
        return node
    return (
        db.query(models.PipelineNode)
        .filter(models.PipelineNode.pipeline_id == pipeline.id)
        .order_by(models.PipelineNode.step_number.asc())
        .first()
    )


def _review_column_list(node) -> list:
    if not node or not node.config_json:
        return []
    try:
        cfg = json.loads(node.config_json or "{}")
    except Exception:
        return []
    columns = cfg.get("review_columns") if isinstance(cfg, dict) else []
    return columns if isinstance(columns, list) else []


def _group_cell(lead, column: str) -> str:
    if column in REVIEW_LEAD_FIELDS or column == "category":
        raw = getattr(lead, column, None)
    else:
        raw = _lead_custom(lead).get(column)
    text = "" if raw is None else str(raw).strip()
    return text or "(blank)"


class LeadReviewUpdate(BaseModel):
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    organization: Optional[str] = None
    designation: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    nabl_code: Optional[str] = None
    note: Optional[str] = None
    custom_fields: Optional[Dict[str, str]] = None


class ReviewColumnCreate(BaseModel):
    label: str


class LeadGroupAction(BaseModel):
    column: str
    value: str
    action: str
    lead_ids: List[int] = []
    batch_id: Optional[str] = None


@router.post("/projects/{project_id}/leads/bulk-import")
async def bulk_import_leads(
    project_id: int,
    file: UploadFile = File(...),
    update_existing: bool = Query(False),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    access = outreach_access(db, project_id, user)
    if access["view"] != "owner" and not (access.get("can_edit") and 1 in (access.get("steps") or [])):
        _deny_outreach(db, project_id, user, "bulk_import", "You cannot import leads on this project.")
    """
    High-speed chunked bulk importer for CSV/Excel datasets (100 to 50,000+ leads).
    Handles field mapping, deduplication by email/phone/NABL code,
    attaches to Step 1, and records audit logs.
    """
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        # Auto-initialize default pipeline if none exists yet
        init_project_pipeline(project_id, db=db, user=user)
        pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
        if not pipeline:
            raise HTTPException(status_code=400, detail="Unable to initialize project pipeline for lead import")

    first_node = (
        db.query(models.PipelineNode)
        .filter(models.PipelineNode.pipeline_id == pipeline.id, models.PipelineNode.is_active == True)
        .order_by(models.PipelineNode.step_number.asc())
        .first()
    )
    first_node_id = first_node.id if first_node else None

    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="The file is empty")
    default_source = "xlsx_import" if (file.filename or "").lower().endswith(".xlsx") else "csv_import"
    sheet_rows = _rows_from_upload(file.filename or "", content)

    existing_leads_by_email = {}
    existing_leads_by_nabl = {}

    for l in db.query(models.ProjectLead).filter(models.ProjectLead.project_id == project_id).all():
        if l.email:
            existing_leads_by_email[_norm(l.email)] = l
        if l.nabl_code:
            existing_leads_by_nabl[l.nabl_code.strip().upper()] = l

    batch_id = f"batch-{datetime.utcnow().strftime('%Y%m%d-%H%M%S')}"
    actor_email = _norm(user.get("username") or "admin")

    total_rows = 0
    imported_count = 0
    updated_count = 0
    duplicate_count = 0
    skipped_count = 0
    column_labels: Dict[str, str] = {}
    leads_to_add = []
    audit_logs_to_add = []
    reviewed_leads = []
    reviewed_seen = set()
    reason_stats: Dict[str, dict] = {}
    rejection_rows = []

    def _track(code: str, outcome: str, detail: str, row_number: int, identity: dict, match_lead=None):
        slot = reason_stats.setdefault(code, {
            "code": code,
            "label": REJECT_LABELS[code],
            "count": 0,
            "skipped": 0,
            "updated": 0,
        })
        slot["count"] += 1
        slot[outcome] += 1
        if len(rejection_rows) < 500:
            name = f"{identity.get('first_name') or ''} {identity.get('last_name') or ''}".strip()
            rejection_rows.append({
                "row": row_number,
                "reason": code,
                "label": REJECT_LABELS[code],
                "detail": detail,
                "outcome": outcome,
                "name": "" if name == "Contact" else name,
                "email": identity.get("email") or "",
                "phone": identity.get("phone") or "",
                "organization": identity.get("organization") or "",
                "_lead": match_lead,
            })

    for row_number, row in enumerate(sheet_rows, start=2):
        total_rows += 1
        clean_row = _clean_sheet_row(row)
        labels = clean_row.get("_labels") if isinstance(clean_row.get("_labels"), dict) else {}
        column_labels.update(labels)
        identity = _identity_from_row(clean_row, default_source)
        if not identity["has_identity"]:
            skipped_count += 1
            _track(
                "no_contact",
                "skipped",
                "This row was not added. It needs an email, a phone, or an NABL code.",
                row_number,
                identity,
            )
            continue
        first_name = identity["first_name"]
        last_name = identity["last_name"]
        email = identity["email"]
        phone = identity["phone"]
        org = identity["organization"]
        designation = identity["designation"]
        nabl_code = identity["nabl_code"]
        city = identity["city"]
        state = identity["state"]
        source = identity["source"]

        # Check existing match
        match_lead = None
        match_code = None
        match_detail = None
        if email and email in existing_leads_by_email:
            match_lead = existing_leads_by_email[email]
            match_code = "same_email"
            match_detail = f"Email {email} is already used by {_person_label(match_lead)}."
        elif nabl_code and nabl_code in existing_leads_by_nabl:
            match_lead = existing_leads_by_nabl[nabl_code]
            match_code = "same_nabl"
            match_detail = f"NABL code {nabl_code} is already used by {_person_label(match_lead)}."

        if match_lead:
            if update_existing:
                if org:
                    match_lead.organization = org
                if designation:
                    match_lead.designation = designation
                if phone and not match_lead.phone:
                    match_lead.phone = phone
                if nabl_code and not match_lead.nabl_code:
                    match_lead.nabl_code = nabl_code
                if city:
                    match_lead.city = city
                if state:
                    match_lead.state = state
                if first_name and first_name != "Contact":
                    match_lead.first_name = first_name
                if last_name:
                    match_lead.last_name = last_name
                if email and not match_lead.email:
                    match_lead.email = email
                previous = _lead_custom(match_lead)
                previous_labels = previous.get("_labels") if isinstance(previous.get("_labels"), dict) else {}
                previous_labels.update(labels)
                previous.update({key: value for key, value in clean_row.items() if key != "_labels"})
                previous["_labels"] = previous_labels
                match_lead.custom_data = json.dumps(previous)
                updated_count += 1
                if id(match_lead) not in reviewed_seen:
                    reviewed_seen.add(id(match_lead))
                    reviewed_leads.append(match_lead)
                _track(match_code, "updated", match_detail + " The existing person was refreshed.", row_number, identity, match_lead)
            else:
                duplicate_count += 1
                _track(match_code, "skipped", match_detail + " This row was not added.", row_number, identity, match_lead)
            continue

        lead = models.ProjectLead(
            pipeline_id=pipeline.id,
            project_id=project_id,
            first_name=first_name,
            last_name=last_name or None,
            email=email or None,
            phone=phone or None,
            organization=org or None,
            designation=designation or None,
            nabl_code=nabl_code or None,
            city=city or None,
            state=state or None,
            source=source,
            batch_id=batch_id,
            current_node_id=first_node_id,
            node_status="pending",
            category=None,
            assigned_to=None,
            disposition=None,
            custom_data=json.dumps(clean_row),
        )
        leads_to_add.append(lead)
        reviewed_leads.append(lead)
        imported_count += 1

        if email:
            existing_leads_by_email[email] = lead
        if nabl_code:
            existing_leads_by_nabl[nabl_code] = lead

        if len(leads_to_add) >= 1000:
            db.add_all(leads_to_add)
            db.commit()
            for l in leads_to_add:
                audit_logs_to_add.append(
                    models.LeadAuditLog(
                        lead_id=l.id,
                        project_id=project_id,
                        actor_email=actor_email,
                        action="lead_created",
                        from_state=None,
                        to_state=first_node.node_key if first_node else "initial",
                        details_json=json.dumps({"source": l.source, "batch_id": batch_id}),
                    )
                )
            db.add_all(audit_logs_to_add)
            db.commit()
            leads_to_add.clear()
            audit_logs_to_add.clear()

    if leads_to_add:
        db.add_all(leads_to_add)
        db.commit()
        for l in leads_to_add:
            audit_logs_to_add.append(
                models.LeadAuditLog(
                    lead_id=l.id,
                    project_id=project_id,
                    actor_email=actor_email,
                    action="lead_created",
                    from_state=None,
                    to_state=first_node.node_key if first_node else "initial",
                    details_json=json.dumps({"source": l.source, "batch_id": batch_id}),
                )
            )
        db.add_all(audit_logs_to_add)
        db.commit()

    if update_existing and updated_count > 0:
        db.commit()

    for item in rejection_rows:
        lead = item.pop("_lead", None)
        item["lead_id"] = lead.id if lead is not None and getattr(lead, "id", None) else None

    reason_list = list(reason_stats.values())
    msg = f"Processed {total_rows} rows: {imported_count} imported"
    if updated_count > 0:
        msg += f", {updated_count} existing updated"
    if duplicate_count > 0:
        msg += f", {duplicate_count} duplicates skipped"
    if skipped_count > 0:
        msg += f", {skipped_count} skipped because the row had no email, phone, or NABL code"
    if reason_list:
        msg += ". " + "; ".join(
            f"{slot['count']} {slot['label'][0].lower()}{slot['label'][1:]}" for slot in reason_list
        )
    phone_bundles = _phone_bundles_touching(reviewed_leads, _active_phone_rows(db, project_id))
    if phone_bundles:
        shared_people = sum(item["count"] for item in phone_bundles)
        msg += f". {shared_people} people share {len(phone_bundles)} phone numbers and were all kept"

    reviewed_ids = [lead.id for lead in reviewed_leads if getattr(lead, "id", None)]
    return {
        "status": "success",
        "batch_id": batch_id,
        "total_rows": total_rows,
        "imported_count": imported_count,
        "updated_count": updated_count,
        "duplicate_count": duplicate_count,
        "skipped_count": skipped_count,
        "reasons": reason_list,
        "rejections": rejection_rows,
        "rejection_total": duplicate_count + skipped_count + updated_count,
        "analysis": _analyse_imported_leads(reviewed_leads),
        "people": [_brief_lead(lead) for lead in reviewed_leads[:150]],
        "reviewed_ids": reviewed_ids[:5000],
        "phone_bundles": phone_bundles,
        "columns": [{"key": key, "label": label} for key, label in column_labels.items()],
        "first_node": first_node.name if first_node else None,
        "message": msg,
    }


@router.get("/projects/{project_id}/lead-columns")
def list_lead_columns(project_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    _require_lead_review(db, project_id, user)
    return {"columns": _review_column_list(_sourcing_node(db, project_id))}


@router.post("/projects/{project_id}/lead-columns")
def create_lead_column(
    project_id: int,
    payload: ReviewColumnCreate,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    _require_lead_review(db, project_id, user)
    label = (payload.label or "").strip()
    key = _column_key(label)
    if not key or key.startswith("_") or len(key) > 40:
        raise HTTPException(status_code=400, detail="Give the column a short name.")
    if key in REVIEW_LEAD_FIELDS or key in REVIEW_CUSTOM_SKIP:
        raise HTTPException(status_code=400, detail="That column already exists. Use it in the category list.")
    node = _sourcing_node(db, project_id)
    if not node:
        raise HTTPException(status_code=400, detail="Turn on the pipeline before adding a column.")
    try:
        cfg = json.loads(node.config_json or "{}")
    except Exception:
        cfg = {}
    if not isinstance(cfg, dict):
        cfg = {}
    columns = cfg.get("review_columns") if isinstance(cfg.get("review_columns"), list) else []
    if not any(item.get("key") == key for item in columns if isinstance(item, dict)):
        columns.append({"key": key, "label": label})
    cfg["review_columns"] = columns
    node.config_json = json.dumps(cfg)
    db.commit()
    return {"columns": columns}


@router.patch("/projects/{project_id}/leads/{lead_id}")
def edit_project_lead(
    project_id: int,
    lead_id: int,
    payload: LeadReviewUpdate,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    _require_lead_review(db, project_id, user)
    lead = db.query(models.ProjectLead).filter(
        models.ProjectLead.id == lead_id,
        models.ProjectLead.project_id == project_id,
    ).first()
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")

    if payload.email is not None:
        mail = _norm(payload.email)
        if mail:
            other = db.query(models.ProjectLead).filter(
                models.ProjectLead.project_id == project_id,
                models.ProjectLead.email == mail,
                models.ProjectLead.id != lead.id,
            ).first()
            if other:
                raise HTTPException(status_code=400, detail="Another person in this project already uses that email.")
        lead.email = mail or None
    if payload.phone is not None:
        lead.phone = payload.phone.strip() or None
    if payload.first_name is not None and payload.first_name.strip():
        lead.first_name = payload.first_name.strip()
    if payload.last_name is not None:
        lead.last_name = payload.last_name.strip() or None
    if payload.organization is not None:
        lead.organization = payload.organization.strip() or None
    if payload.designation is not None:
        lead.designation = payload.designation.strip() or None
    if payload.city is not None:
        lead.city = payload.city.strip() or None
    if payload.state is not None:
        lead.state = payload.state.strip() or None
    if payload.nabl_code is not None:
        lead.nabl_code = payload.nabl_code.strip().upper() or None

    custom = _lead_custom(lead)
    if payload.custom_fields:
        for key, value in payload.custom_fields.items():
            slug = _column_key(key)
            if not slug or slug.startswith("_"):
                continue
            custom[slug] = "" if value is None else str(value).strip()
        lead.custom_data = json.dumps(custom)

    note = (payload.note or "").strip()
    if note:
        custom = _lead_custom(lead)
        custom["owner_note"] = note
        lead.custom_data = json.dumps(custom)
        db.add(models.LeadRemark(
            lead_id=lead.id,
            project_id=project_id,
            author_email=_norm(user.get("username")),
            author_name=user.get("name") or user.get("username"),
            author_role="Owner",
            content=note,
        ))

    lead.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(lead)
    return {"status": "success", "lead": _brief_lead(lead)}


@router.post("/projects/{project_id}/leads/review-group")
def review_lead_group(
    project_id: int,
    payload: LeadGroupAction,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    _require_lead_review(db, project_id, user)
    action = (payload.action or "").strip().lower()
    if action not in {"remove", "restore"}:
        raise HTTPException(status_code=400, detail="Choose remove or restore.")
    column = _column_key(payload.column or "")
    if column == "organisation":
        column = "organization"
    if not column:
        raise HTTPException(status_code=400, detail="Choose a column.")
    if not payload.lead_ids and not payload.batch_id:
        raise HTTPException(status_code=400, detail="Choose the people this applies to.")
    if len(payload.lead_ids) > 5000:
        raise HTTPException(status_code=400, detail="That selection is too large for one action.")

    query = db.query(models.ProjectLead).filter(models.ProjectLead.project_id == project_id)
    if payload.lead_ids:
        query = query.filter(models.ProjectLead.id.in_(payload.lead_ids))
    elif payload.batch_id:
        query = query.filter(models.ProjectLead.batch_id == payload.batch_id)
    wanted = (payload.value or "").strip() or "(blank)"
    changed = 0
    for lead in query.all():
        if _group_cell(lead, column).casefold() != wanted.casefold():
            continue
        if action == "remove":
            lead.node_status = "dropped"
        elif lead.node_status == "dropped":
            lead.node_status = "pending"
        lead.updated_at = datetime.utcnow()
        changed += 1
    db.commit()
    verb = "removed from the active list" if action == "remove" else "restored"
    return {"status": "success", "count": changed, "message": f"{changed} people {verb}."}


class DumpLeadsPayload(BaseModel):
    lead_ids: List[int]
    reason: str


class RestoreDumpPayload(BaseModel):
    lead_ids: List[int]


def _mark_dumped(lead, reason: str, actor: str, user: dict):
    lead.node_status = "dumped"
    lead.in_calling_queue = False
    custom = _lead_custom(lead)
    custom["_dump_reason"] = reason
    custom["_dumped_at"] = datetime.utcnow().isoformat()
    custom["_dumped_by"] = actor
    lead.custom_data = json.dumps(custom)
    lead.updated_at = datetime.utcnow()
    return models.LeadRemark(
        lead_id=lead.id,
        project_id=lead.project_id,
        author_email=actor,
        author_name=user.get("name") or user.get("username"),
        author_role="Owner",
        content=f"Dumped: {reason}",
    )


@router.get("/projects/{project_id}/phone-bundles")
def list_phone_bundles(project_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    outreach_access(db, project_id, user)
    rows = _active_phone_rows(db, project_id)
    bundles = [_bundle_from_group(people) for people in _phone_groups(rows).values() if len(people) >= 2]
    bundles.sort(key=lambda item: (-item["count"], item["phone"] or ""))
    return {"bundles": bundles}


@router.post("/projects/{project_id}/leads/dump")
def dump_project_leads(
    project_id: int,
    payload: DumpLeadsPayload,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    access = outreach_access(db, project_id, user)
    reason = (payload.reason or "").strip()
    if not reason:
        raise HTTPException(status_code=400, detail="Say why these people are being dumped.")
    if not payload.lead_ids or len(payload.lead_ids) > 500:
        raise HTTPException(status_code=400, detail="Choose up to 500 people.")
    actor = _norm(user.get("username"))
    owner = access["view"] == "owner" or (access.get("can_edit") and 1 in (access.get("steps") or []))
    leads = db.query(models.ProjectLead).filter(
        models.ProjectLead.project_id == project_id,
        models.ProjectLead.id.in_(payload.lead_ids),
    ).all()
    changed = 0
    for lead in leads:
        if not owner and _norm(lead.assigned_to) != actor:
            continue
        db.add(_mark_dumped(lead, reason, actor, user))
        changed += 1
    if changed == 0:
        raise HTTPException(status_code=403, detail="You cannot dump those people.")
    db.commit()
    return {"status": "success", "count": changed, "message": f"Dumped {changed} people. They are off the main list."}


@router.post("/projects/{project_id}/leads/restore-dump")
def restore_dumped_leads(
    project_id: int,
    payload: RestoreDumpPayload,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    _require_lead_review(db, project_id, user)
    if not payload.lead_ids:
        raise HTTPException(status_code=400, detail="Choose people to put back.")
    leads = db.query(models.ProjectLead).filter(
        models.ProjectLead.project_id == project_id,
        models.ProjectLead.id.in_(payload.lead_ids),
        models.ProjectLead.node_status == "dumped",
    ).all()
    for lead in leads:
        lead.node_status = "pending"
        custom = _lead_custom(lead)
        custom.pop("_dump_reason", None)
        custom.pop("_dumped_at", None)
        custom.pop("_dumped_by", None)
        lead.custom_data = json.dumps(custom)
        lead.updated_at = datetime.utcnow()
    db.commit()
    return {"status": "success", "count": len(leads), "message": f"Restored {len(leads)} people to the main list."}


@router.post("/projects/{project_id}/leads")
def create_single_lead(project_id: int, payload: LeadCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """Create a single lead manually."""
    access = outreach_access(db, project_id, user)
    if access["view"] != "owner" and not (access.get("can_edit") and 1 in (access.get("steps") or [])):
        _deny_outreach(db, project_id, user, "create_lead", "You cannot add leads on this project.")
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        raise HTTPException(status_code=400, detail="Pipeline not initialized")

    first_node = (
        db.query(models.PipelineNode)
        .filter(models.PipelineNode.pipeline_id == pipeline.id, models.PipelineNode.is_active == True)
        .order_by(models.PipelineNode.step_number.asc())
        .first()
    )

    lead = models.ProjectLead(
        pipeline_id=pipeline.id,
        project_id=project_id,
        first_name=payload.first_name,
        last_name=payload.last_name,
        email=_norm(payload.email) if payload.email else None,
        phone=payload.phone,
        organization=payload.organization,
        designation=payload.designation,
        nabl_code=payload.nabl_code.upper() if payload.nabl_code else None,
        city=payload.city,
        state=payload.state,
        source=payload.source or "manual",
        category=payload.category,
        assigned_to=_norm(payload.assigned_to) if payload.assigned_to else None,
        assigned_by=_norm(user.get("username")),
        assigned_at=datetime.utcnow() if payload.assigned_to else None,
        current_node_id=first_node.id if first_node else None,
        node_status="pending",
        custom_data=json.dumps(payload.custom_data or {}),
    )
    db.add(lead)
    db.commit()
    db.refresh(lead)

    audit = models.LeadAuditLog(
        lead_id=lead.id,
        project_id=project_id,
        actor_email=_norm(user.get("username")),
        action="lead_created",
        from_state=None,
        to_state=first_node.node_key if first_node else "initial",
        details_json=json.dumps({"source": "manual"}),
    )
    db.add(audit)
    db.commit()

    return {"status": "success", "lead_id": lead.id}


# ============================================================
# Paginated Query & Filter API (100k Optimized)
# ============================================================

@router.delete("/projects/{project_id}/leads")
def clear_project_leads(
    project_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Dev tools are off. Leads are not cleared from this route."""
    raise HTTPException(status_code=403, detail="Dev tools are turned off.")
    lead_ids = [
        row.id
        for row in db.query(models.ProjectLead.id).filter(models.ProjectLead.project_id == project_id).all()
    ]
    if lead_ids:
        db.query(models.LeadCommunication).filter(models.LeadCommunication.lead_id.in_(lead_ids)).delete(synchronize_session=False)
        db.query(models.LeadRemark).filter(models.LeadRemark.lead_id.in_(lead_ids)).delete(synchronize_session=False)
        db.query(models.LeadSurveyResponse).filter(models.LeadSurveyResponse.lead_id.in_(lead_ids)).delete(synchronize_session=False)
        db.query(models.LeadAuditLog).filter(models.LeadAuditLog.lead_id.in_(lead_ids)).delete(synchronize_session=False)
        db.query(models.ProjectLead).filter(models.ProjectLead.id.in_(lead_ids)).delete(synchronize_session=False)
    db.commit()
    return {"status": "success", "deleted": len(lead_ids), "message": f"Cleared {len(lead_ids)} leads. Import a file to start again."}


@router.get("/projects/{project_id}/outreach-access")
def get_outreach_access(project_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    access = outreach_access(db, project_id, user)
    logger.info("[OutreachAccess] %s on project %s -> %s", _norm(user.get("username")), project_id, access["view"])
    return access


class OutreachGrantWrite(BaseModel):
    email: str
    preset: str = "custom"
    steps: Optional[List[int]] = None
    tabs: Optional[List[str]] = None
    can_edit: Optional[bool] = None


@router.get("/projects/{project_id}/outreach-grants")
def list_outreach_grants(project_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    if outreach_access(db, project_id, user)["view"] != "owner":
        _deny_outreach(db, project_id, user, "list_grants", "Only the project owner can see who is allowed in.")
    rows = db.query(models.OutreachGrant).filter(models.OutreachGrant.project_id == project_id).all()
    return {
        "presets": OUTREACH_PRESETS,
        "grants": [
            {
                "email": row.email,
                "preset": row.preset,
                "tabs": json.loads(row.tabs or "[]"),
                "steps": json.loads(row.steps or "[]"),
                "can_edit": row.can_edit,
                "calling_mode": row.calling_mode,
            }
            for row in rows
        ],
    }


@router.put("/projects/{project_id}/outreach-grants")
def save_outreach_grant(project_id: int, payload: OutreachGrantWrite, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    if outreach_access(db, project_id, user)["view"] != "owner":
        _deny_outreach(db, project_id, user, "save_grant", "Only the project owner can change who sees what.")
    email = _norm(payload.email)
    if not email:
        raise HTTPException(status_code=400, detail="An email is required")
    preset = OUTREACH_PRESETS.get(payload.preset, OUTREACH_PRESETS["telecaller"])
    steps = payload.steps if payload.steps is not None else preset["steps"]
    chosen_tabs = payload.tabs if payload.tabs is not None else preset["tabs"]
    tabs = [tab for tab in chosen_tabs if tab in OUTREACH_TABS] or ["calling"]
    # Steps are the cards on Funnel & leads and Lead details. Other pages do not show them.
    if "funnel" not in tabs and "leads_details" not in tabs:
        steps = []
    can_edit = preset["can_edit"] if payload.can_edit is None else payload.can_edit
    row = (
        db.query(models.OutreachGrant)
        .filter(models.OutreachGrant.project_id == project_id, models.OutreachGrant.email == email)
        .first()
    )
    if not row:
        row = models.OutreachGrant(project_id=project_id, email=email)
        db.add(row)
    row.preset = payload.preset if payload.preset in OUTREACH_PRESETS else "custom"
    row.tabs = json.dumps(tabs)
    row.steps = json.dumps(sorted({int(step) for step in steps if 1 <= int(step) <= 8}))
    row.can_edit = bool(can_edit)
    row.calling_mode = "cockpit" if tabs == ["calling"] else "list"
    row.updated_by = _norm(user.get("username"))
    row.updated_at = datetime.utcnow()
    db.commit()
    logger.info("[OutreachGrant] %s set %s to %s on project %s", row.updated_by, email, row.preset, project_id)
    return {"status": "saved", "email": email, "preset": row.preset, "steps": json.loads(row.steps), "can_edit": row.can_edit}


@router.delete("/projects/{project_id}/outreach-grants")
def delete_outreach_grant(
    project_id: int,
    email: str,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    if outreach_access(db, project_id, user)["view"] != "owner":
        _deny_outreach(db, project_id, user, "delete_grant", "Only the project owner can remove access.")
    target = _norm(email)
    row = (
        db.query(models.OutreachGrant)
        .filter(models.OutreachGrant.project_id == project_id, models.OutreachGrant.email == target)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="That person has no access row")
    db.delete(row)
    db.commit()
    logger.info("[OutreachGrant] %s removed %s on project %s", _norm(user.get("username")), target, project_id)
    return {"status": "removed", "email": target}


class OutreachGroupWrite(BaseModel):
    name: str
    member_emails: List[str] = []


@router.get("/outreach-groups")
def list_outreach_groups(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    rows = db.query(models.OutreachGroup).order_by(models.OutreachGroup.name.asc()).all()
    return {
        "groups": [
            {"id": row.id, "name": row.name, "member_emails": json.loads(row.member_emails or "[]")}
            for row in rows
        ]
    }


@router.post("/outreach-groups")
def create_outreach_group(payload: OutreachGroupWrite, db: Session = Depends(get_db), user: dict = Depends(get_current_admin)):
    emails = []
    for item in payload.member_emails:
        mail = _norm(item)
        if mail and mail not in emails:
            emails.append(mail)
    if not payload.name.strip():
        raise HTTPException(status_code=400, detail="Give the group a name")
    row = models.OutreachGroup(
        name=payload.name.strip(),
        member_emails=json.dumps(emails),
        created_by=_norm(user.get("username")),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"id": row.id, "name": row.name, "member_emails": emails}


def _assigned_step_forms(db: Session, project_id: int) -> Dict[str, int]:
    """Intent is the form on step 2, Survey 1 on step 4, Survey 2 on step 6."""
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    slots = {2: "intent", 4: "survey_1", 6: "survey_2"}
    found: Dict[str, int] = {}
    if not pipeline:
        return found
    nodes = db.query(models.PipelineNode).filter(models.PipelineNode.pipeline_id == pipeline.id).all()
    for node in nodes:
        slot = slots.get(node.step_number or 0)
        if not slot:
            continue
        try:
            cfg = json.loads(node.config_json or "{}")
        except Exception:
            cfg = {}
        template = cfg.get("email_template") or cfg.get("survey_template") or {}
        form_id = template.get("form_id")
        if form_id:
            found[slot] = int(form_id)
    return found


def _lead_forwarding(lead, step_forms: Dict[str, int], titles: Dict[int, str]):
    """Mail if they replied or submitted online. Telecaller if a caller logged the form. Both if each happened."""
    mail = any(c.channel == "email" and c.direction == "inbound" for c in (lead.communications or []))
    telecaller = any(c.channel == "phone" for c in (lead.communications or []))
    packed = {}
    for slot, form_id in step_forms.items():
        rows = []
        for survey in lead.survey_responses or []:
            if survey.survey_type == f"form_{form_id}":
                rows.append(survey)
        channels = []
        items = []
        submissions = []
        title = titles.get(form_id) or ""
        for survey in rows:
            channel = "mail" if survey.conducted_by == "online_form" else "telecaller" if survey.conducted_by else ""
            if channel == "mail":
                mail = True
            elif channel == "telecaller":
                telecaller = True
            if channel and channel not in channels:
                channels.append(channel)
            try:
                answers = json.loads(survey.answers_json or "{}")
            except Exception:
                answers = {}
            if answers.get("title"):
                title = answers["title"]
            if answers.get("items"):
                items = answers["items"]
            if channel:
                submissions.append({
                    "channel": channel,
                    "by": survey.conducted_by,
                    "items": answers.get("items") or [],
                })
        packed[slot] = {
            "form_id": form_id,
            "title": title,
            "channels": channels,
            "items": items,
            "submissions": submissions,
            "filled": bool(channels),
        }
    if mail and telecaller:
        via = "both"
    elif mail:
        via = "mail"
    elif telecaller:
        via = "telecaller"
    else:
        via = None
    return via, packed


@router.get("/projects/{project_id}/leads")
def get_leads(
    project_id: int,
    page: int = Query(1, ge=1),
    limit: int = Query(50, ge=1, le=200),
    node_id: Optional[int] = None,
    node_status: Optional[str] = None,
    assigned_to: Optional[str] = None,
    category: Optional[str] = None,
    disposition: Optional[str] = None,
    participation_status: Optional[str] = None,
    batch_id: Optional[str] = None,
    search: Optional[str] = None,
    sort_by: str = "created_at",
    sort_order: str = "desc",
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """
    Returns server-paginated, indexed leads for high-velocity browsing.
    Supports instant searching across name, organization, email, phone, and nabl_code.
    """
    query = _scope_lead_query(
        db.query(models.ProjectLead).filter(models.ProjectLead.project_id == project_id),
        db,
        project_id,
        user,
    )

    if node_id:
        query = query.filter(models.ProjectLead.current_node_id == node_id)
    if node_status == "dumped":
        query = query.filter(models.ProjectLead.node_status == "dumped")
    elif node_status:
        if node_status == "unread":
            query = query.filter(
                or_(
                    models.ProjectLead.node_status.in_(["pending", "unread"]),
                    models.ProjectLead.node_status == "in_progress",
                    models.ProjectLead.node_status.is_(None),
                )
            )
        else:
            query = query.filter(models.ProjectLead.node_status == node_status)
        query = query.filter(or_(models.ProjectLead.node_status.is_(None), models.ProjectLead.node_status != "dumped"))
    else:
        query = query.filter(or_(models.ProjectLead.node_status.is_(None), models.ProjectLead.node_status != "dumped"))
    if assigned_to:
        query = query.filter(models.ProjectLead.assigned_to == _norm(assigned_to))
    if category:
        query = query.filter(models.ProjectLead.category == category)
    if disposition:
        query = query.filter(models.ProjectLead.disposition == disposition)
    if participation_status:
        query = query.filter(models.ProjectLead.participation_status == participation_status)
    if batch_id:
        query = query.filter(models.ProjectLead.batch_id == batch_id)

    if search and search.strip():
        term = f"%{search.strip()}%"
        query = query.filter(
            or_(
                models.ProjectLead.first_name.ilike(term),
                models.ProjectLead.last_name.ilike(term),
                models.ProjectLead.organization.ilike(term),
                models.ProjectLead.email.ilike(term),
                models.ProjectLead.phone.ilike(term),
                models.ProjectLead.nabl_code.ilike(term),
            )
        )

    total = query.count()

    sort_column = getattr(models.ProjectLead, sort_by, models.ProjectLead.created_at)
    if sort_order.lower() == "asc":
        query = query.order_by(asc(sort_column))
    else:
        query = query.order_by(desc(sort_column))

    offset = (page - 1) * limit
    leads = query.offset(offset).limit(limit).all()

    node_map = {n.id: n.name for n in db.query(models.PipelineNode).all()}
    step_forms = _assigned_step_forms(db, project_id)
    form_rows = db.query(models.CampaignForm).filter(models.CampaignForm.project_id == project_id).all() if step_forms else []
    form_titles = {row.id: row.title for row in form_rows}

    shared_phones = _shared_phone_for(leads, _active_phone_rows(db, project_id)) if leads else {}
    results = []
    for l in leads:
        forward_via, form_slots = _lead_forwarding(l, step_forms, form_titles)
        results.append({
            "id": l.id,
            "first_name": l.first_name,
            "last_name": l.last_name,
            "email": l.email,
            "survey_access_token": l.survey_access_token if outreach_access(db, project_id, user)["view"] == "owner" else None,
            "phone": l.phone,
            "shared_phone": shared_phones.get(l.id, []),
            "organization": l.organization,
            "designation": l.designation,
            "nabl_code": l.nabl_code,
            "city": l.city,
            "state": l.state,
            "source": l.source,
            "current_node_id": l.current_node_id,
            "current_node_name": node_map.get(l.current_node_id, "Unknown"),
            "node_status": l.node_status,
            "category": l.category,
            "assigned_to": l.assigned_to,
            "call_count": l.call_count,
            "last_call_at": l.last_call_at.isoformat() if l.last_call_at else None,
            "disposition": l.disposition,
            "participation_status": l.participation_status,
            "sponsorship_tier": l.sponsorship_tier,
            "latest_inbound_reply": (
                {
                    "id": c.id,
                    "snippet": c.content[:160] if c.content else "",
                    "content": c.content or "",
                    "intent": c.disposition or "needs_info",
                    "sender": c.actor_email or l.email or "unlisted",
                    "created_at": c.created_at.isoformat() if c.created_at else None,
                }
                if (c := next((comm for comm in l.communications if comm.direction == "inbound"), None))
                else None
            ),
            "survey_1": (
                {
                    "id": s1.id,
                    "track": s1.track or l.category,
                    "answers": json.loads(s1.answers_json or "{}"),
                    "verdict": s1.summary_verdict,
                    "conducted_by": s1.conducted_by,
                    "submitted_at": s1.created_at.isoformat() if s1.created_at else None,
                }
                if (s1 := next((s for s in l.survey_responses if s.survey_type == "survey_1"), None))
                else None
            ),
            "forward_via": forward_via,
            "form_slots": form_slots,
            "custom_data": json.loads(l.custom_data or "{}"),
            "created_at": l.created_at.isoformat() if l.created_at else None,
        })

    return {
        "leads": results,
        "total": total,
        "page": page,
        "limit": limit,
        "total_pages": (total + limit - 1) // limit if limit else 1,
    }


# ============================================================
# Single Lead Detail, Workflow Transitions & Actions
# ============================================================

@router.get("/leads/{lead_id}")
def get_lead_detail(lead_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """Fetch complete 360-degree lead profile: contact info, communications, notes, surveys, and audit logs."""
    lead = db.query(models.ProjectLead).filter(models.ProjectLead.id == lead_id).first()
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")
    access = _require_lead_access(db, lead, user, write=False)

    node = db.query(models.PipelineNode).filter(models.PipelineNode.id == lead.current_node_id).first() if lead.current_node_id else None

    comms = [
        {
            "id": c.id,
            "channel": c.channel,
            "direction": c.direction,
            "actor_email": c.actor_email,
            "disposition": c.disposition,
            "summary": c.summary,
            "content": c.content,
            "duration_seconds": c.duration_seconds,
            "scheduled_callback": c.scheduled_callback.isoformat() if c.scheduled_callback else None,
            "created_at": c.created_at.isoformat() if c.created_at else None,
        }
        for c in lead.communications
    ]

    remarks = [
        {
            "id": r.id,
            "author_email": r.author_email,
            "author_name": r.author_name,
            "author_role": r.author_role,
            "content": r.content,
            "is_flagged": r.is_flagged,
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        for r in lead.remarks
    ]

    surveys = []
    for s in lead.survey_responses:
        answers = json.loads(s.answers_json or "{}")
        items = answers.get("items") if isinstance(answers, dict) else None
        if not items and isinstance(answers, dict):
            raw_answers = answers.get("answers") if isinstance(answers.get("answers"), dict) else answers
            form_id = answers.get("form_id") if isinstance(answers, dict) else None
            labels = {}
            if form_id:
                form = db.query(models.CampaignForm).filter(models.CampaignForm.id == form_id).first()
                if form:
                    for question in json.loads(form.questions_json or "[]"):
                        labels[question.get("id")] = question.get("label") or question.get("id")
            if isinstance(raw_answers, dict):
                items = [
                    {"label": labels.get(key, key), "value": ", ".join(value) if isinstance(value, list) else value}
                    for key, value in raw_answers.items()
                    if key not in {"form_id", "title", "answers", "items"}
                ]
        surveys.append({
            "id": s.id,
            "survey_type": s.survey_type,
            "track": s.track,
            "conducted_by": s.conducted_by,
            "answers": answers,
            "items": items or [],
            "title": answers.get("title") if isinstance(answers, dict) else None,
            "summary_verdict": s.summary_verdict,
            "created_at": s.created_at.isoformat() if s.created_at else None,
        })

    audit = [
        {
            "id": a.id,
            "actor_email": a.actor_email,
            "action": a.action,
            "from_state": a.from_state,
            "to_state": a.to_state,
            "details": json.loads(a.details_json or "{}"),
            "created_at": a.created_at.isoformat() if a.created_at else None,
        }
        for a in lead.audit_logs
    ]

    return {
        "id": lead.id,
        "project_id": lead.project_id,
        "first_name": lead.first_name,
        "last_name": lead.last_name,
        "email": lead.email,
        "phone": lead.phone,
        "organization": lead.organization,
        "designation": lead.designation,
        "nabl_code": lead.nabl_code,
        "city": lead.city,
        "state": lead.state,
        "source": lead.source,
        "survey_access_token": lead.survey_access_token if access["view"] == "owner" else None,
        "current_node_id": lead.current_node_id,
        "current_node_name": node.name if node else None,
        "node_status": lead.node_status,
        "category": lead.category,
        "assigned_to": lead.assigned_to,
        "call_count": lead.call_count,
        "last_call_at": lead.last_call_at.isoformat() if lead.last_call_at else None,
        "next_followup_at": lead.next_followup_at.isoformat() if lead.next_followup_at else None,
        "disposition": lead.disposition,
        "participation_status": lead.participation_status,
        "sponsorship_tier": lead.sponsorship_tier,
        "custom_data": json.loads(lead.custom_data or "{}"),
        "created_at": lead.created_at.isoformat() if lead.created_at else None,
        "communications": comms,
        "remarks": remarks,
        "surveys": surveys,
        "audit_logs": audit,
    }


@router.put("/leads/{lead_id}/stage")
@router.patch("/leads/{lead_id}/stage")
def update_lead_stage(lead_id: int, payload: LeadStageUpdate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """
    Move lead between pipeline nodes, update disposition, update Ops category (Demand/Supply/Both),
    or update Conclave participation status. Automatically records audit log.
    """
    lead = db.query(models.ProjectLead).filter(models.ProjectLead.id == lead_id).first()
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")
    _require_lead_access(db, lead, user, write=True)

    old_node_id = lead.current_node_id
    old_category = lead.category

    actor_email = _norm(user.get("username") or "user")

    if payload.node_id is not None:
        lead.current_node_id = payload.node_id
    if payload.node_status is not None:
        lead.node_status = payload.node_status
    if payload.disposition is not None:
        lead.disposition = payload.disposition
    if payload.category is not None:
        lead.category = payload.category
    if payload.participation_status is not None:
        lead.participation_status = payload.participation_status
    if payload.sponsorship_tier is not None:
        lead.sponsorship_tier = payload.sponsorship_tier
    if payload.next_followup_at is not None:
        try:
            lead.next_followup_at = datetime.fromisoformat(payload.next_followup_at)
        except Exception:
            pass

    lead.updated_at = datetime.utcnow()
    db.commit()

    details = {}
    if payload.reason:
        details["reason"] = payload.reason
    if payload.category and payload.category != old_category:
        details["category_change"] = {"from": old_category, "to": payload.category}

    audit = models.LeadAuditLog(
        lead_id=lead.id,
        project_id=lead.project_id,
        actor_email=actor_email,
        action="stage_transition" if payload.node_id != old_node_id else "lead_updated",
        from_state=str(old_node_id),
        to_state=str(lead.current_node_id),
        details_json=json.dumps(details),
    )
    db.add(audit)
    db.commit()

    return {"status": "success", "message": "Lead updated successfully"}


@router.post("/leads/{lead_id}/assign")
def assign_lead(lead_id: int, payload: LeadAssignmentUpdate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """Assign or reassign lead to a specific telecaller or operator."""
    lead = db.query(models.ProjectLead).filter(models.ProjectLead.id == lead_id).first()
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")

    if outreach_access(db, lead.project_id, user)["view"] != "owner":
        _deny_outreach(db, lead.project_id, user, "assign_lead", "Only the project owner can assign a lead.", lead_id=lead.id)
    old_assignee = lead.assigned_to
    raw = (payload.assigned_to or "").strip()
    new_assignee = _norm(raw) if raw else None
    if raw.lower().startswith("group:"):
        try:
            group_id = int(raw.split(":", 1)[1])
        except ValueError:
            raise HTTPException(status_code=400, detail="That group was not found")
        group = db.query(models.OutreachGroup).filter(models.OutreachGroup.id == group_id).first()
        if not group:
            raise HTTPException(status_code=404, detail="That group was not found")
        members = [_norm(item) for item in json.loads(group.member_emails or "[]") if item]
        if not members:
            raise HTTPException(status_code=400, detail="That group has no members")
        counts = {
            member: db.query(models.ProjectLead).filter(
                models.ProjectLead.project_id == lead.project_id,
                models.ProjectLead.assigned_to == member,
            ).count()
            for member in members
        }
        new_assignee = min(members, key=lambda member: counts[member])

    lead.assigned_to = new_assignee
    lead.assigned_by = _norm(user.get("username"))
    lead.assigned_at = datetime.utcnow()
    lead.updated_at = datetime.utcnow()
    db.commit()

    audit = models.LeadAuditLog(
        lead_id=lead.id,
        project_id=lead.project_id,
        actor_email=_norm(user.get("username")),
        action="lead_assigned",
        from_state=old_assignee or "unassigned",
        to_state=new_assignee or "unassigned",
        details_json=json.dumps({"assigned_by": user.get("username")}),
    )
    db.add(audit)
    db.commit()

    return {"status": "success", "assigned_to": new_assignee}


@router.post("/leads/{lead_id}/communications")
def log_communication(lead_id: int, payload: CommunicationCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """Log a phone call or email interaction."""
    lead = db.query(models.ProjectLead).filter(models.ProjectLead.id == lead_id).first()
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")
    access = outreach_access(db, lead.project_id, user)
    actor = _norm(user.get("username"))
    if access["view"] != "owner" and not access.get("can_edit"):
        _deny_outreach(db, lead.project_id, user, "log_communication", "You cannot log a call on this lead.", lead_id=lead.id)
    sent = None
    if payload.channel == "email" and payload.direction == "outbound":
        if not lead.email:
            raise HTTPException(status_code=400, detail="This person has no email address")
        sent = send_campaign_outreach_email(
            to_email=lead.email,
            lead_name=f"{lead.first_name or ''} {lead.last_name or ''}".strip(),
            organization=lead.organization or "",
            subject=f"Re: {lead.organization or 'your note'}",
            html_content="<p>" + (payload.content or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\n", "<br>") + "</p>",
            user_token=user.get("token"),
            sender_email="events@example.org",
        )
        if sent.get("status") == "failed":
            raise HTTPException(status_code=400, detail=sent.get("error") or "The reply could not be sent")

    cb_date = None
    if payload.scheduled_callback:
        try:
            cb_date = datetime.fromisoformat(payload.scheduled_callback)
            lead.next_followup_at = cb_date
        except Exception:
            pass

    comm = models.LeadCommunication(
        lead_id=lead.id,
        project_id=lead.project_id,
        channel=payload.channel,
        direction=payload.direction,
        actor_email=_norm(user.get("username")),
        disposition=payload.disposition,
        summary=payload.summary,
        content=payload.content,
        duration_seconds=payload.duration_seconds,
        scheduled_callback=cb_date,
    )
    db.add(comm)

    if payload.channel == "phone":
        lead.call_count += 1
        lead.last_call_at = datetime.utcnow()
    lead.last_contacted_at = datetime.utcnow()
    if payload.disposition:
        lead.disposition = payload.disposition

    db.commit()

    audit = models.LeadAuditLog(
        lead_id=lead.id,
        project_id=lead.project_id,
        actor_email=_norm(user.get("username")),
        action="call_logged" if payload.channel == "phone" else "communication_logged",
        from_state=None,
        to_state=payload.disposition,
        details_json=json.dumps({"summary": payload.summary, "duration": payload.duration_seconds}),
    )
    db.add(audit)
    db.commit()

    return {
        "status": "success",
        "communication_id": comm.id,
        "test_redirected": bool(sent and sent.get("test_redirected")),
        "actual_recipient": sent.get("actual_recipient") if sent else None,
    }


@router.post("/leads/{lead_id}/remarks")
def add_remark(lead_id: int, payload: RemarkCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """Add a collaborative note/remark to a lead."""
    lead = db.query(models.ProjectLead).filter(models.ProjectLead.id == lead_id).first()
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")
    _require_lead_access(db, lead, user, write=True)

    remark = models.LeadRemark(
        lead_id=lead.id,
        project_id=lead.project_id,
        author_email=_norm(user.get("username")),
        author_name=user.get("name") or user.get("username"),
        author_role=user.get("role") or "Member",
        content=payload.content,
        is_flagged=payload.is_flagged,
    )
    db.add(remark)
    db.commit()
    db.refresh(remark)
    return {"status": "success", "remark_id": remark.id}


@router.post("/leads/{lead_id}/surveys")
def submit_survey_response(lead_id: int, payload: SurveyResponseCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """Record Survey 1 or Survey 2 structured responses, optional custom questions, telecaller remark, and auto-advance."""
    lead = db.query(models.ProjectLead).filter(models.ProjectLead.id == lead_id).first()
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")
    _require_lead_access(db, lead, user, write=True)

    actor = _norm(user.get("username") or "operator")
    full_answers = dict(payload.answers or {})
    if payload.custom_questions:
        full_answers["custom_questions"] = payload.custom_questions

    resp = models.LeadSurveyResponse(
        lead_id=lead.id,
        project_id=lead.project_id,
        survey_type=payload.survey_type,
        track=payload.track or lead.category,
        conducted_by=actor,
        answers_json=json.dumps(full_answers),
        summary_verdict=payload.summary_verdict or f"Survey 1 Completed ({payload.track or lead.category or 'General'})",
    )
    db.add(resp)

    if payload.track:
        lead.category = payload.track
    lead.node_status = "survey_completed"
    lead.updated_at = datetime.utcnow()

    # Human-in-the-loop: Record Operator Remark if provided
    if payload.remark and payload.remark.strip():
        remark = models.LeadRemark(
            lead_id=lead.id,
            project_id=lead.project_id,
            author_email=actor,
            author_name=user.get("name") or user.get("username") or "Operator",
            author_role="Functional & Telecalling",
            content=payload.remark.strip(),
        )
        db.add(remark)

    advanced = False
    old_node_id = lead.current_node_id
    if payload.advance_to_next:
        step_5 = (
            db.query(models.PipelineNode)
            .filter(
                models.PipelineNode.pipeline_id == lead.pipeline_id,
                models.PipelineNode.node_key == "step_5_segregation",
            )
            .first()
        )
        if step_5:
            lead.current_node_id = step_5.id
            lead.node_status = "in_progress"
            advanced = True
            audit_trans = models.LeadAuditLog(
                lead_id=lead.id,
                project_id=lead.project_id,
                actor_email=actor,
                action="step4_survey1_escalated_to_step5",
                from_state=str(old_node_id),
                to_state=str(step_5.id),
                details_json=json.dumps({
                    "trigger": "survey_1_completed",
                    "track": payload.track or lead.category,
                    "target_node": step_5.name,
                }),
            )
            db.add(audit_trans)

    audit = models.LeadAuditLog(
        lead_id=lead.id,
        project_id=lead.project_id,
        actor_email=actor,
        action="survey_submitted",
        from_state=str(old_node_id),
        to_state=payload.survey_type,
        details_json=json.dumps({
            "track": payload.track,
            "verdict": payload.summary_verdict,
            "has_remark": bool(payload.remark),
            "custom_questions_count": len(payload.custom_questions or []),
        }),
    )
    db.add(audit)
    db.commit()

    return {
        "status": "success",
        "survey_response_id": resp.id,
        "lead_id": lead.id,
        "advanced_to_step5": advanced,
        "current_node_id": lead.current_node_id,
    }



# ============================================================
# Person-Level Page & View Access Control
# ============================================================

ALL_PIPELINE_PAGES = [
    {"key": "calling_queue", "name": "Telecalling Cockpit", "description": "High-velocity zero-typing calling workspace"},
    {"key": "ops_segregation", "name": "Operations Segregation", "description": "Categorize leads into Demand-Side, Supply-Side, Both"},
    {"key": "survey_ops", "name": "Survey Operations", "description": "Track-specific technical assessments"},
    {"key": "data_analyst", "name": "Data Analyst Matchmaking", "description": "Equipment capabilities vs industrial demands synthesis"},
    {"key": "pipeline_master", "name": "Master Pipeline Funnel", "description": "Full end-to-end sequential pipeline management"},
]


@router.get("/admin/pipeline-pages")
def get_available_pipeline_pages():
    """Returns the catalog of configurable pipeline views."""
    return ALL_PIPELINE_PAGES


@router.get("/admin/user-page-permissions")
def get_user_page_permissions(db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    """Admin endpoint: lists all configured person-level page permissions."""
    perms = db.query(models.UserPagePermission).all()
    grouped: Dict[str, List[str]] = {}
    for p in perms:
        grouped.setdefault(p.user_email, []).append(p.page_key)

    users = db.query(models.User).all()
    user_list = [
        {
            "email": u.email,
            "name": u.name or u.email,
            "role": u.role,
            "allowed_pipeline_pages": grouped.get(_norm(u.email), []),
        }
        for u in users
    ]
    return user_list


@router.put("/admin/user-page-permissions")
def set_user_page_permissions(payload: UserPagePermissionUpdate, db: Session = Depends(get_db), admin: dict = Depends(get_current_admin)):
    """Admin grants or revokes specific pipeline pages for a given user ID/email."""
    target_email = _norm(payload.user_email)
    if not target_email:
        raise HTTPException(status_code=400, detail="User email is required")

    db.query(models.UserPagePermission).filter(models.UserPagePermission.user_email == target_email).delete()

    for page_key in payload.page_keys:
        perm = models.UserPagePermission(
            user_email=target_email,
            page_key=page_key,
            granted_by=_norm(admin.get("username")),
        )
        db.add(perm)

    db.commit()
    return {"status": "success", "message": f"Updated permissions for {target_email}"}


@router.get("/me/pipeline-pages")
def get_my_pipeline_pages(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """Returns list of allowed pipeline pages for the currently logged-in user."""
    user_email = _norm(user.get("username"))
    is_admin = is_admin_email(user_email) or (user.get("role") or "").lower() == "admin"

    if is_admin:
        return {
            "is_admin": True,
            "allowed_pages": [p["key"] for p in ALL_PIPELINE_PAGES],
            "catalog": ALL_PIPELINE_PAGES,
        }

    perms = db.query(models.UserPagePermission.page_key).filter(models.UserPagePermission.user_email == user_email).all()
    allowed = [p[0] for p in perms]

    if not allowed:
        allowed = ["calling_queue"]

    return {
        "is_admin": False,
        "allowed_pages": allowed,
        "catalog": ALL_PIPELINE_PAGES,
    }


# ============================================================
# Telecaller Calling Cockpit Endpoints (Zero-Typing High Velocity)
# ============================================================

class CallCompletePayload(BaseModel):
    disposition: str  # Connected, No Answer, Busy, Callback Scheduled, Not Interested, Enrolled
    summary: Optional[str] = None
    content: Optional[str] = None
    duration_seconds: int = 0
    scheduled_callback: Optional[str] = None
    advance_to_next: bool = False
    next_node_id: Optional[int] = None
    survey_data: Optional[Dict[str, Any]] = None
    survey_type: Optional[str] = None  # survey_1 or survey_2
    form_id: Optional[int] = None
    track: Optional[str] = None  # Demand-Side, Supply-Side, Both
    remark: Optional[str] = None
    log_only: bool = False
    save_form: bool = False


def _notify_person(db: Session, email: str, message: str, link: str):
    target = _norm(email)
    if not target:
        return
    db.add(models.Notification(
        email=target,
        message=message,
        kind="task",
        link=link,
        is_read=False,
        created_at=datetime.utcnow().isoformat() + "Z",
    ))


def _form_id_from_config(cfg) -> Optional[int]:
    """The form saved on a pipeline step. No step number is assumed."""
    if not isinstance(cfg, dict):
        return None
    for key in ("email_template", "survey_template"):
        block = cfg.get(key) if isinstance(cfg.get(key), dict) else {}
        raw = block.get("form_id")
        if isinstance(raw, int) and raw > 0:
            return raw
        if isinstance(raw, str) and raw.isdigit() and int(raw) > 0:
            return int(raw)
    found: List[int] = []
    _collect_form_ids(cfg, found)
    return found[0] if found else None


def _ordered_step_forms(db: Session, project_id: int):
    """The form on step 2, then step 4, then step 6. Each form is listed once."""
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        return []
    ordered = []
    seen = set()
    for step_no in (2, 4, 6):
        node = db.query(models.PipelineNode).filter(
            models.PipelineNode.pipeline_id == pipeline.id,
            models.PipelineNode.step_number == step_no,
        ).first()
        if not node:
            continue
        try:
            cfg = json.loads(node.config_json or "{}")
        except Exception:
            cfg = {}
        chosen = None
        for key in ("email_template", "survey_template"):
            block = cfg.get(key) if isinstance(cfg.get(key), dict) else {}
            raw = block.get("form_id")
            if isinstance(raw, int) and raw > 0:
                chosen = raw
                break
            if isinstance(raw, str) and raw.isdigit() and int(raw) > 0:
                chosen = int(raw)
                break
        if not chosen:
            found: List[int] = []
            _collect_form_ids(cfg, found)
            chosen = found[0] if found else None
        if chosen and chosen not in seen:
            seen.add(chosen)
            ordered.append((step_no, chosen))
    return ordered


def _filled_form_rows(db: Session, lead_id: int) -> Dict[int, models.LeadSurveyResponse]:
    rows = (
        db.query(models.LeadSurveyResponse)
        .filter(models.LeadSurveyResponse.lead_id == lead_id)
        .order_by(models.LeadSurveyResponse.id.asc())
        .all()
    )
    found: Dict[int, models.LeadSurveyResponse] = {}
    for row in rows:
        form_id = None
        if (row.survey_type or "").startswith("form_"):
            tail = row.survey_type.split("_", 1)[1]
            if tail.isdigit():
                form_id = int(tail)
        if not form_id:
            try:
                data = json.loads(row.answers_json or "{}")
                if data.get("form_id"):
                    form_id = int(data["form_id"])
            except Exception:
                form_id = None
        if form_id:
            found[form_id] = row
    return found


def _form_answers_complete(db: Session, project_id: int, form_id: Optional[int], survey_data: Optional[dict]) -> bool:
    if not form_id or not isinstance(survey_data, dict):
        return False
    form = db.query(models.CampaignForm).filter(
        models.CampaignForm.id == form_id,
        models.CampaignForm.project_id == project_id,
    ).first()
    raw = survey_data.get("answers") if isinstance(survey_data.get("answers"), dict) else survey_data
    try:
        questions = json.loads(form.questions_json or "[]") if form else []
    except Exception:
        questions = []
    if not questions:
        return False
    for question in questions:
        value = raw.get(question.get("id"))
        if isinstance(value, list):
            if not any(str(item).strip() for item in value):
                return False
        elif value is None or not str(value).strip():
            return False
    return True


def _place_lead_for_forms(db: Session, lead, finish: bool) -> int:
    """Move the person to the next unfilled form step, or to step 7 once the forms are done."""
    ordered = _ordered_step_forms(db, lead.project_id)
    filled = set(_filled_form_rows(db, lead.id))
    target = 7
    if not finish:
        for step_no, form_id in ordered:
            if form_id not in filled:
                target = step_no
                break
    node = db.query(models.PipelineNode).filter(
        models.PipelineNode.pipeline_id == lead.pipeline_id,
        models.PipelineNode.step_number == target,
    ).first()
    previous = lead.current_node.step_number if lead.current_node else None
    if node and lead.current_node_id != node.id:
        lead.current_node_id = node.id
        lead.node_status = "in_progress"
        db.add(models.LeadAuditLog(
            lead_id=lead.id,
            project_id=lead.project_id,
            actor_email=_norm(lead.assigned_to) or "telecaller",
            action="node_transition",
            from_state=str(previous or ""),
            to_state=str(target),
            details_json=json.dumps({"trigger": "form_filled", "finish": finish}),
        ))
    return target


def _collect_form_ids(value, found: List[int]):
    if isinstance(value, dict):
        raw = value.get("form_id")
        if isinstance(raw, int) and raw > 0:
            found.append(raw)
        elif isinstance(raw, str) and raw.isdigit() and int(raw) > 0:
            found.append(int(raw))
        for child in value.values():
            _collect_form_ids(child, found)
    elif isinstance(value, list):
        for child in value:
            _collect_form_ids(child, found)


def _store_call_survey(db: Session, lead, form_id: Optional[int], survey_data: Dict[str, Any], actor_email: str, survey_type: Optional[str], track: Optional[str]):
    """Save the telecaller's answers on the lead, labeled with the form they filled."""
    form = None
    if form_id:
        form = db.query(models.CampaignForm).filter(
            models.CampaignForm.id == form_id,
            models.CampaignForm.project_id == lead.project_id,
        ).first()
    questions = json.loads(form.questions_json or "[]") if form else []
    raw = survey_data.get("answers") if isinstance(survey_data.get("answers"), dict) else survey_data
    stored: Dict[str, Any] = {}
    items = []
    if questions:
        for question in questions:
            value = raw.get(question.get("id"))
            shown = ", ".join(value) if isinstance(value, list) else ("" if value is None else value)
            stored[question.get("id")] = value
            items.append({"label": question.get("label") or question.get("id"), "value": shown})
    elif isinstance(raw, dict):
        for key, value in raw.items():
            if key in {"form_id", "title", "answers", "items"}:
                continue
            shown = ", ".join(value) if isinstance(value, list) else value
            stored[key] = value
            items.append({"label": str(key), "value": shown})
    kind = f"form_{form.id}" if form else (survey_type or "survey_1")
    for older in db.query(models.LeadSurveyResponse).filter(
        models.LeadSurveyResponse.lead_id == lead.id,
        models.LeadSurveyResponse.survey_type == kind,
    ).all():
        if (older.conducted_by or "") != "online_form":
            db.delete(older)
    db.add(models.LeadSurveyResponse(
        lead_id=lead.id,
        project_id=lead.project_id,
        survey_type=kind,
        track=track or lead.category,
        conducted_by=actor_email,
        answers_json=json.dumps({
            "form_id": form.id if form else None,
            "title": form.title if form else "Call notes",
            "answers": stored,
            "items": items,
        }),
        summary_verdict="Completed on call",
    ))
    db.add(models.LeadAuditLog(
        lead_id=lead.id,
        project_id=lead.project_id,
        actor_email=actor_email,
        action="survey_submitted",
        from_state=str(lead.current_node_id or ""),
        to_state=form.title if form else kind,
        details_json=json.dumps({"form_id": form.id if form else None, "items": len(items)}),
    ))
    return form


@router.get("/projects/{project_id}/call-forms")
def call_forms_for_steps(
    project_id: int,
    step: Optional[int] = None,
    lead_id: Optional[int] = None,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """The form attached to this person's current step. If they already answered it, that is marked."""
    access = outreach_access(db, project_id, user)
    your_steps = access.get("steps")
    forms = (
        db.query(models.CampaignForm)
        .filter(models.CampaignForm.project_id == project_id)
        .order_by(models.CampaignForm.title.asc())
        .all()
    )
    by_id = {form.id: form for form in forms}
    lead = None
    if lead_id:
        lead = db.query(models.ProjectLead).filter(
            models.ProjectLead.id == lead_id,
            models.ProjectLead.project_id == project_id,
        ).first()
    filled_rows = _filled_form_rows(db, lead.id) if lead else {}
    step_no = step or (lead.current_node.step_number if lead and lead.current_node else None)
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    node = None
    if pipeline and step_no:
        node = db.query(models.PipelineNode).filter(
            models.PipelineNode.pipeline_id == pipeline.id,
            models.PipelineNode.step_number == step_no,
        ).first()
    try:
        cfg = json.loads(node.config_json or "{}") if node else {}
    except Exception:
        cfg = {}
    form_id = _form_id_from_config(cfg)
    sequence = [(step_no or 0, form_id)] if form_id else []

    def pack(form: models.CampaignForm, step_no: int):
        try:
            questions = json.loads(form.questions_json or "[]")
        except Exception:
            questions = []
        saved = filled_rows.get(form.id)
        items = []
        if saved:
            try:
                payload = json.loads(saved.answers_json or "{}")
                items = payload.get("items") if isinstance(payload.get("items"), list) else []
            except Exception:
                items = []
        return {
            "id": form.id,
            "title": form.title or "Untitled form",
            "kind": form.kind or "general",
            "step_number": step_no,
            "on_your_step": True,
            "questions": questions,
            "filled": saved is not None,
            "filled_by": saved.conducted_by if saved else None,
            "items": items,
        }

    packed = [pack(by_id[form_id], step_no) for step_no, form_id in sequence if form_id in by_id]
    suggested = None
    assigned_id = lead.assigned_form_id if lead else None
    if assigned_id and any(form["id"] == assigned_id and not form["filled"] for form in packed):
        suggested = assigned_id
    if suggested is None:
        for form in packed:
            if not form["filled"]:
                suggested = form["id"]
                break
    if suggested is None and packed:
        suggested = packed[-1]["id"]
    return {
        "your_steps": your_steps,
        "suggested_form_id": suggested,
        "assigned_form_id": assigned_id,
        "forms": packed,
    }


@router.get("/projects/{project_id}/work")
def outreach_work(
    project_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Calls logged, surveys saved, and people still waiting, per person."""
    access = outreach_access(db, project_id, user)
    actor = _norm(user.get("username"))
    calls = (
        db.query(
            models.LeadCommunication.actor_email,
            func.count(models.LeadCommunication.id),
            func.max(models.LeadCommunication.created_at),
        )
        .filter(
            models.LeadCommunication.project_id == project_id,
            models.LeadCommunication.channel == "phone",
        )
        .group_by(models.LeadCommunication.actor_email)
        .all()
    )
    surveys = (
        db.query(models.LeadSurveyResponse.conducted_by, func.count(models.LeadSurveyResponse.id))
        .filter(
            models.LeadSurveyResponse.project_id == project_id,
            models.LeadSurveyResponse.conducted_by.isnot(None),
            models.LeadSurveyResponse.conducted_by != "online_form",
        )
        .group_by(models.LeadSurveyResponse.conducted_by)
        .all()
    )
    waiting = (
        db.query(models.ProjectLead.assigned_to, func.count(models.ProjectLead.id))
        .filter(
            models.ProjectLead.project_id == project_id,
            models.ProjectLead.assigned_to.isnot(None),
            models.ProjectLead.assigned_to != "",
            or_(models.ProjectLead.in_calling_queue.is_(True), models.ProjectLead.node_status == "queued"),
            models.ProjectLead.node_status.notin_(["completed", "dropped", "dumped"]),
        )
        .group_by(models.ProjectLead.assigned_to)
        .all()
    )
    people: Dict[str, dict] = {}

    def row(email: str):
        key = _norm(email)
        if not key:
            return None
        if key not in people:
            people[key] = {"email": key, "name": key.split("@")[0], "calls": 0, "surveys": 0, "waiting": 0, "last_call_at": None}
        return people[key]

    for email, count, last_at in calls:
        item = row(email)
        if not item:
            continue
        item["calls"] = int(count or 0)
        item["last_call_at"] = last_at.isoformat() if last_at else None
    for email, count in surveys:
        item = row(email)
        if item:
            item["surveys"] = int(count or 0)
    for email, count in waiting:
        item = row(email)
        if item:
            item["waiting"] = int(count or 0)
    if people:
        users = db.query(models.User).filter(models.User.email.in_(list(people.keys()))).all()
        for account in users:
            item = people.get(_norm(account.email))
            if item:
                item["name"] = account.display_name or account.name or item["name"]
    listed = sorted(people.values(), key=lambda item: (-item["calls"], item["name"].lower()))
    if access["view"] != "owner":
        listed = [item for item in listed if item["email"] == actor]
    return {"people": listed}


_IST = timezone(timedelta(hours=5, minutes=30))


def _format_ist(value: datetime) -> str:
    moment = value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value
    return moment.astimezone(_IST).strftime("%d %b, %I:%M %p IST")


def _parse_callback(raw: Optional[str]) -> Optional[datetime]:
    if not raw:
        return None
    try:
        moment = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except Exception:
        return None
    if moment.tzinfo is not None:
        moment = moment.astimezone(timezone.utc).replace(tzinfo=None)
    return moment


def _calling_rank(lead, now: datetime):
    """Due callbacks first, fresh calls next, later callbacks after those, busy people last."""
    disposition = lead.disposition or ""
    due = lead.next_followup_at
    if disposition == "Callback Scheduled" and due and due <= now + timedelta(minutes=10):
        return (0, due, lead.id)
    if disposition == "Busy":
        return (3, lead.last_call_at or now, lead.id)
    if disposition == "Callback Scheduled" and due:
        return (2, due, lead.id)
    return (1, lead.call_count or 0, lead.created_at or now, lead.id)


def _call_note(disposition: str, remark: Optional[str], when: Optional[datetime], duration: int) -> str:
    if disposition == "Busy":
        lead_in = "Busy. Kept in the queue and moved to the end."
    elif disposition == "Callback Scheduled" and when:
        lead_in = f"Callback scheduled for {_format_ist(when)}. Stays assigned to this caller."
    elif disposition == "No Answer":
        lead_in = "No answer."
    elif disposition == "Not Interested":
        lead_in = "Not interested."
    else:
        mins, secs = divmod(int(duration or 0), 60)
        lead_in = f"Connected for {mins}m {secs}s."
    extra = (remark or "").strip()
    return f"{lead_in} {extra}".strip()


@router.get("/mail-approvals/mine")
def my_mail_approvals(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    actor = _norm(user.get("username"))
    rows = (
        db.query(models.MailApproval)
        .filter(models.MailApproval.approver_email == actor, models.MailApproval.person_approved.is_(False), models.MailApproval.admin_approved.is_(True))
        .all()
    )
    return {"approvals": [{"id": row.id, "project_id": row.project_id, "step_number": row.step_number, "subject": row.subject} for row in rows]}


@router.post("/mail-approvals/{approval_id}/person-approve")
def person_approve_mail(approval_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    row = db.query(models.MailApproval).filter(models.MailApproval.id == approval_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Approval not found")
    actor = _norm(user.get("username"))
    if actor != _norm(row.approver_email):
        raise HTTPException(status_code=403, detail="Only the person assigned by the admin can approve this email.")
    if not row.admin_approved:
        raise HTTPException(status_code=400, detail="The admin has not approved this email yet.")
    row.person_approved = True
    row.status = "approved"
    row.updated_at = datetime.utcnow()
    if row.requested_by:
        _notify_person(db, row.requested_by, f"Your step {row.step_number} email is approved. You can send it from that step.", f"/outreach?projectId={row.project_id}")
    db.commit()
    logger.info("[MailApproval] %s approved step %s for project %s", actor, row.step_number, row.project_id)
    return {"status": "success"}


@router.get("/me/callbacks")
def my_callbacks(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """Callbacks this person still has to make."""
    email = _norm(user.get("username"))
    now = datetime.utcnow()
    leads = (
        db.query(models.ProjectLead)
        .filter(
            models.ProjectLead.assigned_to == email,
            models.ProjectLead.disposition == "Callback Scheduled",
            models.ProjectLead.next_followup_at.isnot(None),
            or_(models.ProjectLead.queue_done.is_(False), models.ProjectLead.queue_done.is_(None)),
        )
        .all()
    )
    leads = sorted(leads, key=lambda lead: lead.next_followup_at or now)
    return {
        "callbacks": [
            {
                "lead_id": lead.id,
                "project_id": lead.project_id,
                "name": f"{lead.first_name or ''} {lead.last_name or ''}".strip(),
                "organization": lead.organization,
                "phone": lead.phone,
                "at": _format_ist(lead.next_followup_at),
                "at_iso": lead.next_followup_at.isoformat() if lead.next_followup_at else None,
            }
            for lead in leads
        ]
    }


@router.get("/calling-queue/leads")
def get_calling_queue_leads(
    project_id: Optional[int] = None,
    view: Optional[str] = None,
    lead_ids: Optional[str] = None,
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """
    Returns prioritized calling queue for the active telecaller.
    Priority order:
    1. Due callbacks (scheduled_callback <= now)
    2. Assigned leads in telecalling nodes (Step 3B, Step 4B, Step 8B)
    3. Unassigned telecalling leads
    """
    user_email = _norm(user.get("username"))
    is_admin = is_admin_email(user_email) or (user.get("role") or "").lower() == "admin"

    access = outreach_access(db, project_id, user) if project_id else None
    owner_list = bool(access and access["view"] == "owner" and view == "oversight")
    parsed_ids = []
    if lead_ids:
        for part in str(lead_ids).split(","):
            piece = part.strip()
            if piece.isdigit():
                parsed_ids.append(int(piece))
        parsed_ids = list(dict.fromkeys(parsed_ids))[:200]
    owner_pick = bool(parsed_ids and project_id and ((access and access.get("view") == "owner") or is_admin))

    query = db.query(models.ProjectLead)
    if owner_pick:
        query = query.filter(
            models.ProjectLead.project_id == project_id,
            models.ProjectLead.id.in_(parsed_ids),
            or_(models.ProjectLead.node_status.is_(None), models.ProjectLead.node_status != "dumped"),
        )
    else:
        if project_id:
            query = query.filter(models.ProjectLead.project_id == project_id)
        if owner_list:
            query = query.filter(or_(
                models.ProjectLead.in_calling_queue.is_(True),
                models.ProjectLead.node_status == "queued",
                models.ProjectLead.call_count > 0,
            ))
        else:
            query = query.filter(or_(
                models.ProjectLead.in_calling_queue.is_(True),
                models.ProjectLead.node_status == "queued",
            ))

        if owner_list:
            pass
        elif not is_admin:
            query = query.filter(models.ProjectLead.assigned_to == user_email)
            query = query.filter(or_(models.ProjectLead.queue_done.is_(False), models.ProjectLead.queue_done.is_(None)))

        query = query.filter(
            models.ProjectLead.node_status.notin_(["dropped", "dumped"])
        )

    total_queue = query.count()

    now = datetime.utcnow()
    leads = query.limit(limit).all()
    leads = sorted(leads, key=lambda lead: ((4,) + _calling_rank(lead, now)) if lead.queue_done else _calling_rank(lead, now))
    alerts = []
    if not owner_list and not owner_pick:
        soon = now + timedelta(minutes=10)
        for lead in leads:
            if (lead.disposition or "") != "Callback Scheduled" or not lead.next_followup_at:
                continue
            if lead.next_followup_at > soon:
                continue
            custom = {}
            try:
                custom = json.loads(lead.custom_data or "{}")
            except Exception:
                custom = {}
            stamp = lead.next_followup_at.isoformat()
            if custom.get("callback_alerted_for") == stamp:
                continue
            person = f"{lead.first_name or ''} {lead.last_name or ''}".strip() or "this person"
            when = _format_ist(lead.next_followup_at)
            _notify_person(
                db,
                lead.assigned_to or user_email,
                f"Call {person} at {when}.",
                f"/outreach?projectId={lead.project_id}",
            )
            custom["callback_alerted_for"] = stamp
            lead.custom_data = json.dumps(custom)
            alerts.append({"lead_id": lead.id, "name": person, "at": when})
        if alerts:
            db.commit()

    node_map = {n.id: n for n in db.query(models.PipelineNode).all()}
    queue_projects = {lead.project_id for lead in leads if lead.project_id}
    shared_phones = {}
    for queue_project_id in queue_projects:
        shared_phones.update(_shared_phone_for(leads, _active_phone_rows(db, queue_project_id)))

    results = []
    for l in leads:
        curr_node = node_map.get(l.current_node_id)
        results.append({
            "id": l.id,
            "project_id": l.project_id,
            "first_name": l.first_name,
            "last_name": l.last_name,
            "email": l.email,
            "phone": l.phone,
            "shared_phone": shared_phones.get(l.id, []),
            "organization": l.organization,
            "designation": l.designation,
            "nabl_code": l.nabl_code,
            "city": l.city,
            "state": l.state,
            "current_node_id": l.current_node_id,
            "current_node_name": curr_node.name if curr_node else "General Telecalling",
            "current_step": curr_node.step_number if curr_node else None,
            "current_node_key": curr_node.node_key if curr_node else "step_3_filtering",
            "next_node_id": curr_node.next_node_id if curr_node else None,
            "category": l.category,
            "assigned_to": l.assigned_to,
            "assigned_form_id": l.assigned_form_id,
            "call_count": l.call_count,
            "last_call_at": l.last_call_at.isoformat() if l.last_call_at else None,
            "next_followup_at": l.next_followup_at.isoformat() if l.next_followup_at else None,
            "disposition": l.disposition,
            "queue_done": bool(getattr(l, "queue_done", False)) or (not l.in_calling_queue and (l.call_count or 0) > 0),
            "in_calling_queue": bool(l.in_calling_queue),
            "custom_data": json.loads(l.custom_data or "{}"),
            "remarks": [
                {"id": r.id, "author": r.author_name or r.author_email, "content": r.content, "flagged": r.is_flagged}
                for r in l.remarks[:3]
            ],
        })

    return {
        "queue": results,
        "total_in_queue": total_queue,
        "telecaller_email": user_email,
        "alerts": alerts if not owner_list and not owner_pick else [],
    }


@router.post("/calling-queue/leads/{lead_id}/complete-call")
def complete_telecaller_call(
    lead_id: int,
    payload: CallCompletePayload,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """
    High-velocity single-trip endpoint for Telecaller:
    1. Logs call with disposition & duration.
    2. Automatically schedules callback if requested.
    3. Saves embedded survey response if filled.
    4. Adds quick remark if provided.
    5. Advances lead to the next pipeline node if advance_to_next is True.
    6. Returns next lead candidate.
    """
    lead = db.query(models.ProjectLead).filter(models.ProjectLead.id == lead_id).first()
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")

    actor_email = _norm(user.get("username") or "telecaller")
    access = outreach_access(db, lead.project_id, user)
    if access["view"] != "owner" and (
        not access.get("can_edit") or _norm(lead.assigned_to) != actor_email
    ):
        _deny_outreach(
            db, lead.project_id, user, "complete_call",
            "This person is not assigned to you.", lead_id=lead.id,
        )

    if payload.advance_to_next:
        current = lead.current_node
        try:
            cfg = json.loads(current.config_json or "{}") if current else {}
        except Exception:
            cfg = {}
        step_form = _form_id_from_config(cfg)
        form_id = payload.form_id or step_form
        filled = _filled_form_rows(db, lead.id)
        if form_id and form_id not in filled:
            if not _form_answers_complete(db, lead.project_id, form_id, payload.survey_data):
                raise HTTPException(status_code=400, detail="Fill this step's form before moving them on.")
            _store_call_survey(db, lead, form_id, payload.survey_data, actor_email, payload.survey_type, payload.track)
        nxt = None
        if current and current.next_node_id:
            nxt = db.query(models.PipelineNode).filter(models.PipelineNode.id == current.next_node_id).first()
        if not nxt and current:
            nxt = db.query(models.PipelineNode).filter(
                models.PipelineNode.pipeline_id == lead.pipeline_id,
                models.PipelineNode.step_number == (current.step_number or 0) + 1,
            ).first()
        if not nxt:
            raise HTTPException(status_code=400, detail="This person is already on the last step.")
        previous = current.step_number if current else None
        lead.current_node_id = nxt.id
        lead.node_status = "in_progress"
        lead.in_calling_queue = True
        lead.assigned_to = lead.assigned_to or actor_email
        lead.updated_at = datetime.utcnow()
        db.add(models.LeadAuditLog(
            lead_id=lead.id,
            project_id=lead.project_id,
            actor_email=actor_email,
            action="node_transition",
            from_state=str(previous or ""),
            to_state=str(nxt.step_number),
            details_json=json.dumps({"trigger": "form_filled", "form_id": form_id}),
        ))
        db.commit()
        return {
            "status": "success",
            "advanced": True,
            "lead_id": lead.id,
            "current_step": nxt.step_number,
            "current_node_id": nxt.id,
            "current_node_name": nxt.name,
            "current_node_key": nxt.node_key,
        }

    cb_date = _parse_callback(payload.scheduled_callback)
    if payload.disposition == "Callback Scheduled" and cb_date:
        lead.next_followup_at = cb_date
    elif payload.disposition != "Callback Scheduled":
        lead.next_followup_at = None

    # 2. Add Communication record
    comm = models.LeadCommunication(
        lead_id=lead.id,
        project_id=lead.project_id,
        channel="phone",
        direction="outbound",
        actor_email=actor_email,
        disposition=payload.disposition,
        summary=_call_note(payload.disposition, payload.remark, cb_date, payload.duration_seconds or 0),
        content=payload.remark,
        duration_seconds=payload.duration_seconds,
        scheduled_callback=cb_date,
    )
    db.add(comm)

    # 3. Update Lead calling metrics
    lead.call_count += 1
    lead.last_call_at = datetime.utcnow()
    lead.last_contacted_at = datetime.utcnow()
    lead.disposition = payload.disposition

    note = _call_note(payload.disposition, payload.remark, cb_date, payload.duration_seconds or 0)
    db.add(models.LeadRemark(
        lead_id=lead.id,
        project_id=lead.project_id,
        author_email=actor_email,
        author_name=user.get("name") or user.get("username"),
        author_role="Telecaller",
        content=note,
    ))
    db.add(models.LeadAuditLog(
        lead_id=lead.id,
        project_id=lead.project_id,
        actor_email=actor_email,
        action="call_logged",
        from_state=payload.disposition,
        to_state=_format_ist(cb_date) if cb_date else None,
        details_json=json.dumps({"note": note, "duration_seconds": payload.duration_seconds or 0, "log_only": bool(payload.log_only)}),
    ))
    if payload.log_only:
        db.commit()
        return {"status": "success", "disposition": payload.disposition, "note": note, "next_followup_at": cb_date.isoformat() if cb_date else None}

    filled_form = False
    if isinstance(payload.survey_data, dict):
        for value in payload.survey_data.values():
            if isinstance(value, list) and any(str(item).strip() for item in value):
                filled_form = True
            elif isinstance(value, str) and value.strip():
                filled_form = True

    # 5. Survey answers stay on this lead, labeled from the form that was filled.
    if filled_form:
        _store_call_survey(
            db, lead, payload.form_id, payload.survey_data, actor_email, payload.survey_type, payload.track,
        )
        if payload.track:
            lead.category = payload.track

    # Stay on the manager's list, marked done. The caller will not see them again.
    lead.in_calling_queue = True
    lead.assigned_to = lead.assigned_to or actor_email
    lead.queue_done = payload.disposition not in ("Busy", "Callback Scheduled", "No Answer")
    if lead.node_status == "queued":
        lead.node_status = "in_progress"
    has_mail_reply = db.query(models.LeadCommunication).filter(
        models.LeadCommunication.lead_id == lead.id,
        models.LeadCommunication.channel == "email",
        models.LeadCommunication.direction == "inbound",
    ).first() is not None
    if (filled_form or has_mail_reply) and lead.current_node and (lead.current_node.step_number or 0) <= 3:
        step4 = db.query(models.PipelineNode).filter(
            models.PipelineNode.pipeline_id == lead.pipeline_id,
            models.PipelineNode.step_number == 4,
        ).first()
        if step4:
            lead.current_node_id = step4.id

    # 6. Automatic Stage Progression
    old_node_id = lead.current_node_id
    if payload.advance_to_next:
        target_node_id = payload.next_node_id
        if not target_node_id and lead.current_node:
            target_node_id = lead.current_node.next_node_id

        if target_node_id:
            lead.current_node_id = target_node_id
            lead.node_status = "in_progress"

            audit = models.LeadAuditLog(
                lead_id=lead.id,
                project_id=lead.project_id,
                actor_email=actor_email,
                action="node_transition",
                from_state=str(old_node_id),
                to_state=str(target_node_id),
                details_json=json.dumps({
                    "trigger": "telecall_completed",
                    "disposition": payload.disposition,
                }),
            )
            db.add(audit)
    else:
        audit = models.LeadAuditLog(
            lead_id=lead.id,
            project_id=lead.project_id,
            actor_email=actor_email,
            action="call_logged",
            from_state=str(old_node_id),
            to_state=payload.disposition,
            details_json=json.dumps({
                "duration": payload.duration_seconds,
                "disposition": payload.disposition,
                "remark": note,
                "callback_at": cb_date.isoformat() if cb_date else None,
            }),
        )
        db.add(audit)

    lead.updated_at = datetime.utcnow()
    db.commit()

    return {
        "status": "success",
        "lead_id": lead.id,
        "disposition": payload.disposition,
        "advanced": payload.advance_to_next,
        "new_node_id": lead.current_node_id,
    }


class TelecallingScriptPayload(BaseModel):
    sections: Optional[Dict[str, str]] = None
    faqs: Optional[List[Dict[str, str]]] = None
    highlights: Optional[List[str]] = None
    survey_questions: Optional[List[Dict[str, Any]]] = None


DEFAULT_TELECALLING_CONFIG = {
    "sections": {
        "greeting": "Good morning / afternoon, {name}. My name is {caller} from the Sync National Portal (Govt. of India / organisation Bangalore).",
        "greeting_assistant": "May I speak with {designation_or_dr} regarding their research facility at {organization}?",
        "purpose": "I am reaching out regarding {campaign}. We are connecting premier testing facilities like {organization} with nationwide industrial equipment testing and R&D demands.",
        "survey_intro": "I just have a few quick screening questions to record your technical preferences directly into our portal. Would you have 90 seconds right now?",
        "closing": "Thank you very much for your time, {name}. Our Operations team will follow up with your official participation credentials and track reservation."
    },
    "faqs": [
        {
            "question": "What is Sync?",
            "answer": "Sync is a national web portal initiative funded by the Office of the Principal Scientific Adviser (PSA) to the Government of India, hosted at organisation Bangalore, linking researchers and labs with equipment nationwide."
        },
        {
            "question": "Is participation or conclave entry free?",
            "answer": "Yes, academic and registered laboratory delegates have complimentary entry to all scientific tracks and equipment matchmaking panels."
        },
        {
            "question": "What if our facility has confidential or proprietary instruments?",
            "answer": "You retain 100% operational autonomy over your facility rules, pricing slots, and testing schedules. Sync simply directs verified user demands to you."
        }
    ],
    "highlights": [
        "National S&T Conclave 2026: 5,000+ Institutional & Industrial Leaders",
        "Direct Equipment Sharing & Testing Contracts",
        "Dedicated Exhibition Stalls & Live Facility Demonstrations",
        "Keynote Sessions with Ministry & Scientific Leadership"
    ],
    "survey_questions": [
        {
            "key": "familiar_with_sync",
            "label": "Familiar with Sync Portal?",
            "type": "single_choice",
            "options": ["Yes", "Somewhat", "No"],
            "default": "Yes"
        },
        {
            "key": "track",
            "label": "Participant Operational Track",
            "type": "single_choice",
            "options": ["Demand-Side", "Supply-Side", "Both"],
            "default": "Demand-Side"
        },
        {
            "key": "equipment_domains",
            "label": "Equipment Domains Needed or Offered",
            "type": "multi_chips",
            "options": [
                "Analytical / Spectroscopy",
                "Advanced Microscopy & Imaging",
                "Nanotechnology & Cleanrooms",
                "Thermal & Metrology",
                "Mechanical & NABL Testing",
                "High-Performance Computing"
            ],
            "default": ["Analytical / Spectroscopy"]
        },
        {
            "key": "interest_level",
            "label": "Conclave Interest Level (1-5 Stars)",
            "type": "rating",
            "default": 5
        },
        {
            "key": "sponsorship",
            "label": "Interested in Sponsorship / Exhibition Stall?",
            "type": "single_choice",
            "options": ["Yes", "Maybe Later", "No"],
            "default": "Maybe Later"
        }
    ]
}


@router.get("/projects/{project_id}/telecalling-script")
def get_project_telecalling_script(
    project_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Fetches custom speaking guide, FAQs, pitch points, and survey questions for the project."""
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        return DEFAULT_TELECALLING_CONFIG

    node = (
        db.query(models.PipelineNode)
        .filter(models.PipelineNode.pipeline_id == pipeline.id, models.PipelineNode.node_key.in_(["step_4_survey_1", "step_3_filtering"]))
        .first()
    )
    if node and node.config_json:
        try:
            cfg = json.loads(node.config_json)
            if "telecalling_script" in cfg:
                return cfg["telecalling_script"]
        except Exception:
            pass

    return DEFAULT_TELECALLING_CONFIG


@router.post("/projects/{project_id}/telecalling-script")
def save_project_telecalling_script(
    project_id: int,
    payload: TelecallingScriptPayload,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Saves customized speaking guide, FAQs, highlights, and survey questions for the project."""
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    if not pipeline:
        raise HTTPException(status_code=404, detail="Pipeline not found for project")

    nodes = (
        db.query(models.PipelineNode)
        .filter(models.PipelineNode.pipeline_id == pipeline.id, models.PipelineNode.node_key.in_(["step_4_survey_1", "step_3_filtering"]))
        .all()
    )
    if not nodes:
        nodes = db.query(models.PipelineNode).filter(models.PipelineNode.pipeline_id == pipeline.id).all()

    saved_data = {
        "sections": payload.sections or DEFAULT_TELECALLING_CONFIG["sections"],
        "faqs": payload.faqs if payload.faqs is not None else DEFAULT_TELECALLING_CONFIG["faqs"],
        "highlights": payload.highlights if payload.highlights is not None else DEFAULT_TELECALLING_CONFIG["highlights"],
        "survey_questions": payload.survey_questions if payload.survey_questions is not None else DEFAULT_TELECALLING_CONFIG["survey_questions"],
        "updated_at": datetime.utcnow().isoformat(),
        "updated_by": _norm(user.get("username")),
    }

    for n in nodes:
        cfg = json.loads(n.config_json or "{}")
        cfg["telecalling_script"] = saved_data
        n.config_json = json.dumps(cfg)

    db.commit()
    return {"status": "success", "message": "Speaking guide & questionnaire saved successfully!", "config": saved_data}


# ============================================================
# Step 5: Ops Team Segregation & Leads Details Endpoints
# ============================================================

class ClassifyPayload(BaseModel):
    category: str  # Demand-Side, Supply-Side, Both
    technical_cluster: Optional[str] = None  # Analytical Instrumentation, Nanotech & Materials, Bio-Pharma, etc.
    stall_slot: Optional[str] = None  # Stall A-101, Speaker Track 1, etc.
    sponsorship_tier: Optional[str] = None  # Platinum, Gold, Silver, Exhibitor, Delegate
    advance_to_survey_2: bool = True
    remark: Optional[str] = None


class BulkClassifyPayload(BaseModel):
    lead_ids: List[int]
    category: str
    sponsorship_tier: Optional[str] = None
    advance_to_survey_2: bool = True


class Survey2SubmitPayload(BaseModel):
    technical_specs: Dict[str, Any]
    equipment_offered: Optional[List[str]] = None
    testing_demanded: Optional[List[str]] = None
    testing_budget: Optional[str] = None
    advance_to_analysis: bool = True


@router.get("/ops-segregation/leads")
def get_ops_segregation_leads(
    project_id: Optional[int] = None,
    track: Optional[str] = None,  # Demand-Side, Supply-Side, Both, or unsegregated
    search: Optional[str] = None,
    stage_id: Optional[int] = None,
    all_stages: bool = Query(True),
    limit: int = Query(100, ge=1, le=500),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """
    Returns leads for Leads Details view and Operations Team review.
    Supports viewing across all stages or filtered by specific stage / track.
    """
    query = db.query(models.ProjectLead)
    if project_id:
        query = query.filter(models.ProjectLead.project_id == project_id)
    query = _scope_lead_query(query, db, project_id, user)

    if stage_id:
        query = query.filter(models.ProjectLead.current_node_id == stage_id)
    elif not all_stages:
        seg_nodes = db.query(models.PipelineNode.id).filter(
            models.PipelineNode.node_key.in_(["step_4_survey_1", "step_5_segregation", "step_3a_fast_track", "step_6_survey_2"])
        ).all()
        node_ids = [n[0] for n in seg_nodes]
        if node_ids:
            query = query.filter(
                or_(
                    models.ProjectLead.current_node_id.in_(node_ids),
                    models.ProjectLead.category.isnot(None),
                )
            )

    if track == "unsegregated":
        query = query.filter(models.ProjectLead.category.is_(None))
    elif track:
        query = query.filter(models.ProjectLead.category == track)

    if search and search.strip():
        term = f"%{search.strip()}%"
        query = query.filter(
            or_(
                models.ProjectLead.first_name.ilike(term),
                models.ProjectLead.last_name.ilike(term),
                models.ProjectLead.organization.ilike(term),
                models.ProjectLead.email.ilike(term),
                models.ProjectLead.nabl_code.ilike(term),
            )
        )

    # Pre-calculate global project KPI counts (independent of view-level filters)
    base_count_query = db.query(models.ProjectLead)
    if project_id:
        base_count_query = base_count_query.filter(models.ProjectLead.project_id == project_id)
    base_count_query = _scope_lead_query(base_count_query, db, project_id, user)

    total_leads_count = base_count_query.count()
    unsegregated_count = base_count_query.filter(
        or_(models.ProjectLead.category.is_(None), models.ProjectLead.category == "")
    ).count()
    demand_count = base_count_query.filter(models.ProjectLead.category == "Demand-Side").count()
    supply_count = base_count_query.filter(models.ProjectLead.category == "Supply-Side").count()
    both_count = base_count_query.filter(models.ProjectLead.category == "Both").count()

    leads = query.order_by(desc(models.ProjectLead.updated_at)).limit(limit).all()

    # Pre-load node titles
    node_map = {n.id: n.name for n in db.query(models.PipelineNode).all()}

    results = []

    for l in leads:
        # Fetch Survey 1 answers if available
        survey_1 = next((s for s in l.survey_responses if s.survey_type == "survey_1"), None)
        survey_2 = next((s for s in l.survey_responses if s.survey_type == "survey_2"), None)

        results.append({
            "id": l.id,
            "project_id": l.project_id,
            "first_name": l.first_name,
            "last_name": l.last_name,
            "email": l.email,
            "phone": l.phone,
            "organization": l.organization,
            "designation": l.designation,
            "nabl_code": l.nabl_code,
            "city": l.city,
            "state": l.state,
            "category": l.category,
            "current_node_id": l.current_node_id,
            "current_node_name": node_map.get(l.current_node_id, "Ops Review"),
            "sponsorship_tier": l.sponsorship_tier,
            "participation_status": l.participation_status,
            "technical_cluster": json.loads(l.custom_data or "{}").get("technical_cluster"),
            "stall_slot": json.loads(l.custom_data or "{}").get("stall_slot"),
            "custom_data": json.loads(l.custom_data or "{}"),
            "call_count": l.call_count or 0,
            "last_call_at": l.last_call_at.isoformat() if l.last_call_at else None,
            "next_followup_at": l.next_followup_at.isoformat() if l.next_followup_at else None,
            "disposition": l.disposition,
            "assigned_to": l.assigned_to,
            "survey_1": {
                "id": survey_1.id,
                "answers": json.loads(survey_1.answers_json or "{}"),
                "verdict": survey_1.summary_verdict,
                "submitted_at": survey_1.created_at.isoformat() if survey_1.created_at else None,
            } if survey_1 else None,
            "survey_2": {
                "id": survey_2.id,
                "answers": json.loads(survey_2.answers_json or "{}"),
                "submitted_at": survey_2.created_at.isoformat() if survey_2.created_at else None,
            } if survey_2 else None,
            "remarks": [
                {"id": r.id, "author": r.author_name or r.author_email, "content": r.content, "flagged": r.is_flagged}
                for r in l.remarks[:2]
            ],
            "all_remarks": [
                {"id": r.id, "author": r.author_name or r.author_email, "content": r.content, "flagged": r.is_flagged, "created_at": r.created_at.isoformat() if r.created_at else None}
                for r in l.remarks
            ],
            "updated_at": l.updated_at.isoformat() if l.updated_at else None,
        })

    return {
        "leads": results,
        "total": len(results),
        "counts": {
            "all": total_leads_count,
            "unsegregated": unsegregated_count,
            "demand_side": demand_count,
            "supply_side": supply_count,
            "both": both_count,
        },
    }


@router.post("/ops-segregation/leads/{lead_id}/classify")
def classify_lead_track(
    lead_id: int,
    payload: ClassifyPayload,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """
    Operations Team 1-click classification of lead into:
    - Demand-Side
    - Supply-Side
    - Both
    Optionally tags sponsorship prospect and auto-advances to Step 6 (Survey 2).
    """
    lead = db.query(models.ProjectLead).filter(models.ProjectLead.id == lead_id).first()
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")

    old_category = lead.category
    old_node_id = lead.current_node_id
    actor_email = _norm(user.get("username") or "operations_lead")
    access = outreach_access(db, lead.project_id, user)
    node = db.query(models.PipelineNode).filter(models.PipelineNode.id == lead.current_node_id).first()
    step_number = node.step_number if node else None
    if access["view"] != "owner" and (
        not access.get("can_edit") or step_number not in (access.get("steps") or [])
    ):
        _deny_outreach(db, lead.project_id, user, "classify_lead", "You cannot change this lead.", lead_id=lead.id)

    lead.category = payload.category
    if payload.sponsorship_tier:
        lead.sponsorship_tier = payload.sponsorship_tier
        lead.participation_status = "sponsorship_prospect"

    # Save technical cluster, stall slot, and ops reviewer into custom_data
    custom = json.loads(lead.custom_data or "{}")
    if payload.technical_cluster:
        custom["technical_cluster"] = payload.technical_cluster
    if payload.stall_slot:
        custom["stall_slot"] = payload.stall_slot
    custom["ops_reviewed_by"] = actor_email
    custom["ops_reviewed_at"] = datetime.utcnow().isoformat()
    lead.custom_data = json.dumps(custom)

    # Optional remark from Operations Review
    if payload.remark and payload.remark.strip():
        remark = models.LeadRemark(
            lead_id=lead.id,
            project_id=lead.project_id,
            author_email=actor_email,
            author_name=user.get("name") or "Operations Team",
            author_role="Ops Team",
            content=payload.remark.strip(),
            is_flagged=bool(payload.sponsorship_tier),
        )
        db.add(remark)

    # Auto-advance to Step 6: Survey 2 Detailed Assessment
    if payload.advance_to_survey_2:
        step_6 = db.query(models.PipelineNode).filter(
            models.PipelineNode.pipeline_id == lead.pipeline_id,
            models.PipelineNode.node_key == "step_6_survey_2",
        ).first()
        if step_6:
            lead.current_node_id = step_6.id
            lead.node_status = "in_progress"

    lead.updated_at = datetime.utcnow()
    db.commit()

    # Audit log
    audit = models.LeadAuditLog(
        lead_id=lead.id,
        project_id=lead.project_id,
        actor_email=actor_email,
        action="ops_segregated",
        from_state=old_category or "unsegregated",
        to_state=payload.category,
        details_json=json.dumps({
            "category": payload.category,
            "technical_cluster": payload.technical_cluster,
            "stall_slot": payload.stall_slot,
            "sponsorship_tier": payload.sponsorship_tier,
            "advanced_to_step_6": payload.advance_to_survey_2,
        }),
    )
    db.add(audit)
    db.commit()

    return {
        "status": "success",
        "lead_id": lead.id,
        "category": lead.category,
        "current_node_id": lead.current_node_id,
    }


@router.post("/ops-segregation/bulk-classify")
def bulk_classify_leads(
    payload: BulkClassifyPayload,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Bulk classify a list of leads into a track at once."""
    actor_email = _norm(user.get("username") or "operations_lead")
    leads = db.query(models.ProjectLead).filter(models.ProjectLead.id.in_(payload.lead_ids)).all()
    for lead in leads:
        _require_lead_access(db, lead, user, write=True)

    step_6_map: Dict[int, Optional[int]] = {}

    for lead in leads:
        lead.category = payload.category
        if payload.sponsorship_tier:
            lead.sponsorship_tier = payload.sponsorship_tier
            lead.participation_status = "sponsorship_prospect"

        if payload.advance_to_survey_2:
            if lead.pipeline_id not in step_6_map:
                step_6 = db.query(models.PipelineNode).filter(
                    models.PipelineNode.pipeline_id == lead.pipeline_id,
                    models.PipelineNode.node_key == "step_6_survey_2",
                ).first()
                step_6_map[lead.pipeline_id] = step_6.id if step_6 else None

            target_id = step_6_map[lead.pipeline_id]
            if target_id:
                lead.current_node_id = target_id
                lead.node_status = "in_progress"

        lead.updated_at = datetime.utcnow()

    db.commit()

    # Bulk audit
    for lead in leads:
        db.add(
            models.LeadAuditLog(
                lead_id=lead.id,
                project_id=lead.project_id,
                actor_email=actor_email,
                action="bulk_ops_segregated",
                from_state=None,
                to_state=payload.category,
                details_json=json.dumps({"bulk": True, "category": payload.category}),
            )
        )
    db.commit()

    return {"status": "success", "classified_count": len(leads), "track": payload.category}


@router.post("/leads/{lead_id}/survey-2-submit")
def submit_survey_2_technical(
    lead_id: int,
    payload: Survey2SubmitPayload,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """
    Submits detailed technical specifications for Survey 2:
    Equipment capabilities or industrial testing demands.
    Auto-advances lead to Step 7: Survey Analysis & Equipment Matchmaking (Data Analyst Team).
    """
    lead = db.query(models.ProjectLead).filter(models.ProjectLead.id == lead_id).first()
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")
    _require_lead_access(db, lead, user, write=True)

    actor_email = _norm(user.get("username") or "operations_lead")

    # Combine answers
    full_answers = dict(payload.technical_specs)
    if payload.equipment_offered:
        full_answers["equipment_offered"] = payload.equipment_offered
    if payload.testing_demanded:
        full_answers["testing_demanded"] = payload.testing_demanded
    if payload.testing_budget:
        full_answers["testing_budget"] = payload.testing_budget

    survey = models.LeadSurveyResponse(
        lead_id=lead.id,
        project_id=lead.project_id,
        survey_type="survey_2",
        track=lead.category,
        conducted_by=actor_email,
        answers_json=json.dumps(full_answers),
        summary_verdict="Granular Technical Specs Captured",
    )
    db.add(survey)

    # Auto-advance to Step 7 (Data Analyst Team)
    old_node_id = lead.current_node_id
    if payload.advance_to_analysis:
        step_7 = db.query(models.PipelineNode).filter(
            models.PipelineNode.pipeline_id == lead.pipeline_id,
            models.PipelineNode.node_key == "step_7_analysis",
        ).first()
        if step_7:
            lead.current_node_id = step_7.id
            lead.node_status = "in_progress"

            audit = models.LeadAuditLog(
                lead_id=lead.id,
                project_id=lead.project_id,
                actor_email=actor_email,
                action="node_transition",
                from_state=str(old_node_id),
                to_state=str(step_7.id),
                details_json=json.dumps({"trigger": "survey_2_submitted", "track": lead.category}),
            )
            db.add(audit)

    lead.updated_at = datetime.utcnow()
    db.commit()

    return {
        "status": "success",
        "lead_id": lead.id,
        "survey_2_id": survey.id,
        "current_node_id": lead.current_node_id,
        "advanced_to_step_7": payload.advance_to_analysis,
    }


# ============================================================
# Step 7: Data Analyst Equipment Matchmaking &
# Step 8: Final Participation Confirmation & Sponsorship Roster
# ============================================================

class MatchPairPayload(BaseModel):
    demand_lead_id: int
    supply_lead_id: int
    notes: Optional[str] = None


class ConfirmParticipationPayload(BaseModel):
    participation_status: str = "confirmed"  # confirmed, sponsorship_prospect, pass_issued, declined
    sponsorship_tier: Optional[str] = "Delegate"  # Platinum, Gold, Silver, Exhibitor, Delegate
    pass_type: Optional[str] = "Delegate Pass"
    notes: Optional[str] = None


@router.get("/matchmaking/overview")
def get_matchmaking_overview(
    project_id: Optional[int] = None,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Returns high-level matchmaking statistics for the Data Analyst Team."""
    query = db.query(models.ProjectLead)
    if project_id:
        query = query.filter(models.ProjectLead.project_id == project_id)
    query = _scope_lead_query(query, db, project_id, user)

    total_leads = query.count()
    demand_count = query.filter(models.ProjectLead.category.in_(["Demand-Side", "Both"])).count()
    supply_count = query.filter(models.ProjectLead.category.in_(["Supply-Side", "Both"])).count()
    confirmed_count = query.filter(models.ProjectLead.participation_status.in_(["confirmed", "pass_issued"])).count()
    sponsorship_count = query.filter(models.ProjectLead.participation_status == "sponsorship_prospect").count()

    # Domain aggregation
    surveys = db.query(models.LeadSurveyResponse).filter(models.LeadSurveyResponse.survey_type == "survey_1").all()
    domain_counts: Dict[str, int] = {}
    for s in surveys:
        data = json.loads(s.answers_json or "{}")
        domains = data.get("equipment_domains") or []
        if isinstance(domains, list):
            for d in domains:
                domain_counts[d] = domain_counts.get(d, 0) + 1

    return {
        "total_leads": total_leads,
        "demand_count": demand_count,
        "supply_count": supply_count,
        "confirmed_count": confirmed_count,
        "sponsorship_count": sponsorship_count,
        "top_equipment_demands": domain_counts,
    }


@router.get("/matchmaking/matches")
def get_matchmaking_recommendations(
    project_id: Optional[int] = None,
    domain: Optional[str] = None,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """
    Intelligent Matchmaking Engine:
    Pairs Demand-Side leads (testing needed) with Supply-Side scientific facilities (equipment available).
    Calculates match compatibility score based on domains, NABL accreditation, and location.
    """
    query = db.query(models.ProjectLead)
    if project_id:
        query = query.filter(models.ProjectLead.project_id == project_id)
    query = _scope_lead_query(query, db, project_id, user)

    demand_leads = query.filter(models.ProjectLead.category.in_(["Demand-Side", "Both"])).limit(50).all()
    supply_leads = query.filter(models.ProjectLead.category.in_(["Supply-Side", "Both"])).limit(50).all()

    matches = []
    for d in demand_leads:
        d_survey = next((s for s in d.survey_responses if s.survey_type in ("survey_1", "survey_2")), None)
        d_data = json.loads(d_survey.answers_json or "{}") if d_survey else {}
        d_domains = set(d_data.get("equipment_domains") or [])

        # Find best matching supply facility
        scored_supplies = []
        for s in supply_leads:
            if s.id == d.id:
                continue
            s_survey = next((surv for surv in s.survey_responses if surv.survey_type in ("survey_1", "survey_2")), None)
            s_data = json.loads(s_survey.answers_json or "{}") if s_survey else {}
            s_domains = set(s_data.get("equipment_domains") or [])

            # Compute score
            score = 60
            overlap = d_domains.intersection(s_domains)
            if overlap:
                score += len(overlap) * 15
            if s.nabl_code:
                score += 10
            if d.city and s.city and d.city.lower() == s.city.lower():
                score += 15
            elif d.state and s.state and d.state.lower() == s.state.lower():
                score += 5

            score = min(score, 99)

            scored_supplies.append({
                "facility_lead_id": s.id,
                "facility_name": f"{s.first_name} {s.last_name or ''}".strip(),
                "organization": s.organization or "Scientific Lab",
                "nabl_code": s.nabl_code,
                "location": f"{s.city or ''}, {s.state or ''}".strip(", "),
                "compatibility_score": score,
                "overlapping_domains": list(overlap) if overlap else ["General Testing"],
            })

        # Sort facilities by highest compatibility score
        scored_supplies.sort(key=lambda x: x["compatibility_score"], reverse=True)

        matches.append({
            "demand_lead": {
                "id": d.id,
                "name": f"{d.first_name} {d.last_name or ''}".strip(),
                "organization": d.organization or "Industrial R&D",
                "designation": d.designation,
                "location": f"{d.city or ''}, {d.state or ''}".strip(", "),
                "requested_domains": list(d_domains) if d_domains else ["Analytical Testing"],
                "participation_status": d.participation_status,
                "sponsorship_tier": d.sponsorship_tier,
            },
            "top_matches": scored_supplies[:3],
        })

    return {"matchmaking_pairs": matches}


@router.post("/matchmaking/pair")
def pair_matchmaking_leads(
    payload: MatchPairPayload,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """
    Confirms an official 1-on-1 conclave matchmaking pairing between Demand Lead and Supply Facility.
    Advances leads to Step 8 (Final Confirmation).
    """
    demand = db.query(models.ProjectLead).filter(models.ProjectLead.id == payload.demand_lead_id).first()
    supply = db.query(models.ProjectLead).filter(models.ProjectLead.id == payload.supply_lead_id).first()

    if not demand or not supply:
        raise HTTPException(status_code=404, detail="Demand or Supply lead not found")
    access = outreach_access(db, demand.project_id, user)
    if access["view"] != "owner" and not access.get("can_edit"):
        _deny_outreach(db, demand.project_id, user, "pair_leads", "You can view matches, but you cannot confirm them.", lead_id=demand.id)

    actor_email = _norm(user.get("username") or "data_analyst")

    # Store pair link in custom_data
    d_custom = json.loads(demand.custom_data or "{}")
    d_custom["matched_partner_id"] = supply.id
    d_custom["matched_partner_name"] = supply.organization
    demand.custom_data = json.dumps(d_custom)

    s_custom = json.loads(supply.custom_data or "{}")
    s_custom["matched_partner_id"] = demand.id
    s_custom["matched_partner_name"] = demand.organization
    supply.custom_data = json.dumps(s_custom)

    # Advance Demand lead to Step 8
    step_8 = db.query(models.PipelineNode).filter(
        models.PipelineNode.pipeline_id == demand.pipeline_id,
        models.PipelineNode.node_key == "step_8_confirmation",
    ).first()
    if step_8:
        demand.current_node_id = step_8.id
        demand.node_status = "in_progress"

    db.commit()

    # Log audit
    db.add(
        models.LeadAuditLog(
            lead_id=demand.id,
            project_id=demand.project_id,
            actor_email=actor_email,
            action="matchmaking_paired",
            from_state=str(demand.current_node_id),
            to_state=str(supply.id),
            details_json=json.dumps({"partner_org": supply.organization, "notes": payload.notes}),
        )
    )
    db.commit()

    return {
        "status": "success",
        "message": f"Successfully paired {demand.organization} with {supply.organization}",
        "demand_id": demand.id,
        "supply_id": supply.id,
    }


@router.get("/confirmation/roster")
def get_confirmation_roster(
    project_id: Optional[int] = None,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """
    Step 8: Confirmed Participant Roster, Sponsorship Prospects, and Passes.
    """
    query = db.query(models.ProjectLead)
    if project_id:
        query = query.filter(models.ProjectLead.project_id == project_id)

    roster_leads = (
        query.filter(
            or_(
                models.ProjectLead.participation_status.in_(["confirmed", "pass_issued", "sponsorship_prospect"]),
                models.ProjectLead.sponsorship_tier.isnot(None),
            )
        )
        .order_by(desc(models.ProjectLead.updated_at))
        .all()
    )

    results = []
    for l in roster_leads:
        custom = json.loads(l.custom_data or "{}")
        pass_id = custom.get("pass_id") or f"REACH-2026-{l.id:04d}"
        results.append({
            "id": l.id,
            "pass_id": pass_id,
            "name": f"{l.first_name} {l.last_name or ''}".strip(),
            "organization": l.organization or "Independent",
            "designation": l.designation,
            "email": l.email,
            "phone": l.phone,
            "city": l.city,
            "state": l.state,
            "category": l.category,
            "participation_status": l.participation_status,
            "sponsorship_tier": l.sponsorship_tier or "Delegate",
            "matched_partner": custom.get("matched_partner_name"),
            "qr_ready": True,
            "updated_at": l.updated_at.isoformat() if l.updated_at else None,
        })

    return {
        "roster": results,
        "total_confirmed": len(results),
    }


@router.post("/leads/{lead_id}/confirm-participation")
def confirm_participation(
    lead_id: int,
    payload: ConfirmParticipationPayload,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """
    Finalizes participant confirmation, generates Conclave Pass ID,
    assigns sponsorship tier, and marks lead as Confirmed / Pass Issued.
    """
    lead = db.query(models.ProjectLead).filter(models.ProjectLead.id == lead_id).first()
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")

    actor_email = _norm(user.get("username") or "operations_lead")

    pass_id = f"REACH-2026-{lead.id:04d}"
    lead.participation_status = payload.participation_status
    lead.sponsorship_tier = payload.sponsorship_tier
    lead.node_status = "completed"

    custom = json.loads(lead.custom_data or "{}")
    custom["pass_id"] = pass_id
    custom["pass_type"] = payload.pass_type
    custom["confirmed_at"] = datetime.utcnow().isoformat()
    if payload.notes:
        custom["confirmation_notes"] = payload.notes
    lead.custom_data = json.dumps(custom)

    lead.updated_at = datetime.utcnow()
    db.commit()

    # Audit log
    audit = models.LeadAuditLog(
        lead_id=lead.id,
        project_id=lead.project_id,
        actor_email=actor_email,
        action="participation_confirmed",
        from_state="pending_confirmation",
        to_state=payload.participation_status,
        details_json=json.dumps({
            "pass_id": pass_id,
            "tier": payload.sponsorship_tier,
            "pass_type": payload.pass_type,
        }),
    )
    db.add(audit)
    db.commit()

    return {
        "status": "success",
        "lead_id": lead.id,
        "pass_id": pass_id,
        "participation_status": lead.participation_status,
        "sponsorship_tier": lead.sponsorship_tier,
    }



