"""Forms the user builds in the app and attaches to an outreach email."""
from __future__ import annotations

import csv
import io
import json
import secrets
from datetime import datetime
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

import models
from auth import get_current_user
from database import SessionLocal

router = APIRouter(prefix="/api", tags=["forms"])

INTENT_VALUES = {"interested", "needs_info", "declined"}
QUESTION_TYPES = {"short_text", "long_text", "single", "multi"}


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _norm(email: Optional[str]) -> str:
    return (email or "").strip().lower()


class FormOptionIn(BaseModel):
    label: str = ""
    intent: Optional[str] = None


class FormQuestionIn(BaseModel):
    id: str = ""
    label: str = ""
    type: str = "short_text"
    required: bool = False
    records: Optional[str] = None  # intent | group | None
    options: List[FormOptionIn] = Field(default_factory=list)


class FormWrite(BaseModel):
    title: str = ""
    kind: str = "general"  # intent | survey | general
    description: Optional[str] = ""
    questions: List[FormQuestionIn] = Field(default_factory=list)


class FormSubmit(BaseModel):
    answers: Dict[str, Any] = Field(default_factory=dict)


def _clean_questions(questions: List[FormQuestionIn]) -> List[dict]:
    cleaned = []
    for index, question in enumerate(questions):
        label = (question.label or "").strip()
        if not label:
            continue
        qtype = question.type if question.type in QUESTION_TYPES else "short_text"
        records = question.records if question.records in {"intent", "group"} else None
        options = []
        if qtype in {"single", "multi"}:
            for option in question.options:
                text = (option.label or "").strip()
                if not text:
                    continue
                intent = (option.intent or "").strip()
                options.append({
                    "label": text,
                    "intent": intent if intent in INTENT_VALUES else None,
                })
        cleaned.append({
            "id": (question.id or "").strip() or f"q{index + 1}",
            "label": label,
            "type": qtype,
            "required": bool(question.required),
            "records": records,
            "options": options,
        })
    return cleaned


def _form_json(form: models.CampaignForm) -> dict:
    try:
        questions = json.loads(form.questions_json or "[]")
    except Exception:
        questions = []
    return {
        "id": form.id,
        "project_id": form.project_id,
        "title": form.title or "",
        "kind": form.kind or "general",
        "description": form.description or "",
        "questions": questions,
        "question_count": len(questions),
        "updated_at": form.updated_at.isoformat() if form.updated_at else None,
    }


def _lead_by_token(db: Session, lead_id: Optional[int], token: Optional[str]):
    if not lead_id:
        return None
    lead = db.query(models.ProjectLead).filter(models.ProjectLead.id == lead_id).first()
    expected = (lead.survey_access_token or "") if lead else ""
    presented = (token or "").strip()
    if not expected or not presented or len(expected) != len(presented) or not secrets.compare_digest(expected, presented):
        raise HTTPException(status_code=404, detail="This form link is invalid")
    return lead


def _apply_intent(db: Session, lead: models.ProjectLead, intent: str, summary: str):
    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == lead.project_id).first()
    step3 = None
    if pipeline:
        step3 = (
            db.query(models.PipelineNode)
            .filter(models.PipelineNode.pipeline_id == pipeline.id, models.PipelineNode.step_number == 3)
            .first()
        )
    now = datetime.utcnow()
    old_node = lead.current_node_id
    if intent == "interested":
        if step3:
            lead.current_node_id = step3.id
        lead.node_status = "interested"
        lead.disposition = "Interested - Fast Track"
    elif intent == "needs_info":
        if step3:
            lead.current_node_id = step3.id
        lead.node_status = "needs_call"
        lead.disposition = "Needs more detail"
        lead.next_followup_at = now
    elif intent == "declined":
        if step3:
            lead.current_node_id = step3.id
        lead.node_status = "dropped"
        lead.disposition = "Declined"
        lead.participation_status = "declined"
    lead.updated_at = now
    db.add(models.LeadCommunication(
        lead_id=lead.id,
        project_id=lead.project_id,
        channel="form",
        direction="inbound",
        actor_email=lead.email or "form",
        disposition=intent,
        summary=summary[:240],
        content=summary,
        duration_seconds=0,
        created_at=now,
    ))
    db.add(models.LeadAuditLog(
        lead_id=lead.id,
        project_id=lead.project_id,
        actor_email=lead.email or "form",
        action="form_submitted",
        from_state=str(old_node),
        to_state=str(lead.current_node_id),
        details_json=json.dumps({"intent": intent}),
        created_at=now,
    ))


def _parse_csv(raw: str) -> List[dict]:
    kept = []
    for line in raw.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        kept.append(line)
    reader = csv.DictReader(io.StringIO("\n".join(kept)))
    if not reader.fieldnames:
        raise HTTPException(status_code=400, detail="The CSV needs a header row: label, type, required, options")
    fields = {name.strip().lower(): name for name in reader.fieldnames if name}
    if "label" not in fields:
        raise HTTPException(status_code=400, detail="The CSV needs a label column.")
    questions = []
    for index, row in enumerate(reader):
        label = (row.get(fields["label"]) or "").strip()
        if not label:
            continue
        qtype = (row.get(fields.get("type", ""), "") or "short_text").strip().lower()
        if qtype not in QUESTION_TYPES:
            qtype = "short_text"
        required_raw = (row.get(fields.get("required", ""), "") or "").strip().lower()
        records_raw = (row.get(fields.get("records", ""), "") or "").strip().lower()
        options = []
        options_raw = row.get(fields.get("options", ""), "") or ""
        for piece in options_raw.split("|"):
            piece = piece.strip()
            if not piece:
                continue
            if "::" in piece:
                text, intent = piece.split("::", 1)
                intent = intent.strip()
            else:
                text, intent = piece, ""
            if text.strip():
                options.append({
                    "label": text.strip(),
                    "intent": intent if intent in INTENT_VALUES else None,
                })
        questions.append({
            "id": f"q{index + 1}",
            "label": label,
            "type": qtype,
            "required": required_raw in {"1", "yes", "true", "y"},
            "records": records_raw if records_raw in {"intent", "group"} else None,
            "options": options if qtype in {"single", "multi"} else [],
        })
    if not questions:
        raise HTTPException(status_code=400, detail="The CSV did not contain any questions.")
    return questions


@router.get("/projects/{project_id}/forms")
def list_forms(project_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    rows = (
        db.query(models.CampaignForm)
        .filter(models.CampaignForm.project_id == project_id)
        .order_by(models.CampaignForm.updated_at.desc())
        .all()
    )
    return {"forms": [_form_json(row) for row in rows]}


@router.post("/projects/{project_id}/forms")
def create_form(project_id: int, payload: FormWrite, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    from pipeline_routes import outreach_access, _deny_outreach
    access = outreach_access(db, project_id, user)
    if access["view"] != "owner" and not access.get("can_edit"):
        _deny_outreach(db, project_id, user, "create_form", "You cannot create a form on this project.")
    kind = payload.kind if payload.kind in {"intent", "survey", "general"} else "general"
    form = models.CampaignForm(
        project_id=project_id,
        title=(payload.title or "").strip() or "Untitled form",
        kind=kind,
        description=(payload.description or "").strip(),
        questions_json=json.dumps(_clean_questions(payload.questions)),
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(form)
    db.commit()
    db.refresh(form)
    return {"form": _form_json(form)}


@router.put("/projects/{project_id}/forms/{form_id}")
def update_form(project_id: int, form_id: int, payload: FormWrite, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    from pipeline_routes import outreach_access, _deny_outreach
    access = outreach_access(db, project_id, user)
    if access["view"] != "owner" and not access.get("can_edit"):
        _deny_outreach(db, project_id, user, "update_form", "You cannot edit a form on this project.")
    form = db.query(models.CampaignForm).filter(
        models.CampaignForm.id == form_id,
        models.CampaignForm.project_id == project_id,
    ).first()
    if not form:
        raise HTTPException(status_code=404, detail="Form not found")
    form.title = (payload.title or "").strip() or "Untitled form"
    form.kind = payload.kind if payload.kind in {"intent", "survey", "general"} else "general"
    form.description = (payload.description or "").strip()
    form.questions_json = json.dumps(_clean_questions(payload.questions))
    form.updated_at = datetime.utcnow()
    db.commit()
    return {"form": _form_json(form)}


@router.delete("/projects/{project_id}/forms/{form_id}")
def delete_form(project_id: int, form_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    from pipeline_routes import outreach_access, _deny_outreach
    access = outreach_access(db, project_id, user)
    if access["view"] != "owner" and not access.get("can_edit"):
        _deny_outreach(db, project_id, user, "delete_form", "You cannot delete a form on this project.")
    form = db.query(models.CampaignForm).filter(
        models.CampaignForm.id == form_id,
        models.CampaignForm.project_id == project_id,
    ).first()
    if not form:
        raise HTTPException(status_code=404, detail="Form not found")
    db.delete(form)
    db.commit()
    return {"status": "success"}


@router.post("/projects/{project_id}/forms/from-csv")
async def create_form_from_csv(
    project_id: int,
    file: UploadFile = File(...),
    title: str = "",
    kind: str = "general",
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    raw = (await file.read()).decode("utf-8-sig", errors="replace")
    questions = _parse_csv(raw)
    form = models.CampaignForm(
        project_id=project_id,
        title=(title or "").strip() or (file.filename or "Uploaded form").rsplit(".", 1)[0],
        kind=kind if kind in {"intent", "survey", "general"} else "general",
        description="",
        questions_json=json.dumps(questions),
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(form)
    db.commit()
    db.refresh(form)
    return {"form": _form_json(form)}


@router.get("/public/forms/{form_id}")
def get_public_form(
    form_id: int,
    project_id: Optional[int] = None,
    lead_id: Optional[int] = None,
    token: Optional[str] = None,
    db: Session = Depends(get_db),
):
    form = db.query(models.CampaignForm).filter(models.CampaignForm.id == form_id).first()
    if not form or (project_id and form.project_id != project_id):
        raise HTTPException(status_code=404, detail="Form not found")
    lead = _lead_by_token(db, lead_id, token) if lead_id else None
    already = False
    if lead:
        already = (
            db.query(models.LeadSurveyResponse)
            .filter(
                models.LeadSurveyResponse.lead_id == lead.id,
                models.LeadSurveyResponse.survey_type == f"form_{form.id}",
            )
            .first()
            is not None
        )
    data = _form_json(form)
    data["lead_name"] = f"{lead.first_name} {lead.last_name or ''}".strip() if lead else ""
    data["already_submitted"] = already
    data["can_submit"] = lead is not None
    return data


@router.post("/public/forms/{form_id}")
def submit_public_form(
    form_id: int,
    payload: FormSubmit,
    project_id: Optional[int] = None,
    lead_id: Optional[int] = None,
    token: Optional[str] = None,
    db: Session = Depends(get_db),
):
    form = db.query(models.CampaignForm).filter(models.CampaignForm.id == form_id).first()
    if not form or (project_id and form.project_id != project_id):
        raise HTTPException(status_code=404, detail="Form not found")
    lead = _lead_by_token(db, lead_id, token)
    if not lead or lead.project_id != form.project_id:
        raise HTTPException(status_code=400, detail="Open this form from the link in your email.")
    questions = json.loads(form.questions_json or "[]")
    answers = payload.answers or {}
    stored: Dict[str, Any] = {}
    items = []
    intent = None
    group = None
    for question in questions:
        value = answers.get(question["id"])
        if question.get("required") and (value is None or value == "" or value == []):
            raise HTTPException(status_code=400, detail=f"Answer required: {question['label']}")
        shown = ", ".join(value) if isinstance(value, list) else (value or "")
        stored[question["id"]] = value
        items.append({"label": question["label"], "value": shown})
        if question.get("records") == "group" and isinstance(value, str) and value.strip():
            group = value.strip()
        if question.get("records") == "intent" or question.get("type") == "single":
            chosen = value if isinstance(value, str) else ""
            for option in question.get("options") or []:
                if option.get("label") == chosen and option.get("intent") in INTENT_VALUES:
                    intent = option["intent"]
    now = datetime.utcnow()
    for older in db.query(models.LeadSurveyResponse).filter(
        models.LeadSurveyResponse.lead_id == lead.id,
        models.LeadSurveyResponse.survey_type == f"form_{form.id}",
        models.LeadSurveyResponse.conducted_by == "online_form",
    ).all():
        db.delete(older)
    db.add(models.LeadSurveyResponse(
        lead_id=lead.id,
        project_id=lead.project_id,
        survey_type=f"form_{form.id}",
        track=group,
        conducted_by="online_form",
        answers_json=json.dumps({"form_id": form.id, "title": form.title, "answers": stored, "items": items}),
        summary_verdict=form.kind,
        created_at=now,
    ))
    if group:
        lead.category = group
    if form.kind == "intent" and intent:
        _apply_intent(db, lead, intent, f"Form '{form.title}' submitted as {intent}")
    else:
        pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == lead.project_id).first()
        if pipeline:
            here = db.query(models.PipelineNode).filter(models.PipelineNode.id == lead.current_node_id).first()
            step3 = db.query(models.PipelineNode).filter(
                models.PipelineNode.pipeline_id == pipeline.id,
                models.PipelineNode.step_number == 3,
            ).first()
            if here and here.step_number == 2 and step3:
                lead.current_node_id = step3.id
                lead.updated_at = now
    db.commit()
    return {"status": "success", "intent": intent}
