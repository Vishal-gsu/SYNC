import secrets
from datetime import datetime
from sqlalchemy import Boolean, Column, Integer, String, DateTime, Float, ForeignKey, Text, UniqueConstraint, event
from sqlalchemy.orm import relationship
from database import Base

class OrgRole(Base):
    __tablename__ = "org_roles"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True, index=True)
    global_powers = Column(String, default="[]")  # JSON list
    allowed_pages = Column(String, default="[]")  # JSON list of frontend paths (e.g. ['/hr', '/admin'])
    locked = Column(Boolean, default=False)


class User(Base):
    __tablename__ = "users"

    email = Column(String, primary_key=True, index=True)
    name = Column(String)
    display_name = Column(String, nullable=True)  # Custom user-chosen display name
    real_name = Column(String, nullable=True)     # Real official name from Microsoft OAuth / SSO
    photo_url = Column(String, nullable=True)
    bio = Column(String, nullable=True)
    job_title = Column(String, nullable=True)  # user-editable display title (org role stays admin-owned)
    role = Column(String, default="Standard")
    org_role_id = Column(Integer, ForeignKey("org_roles.id"), nullable=True, index=True)
    created_at = Column(String)
    last_login = Column(String)


class TeamVisibleUser(Base):
    """Emails an admin has approved for the Teams directory (non-admins only see these)."""
    __tablename__ = "team_visible_users"

    email = Column(String, primary_key=True, index=True)

class MeetingEvent(Base):
    __tablename__ = "meeting_events"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String, index=True)
    start_time = Column(DateTime)
    end_time = Column(DateTime)
    location = Column(String)
    status = Column(String, default="Scheduled")
    organizer_email = Column(String, nullable=True)
    is_project = Column(Boolean, default=False)
    project_id = Column(Integer, ForeignKey("meeting_events.id", ondelete="CASCADE"), nullable=True)
    remark = Column(String, nullable=True)
    graph_event_id = Column(String, nullable=True, index=True)
    teams_join_url = Column(String, nullable=True)

class MeetingReminder(Base):
    __tablename__ = "meeting_reminders"

    id = Column(Integer, primary_key=True, index=True)
    meeting_id = Column(Integer, ForeignKey("meeting_events.id", ondelete="CASCADE"), index=True)
    email = Column(String, index=True)
    minutes_before = Column(Integer)

class MeetingNote(Base):
    __tablename__ = "meeting_notes"

    id = Column(Integer, primary_key=True, index=True)
    meeting_id = Column(Integer, ForeignKey("meeting_events.id", ondelete="CASCADE"), index=True)
    email = Column(String, index=True)
    is_private = Column(Boolean, default=False)
    content = Column(String)

class ProjectRole(Base):
    __tablename__ = "project_roles"
    
    id = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, ForeignKey("meeting_events.id", ondelete="CASCADE"), index=True)
    email = Column(String, index=True)
    role = Column(String)  # Owner, PM, Manager, Team Member
    status = Column(String, default="accepted") # pending, accepted, declined
    
    __table_args__ = (UniqueConstraint("project_id", "email", name="_project_user_uc"),)


class ProjectSeat(Base):
    """One node on a project's reporting tree. Same person may hold several seats."""
    __tablename__ = "project_seats"

    id = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, ForeignKey("meeting_events.id", ondelete="CASCADE"), index=True)
    parent_id = Column(Integer, ForeignKey("project_seats.id", ondelete="SET NULL"), nullable=True, index=True)
    email = Column(String, index=True, nullable=True)
    label = Column(String, default="")
    powers = Column(String, default="[]")  # JSON list
    invite_status = Column(String, default="pending")  # pending | accepted | declined
    created_at = Column(DateTime, default=datetime.utcnow)

class GamificationPoints(Base):
    __tablename__ = "gamification_points"
    
    email = Column(String, primary_key=True, index=True)
    points = Column(Integer, default=0)

class OutreachGroup(Base):
    """A named set of people. Assigning the group splits the leads across its members."""
    __tablename__ = "outreach_groups"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, index=True)
    member_emails = Column(String, default="[]")
    created_by = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class OutreachGrant(Base):
    """Owner-set visibility for one person on one project."""
    __tablename__ = "outreach_grants"

    id = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, ForeignKey("meeting_events.id", ondelete="CASCADE"), index=True)
    email = Column(String, index=True)
    preset = Column(String, default="custom")
    tabs = Column(String, default="[]")
    steps = Column(String, default="[]")
    can_edit = Column(Boolean, default=False)
    calling_mode = Column(String, default="list")
    updated_by = Column(String, nullable=True)
    updated_at = Column(DateTime, default=datetime.utcnow)

    __table_args__ = (UniqueConstraint("project_id", "email", name="_outreach_grant_uc"),)


class ProjectAnnouncement(Base):
    __tablename__ = "project_announcements"
    
    id = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, ForeignKey("meeting_events.id", ondelete="CASCADE"), index=True)
    content = Column(String)
    author_email = Column(String)
    created_at = Column(String)

class GlobalAnnouncement(Base):
    __tablename__ = "global_announcements"
    
    id = Column(Integer, primary_key=True, index=True)
    content = Column(String)
    style = Column(String, default="default") # e.g. 'default', 'gradient-rust', 'gradient-ocean', 'alert'
    author_email = Column(String)
    created_at = Column(String)
    is_active = Column(Boolean, default=True)
    image_data = Column(String, nullable=True)
    status = Column(String, default="approved") # 'pending', 'approved', 'rejected'
    approved_by = Column(String, nullable=True)
    approved_at = Column(String, nullable=True)

class Issue(Base):
    __tablename__ = "issues"
    
    id = Column(Integer, primary_key=True, index=True)
    title = Column(String)
    description = Column(String)
    status = Column(String, default="open") # open, closed
    project_id = Column(Integer, nullable=True)
    meeting_id = Column(Integer, nullable=True)
    creator_email = Column(String)
    assigned_to = Column(String, nullable=True)
    created_at = Column(String)
    task_id = Column(Integer, nullable=True)

class Task(Base):
    __tablename__ = "tasks"
    
    id = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, ForeignKey("meeting_events.id", ondelete="CASCADE"), index=True, nullable=True)
    meeting_id = Column(Integer, ForeignKey("meeting_events.id", ondelete="CASCADE"), index=True, nullable=True)
    title = Column(String, index=True)
    description = Column(String, nullable=True)
    status = Column(String, default="todo") # tentative, todo, in-progress, blocked, waiting-client, pending_review, done
    start_date = Column(String, nullable=True)
    target_date = Column(String, nullable=True)
    hard_deadline = Column(String, nullable=True)
    estimated_hours = Column(Integer, default=0)
    priority = Column(String, default="medium")
    depends_on = Column(String, nullable=True) # comma separated task ids
    parent_id = Column(Integer, ForeignKey("tasks.id", ondelete="CASCADE"), nullable=True, index=True)
    weight = Column(Integer, default=1)
    assignor_email = Column(String, nullable=True)
    source_type = Column(String, nullable=True) # e.g. "issue", "meeting", "project", "manual"
    source_id = Column(String, nullable=True) # e.g. issue_id or meeting_id
    help_kind = Column(String, nullable=True)  # help | major
    blocked_by_task_id = Column(Integer, ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True)
    official_status = Column(String, default="personal")  # personal | draft | pending_coo | official | rejected
    
    assignments = relationship("TaskAssignment", backref="task_ref")
    
    @property
    def email(self):
        current = [a for a in (self.assignments or []) if getattr(a, "left_at", None) is None]
        if current:
            return current[0].email or ""
        return ""

class Notification(Base):
    __tablename__ = "notifications"
    
    id = Column(Integer, primary_key=True, index=True)
    email = Column(String, index=True)
    message = Column(String)
    kind = Column(String, nullable=True, index=True)  # task | meeting | invite | approval | calendar | system
    link = Column(String, nullable=True)  # frontend path e.g. /tasks or /meetings
    is_read = Column(Boolean, default=False)
    created_at = Column(String)

class TaskAssignment(Base):
    __tablename__ = "task_assignments"
    
    id = Column(Integer, primary_key=True, index=True)
    task_id = Column(Integer, ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    email = Column(String, index=True)
    is_vip = Column(Boolean, default=False)
    rsvp_status = Column(String, default="pending")  # pending, accepted, declined, tentative
    credit_share = Column(Float, default=1.0)
    role = Column(String, default="original")  # original | helper
    left_at = Column(DateTime, nullable=True)


class TaskComment(Base):
    __tablename__ = "task_comments"

    id = Column(Integer, primary_key=True, index=True)
    task_id = Column(Integer, ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    email = Column(String, index=True)
    content = Column(String)  # Limit to a certain length in API
    created_at = Column(DateTime, default=datetime.utcnow)

class TaskAllocationRequest(Base):
    __tablename__ = "task_allocation_requests"

    id = Column(Integer, primary_key=True, index=True)
    task_id = Column(Integer, ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    requester_email = Column(String, index=True)
    kind = Column(String)  # add_people | transfer | breakdown
    payload = Column(String)  # JSON text
    note = Column(String, nullable=True)
    status = Column(String, default="pending")  # pending | approved | rejected
    resolved_by = Column(String, nullable=True)
    resolved_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class TaskAssignmentEvent(Base):
    __tablename__ = "task_assignment_events"

    id = Column(Integer, primary_key=True, index=True)
    task_id = Column(Integer, ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    actor_email = Column(String, index=True)
    action = Column(String, nullable=True)
    subject_email = Column(String, nullable=True)
    detail = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class ApprovalRequest(Base):
    __tablename__ = "approval_requests"

    id = Column(Integer, primary_key=True, index=True)
    kind = Column(String, index=True)  # help | official_list | calendar_view
    status = Column(String, default="pending", index=True)  # pending | approved | rejected
    requester_email = Column(String, index=True)
    project_id = Column(Integer, ForeignKey("meeting_events.id", ondelete="SET NULL"), nullable=True, index=True)
    task_id = Column(Integer, ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True, index=True)
    payload = Column(String, default="{}")
    rejection_reason = Column(String, nullable=True)
    resolved_by = Column(String, nullable=True)
    resolved_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


# ==========================================
# REACH 2026 Pipeline & Conclave Data Models
# ==========================================

class ProjectPipeline(Base):
    __tablename__ = "project_pipelines"

    id = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, ForeignKey("meeting_events.id", ondelete="CASCADE"), unique=True, index=True)
    name = Column(String, default="REACH 2026 Conclave Pipeline")
    description = Column(String, nullable=True)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    nodes = relationship("PipelineNode", back_populates="pipeline", cascade="all, delete-orphan", order_by="PipelineNode.step_number")
    leads = relationship("ProjectLead", back_populates="pipeline", cascade="all, delete-orphan")


class PipelineNode(Base):
    """
    Extensible node definition in the project pipeline.
    Allows PM to attach new nodes, reorder, or branch stages.
    """
    __tablename__ = "pipeline_nodes"

    id = Column(Integer, primary_key=True, index=True)
    pipeline_id = Column(Integer, ForeignKey("project_pipelines.id", ondelete="CASCADE"), index=True)
    step_number = Column(Integer, index=True)  # e.g., 1, 2, 3, 4, 5, 6, 7, 8
    node_key = Column(String, index=True)  # e.g. "step_1_sourcing", "step_2_email", "step_3b_telecall"
    name = Column(String)  # Human readable title
    description = Column(String, nullable=True)
    node_type = Column(String, default="standard")  # automated, telecalling, ops_segregation, survey, analysis, final
    assigned_role = Column(String, nullable=True)  # e.g. "Telecaller", "Ops Team", "Data Analyst", "Marketing"
    assigned_to = Column(String, nullable=True)  # Email or name of person assigned to manage this node
    next_node_id = Column(Integer, ForeignKey("pipeline_nodes.id", ondelete="SET NULL"), nullable=True)
    fallback_node_id = Column(Integer, ForeignKey("pipeline_nodes.id", ondelete="SET NULL"), nullable=True)
    config_json = Column(String, default="{}")  # Extra config: SLA hours, branch criteria, template IDs
    is_active = Column(Boolean, default=True)

    pipeline = relationship("ProjectPipeline", back_populates="nodes")


class ProjectLead(Base):
    """
    Single lead record per row inside a project's Reach pipeline.
    Scale-optimized for 100,000+ entries with compound indexes.
    """
    __tablename__ = "project_leads"

    id = Column(Integer, primary_key=True, index=True)
    # Unguessable code required on the public survey link. The numeric id alone is not enough.
    survey_access_token = Column(String, unique=True, index=True, nullable=True)
    pipeline_id = Column(Integer, ForeignKey("project_pipelines.id", ondelete="CASCADE"), index=True)
    project_id = Column(Integer, ForeignKey("meeting_events.id", ondelete="CASCADE"), index=True)
    
    # Contact Profile
    first_name = Column(String, index=True)
    last_name = Column(String, nullable=True)
    email = Column(String, index=True, nullable=True)
    phone = Column(String, index=True, nullable=True)
    organization = Column(String, index=True, nullable=True)
    designation = Column(String, nullable=True)
    nabl_code = Column(String, index=True, nullable=True)  # NABL accreditation / lab registry code
    city = Column(String, nullable=True)
    state = Column(String, nullable=True)

    # Ingestion & Source
    source = Column(String, default="manual")  # nabl_records, portal_db, purchased, manual_entry, csv_import
    batch_id = Column(String, index=True, nullable=True)  # Batch grouping identifier (e.g. "batch-2026-09-01")

    # Workflow & Node Progression
    current_node_id = Column(Integer, ForeignKey("pipeline_nodes.id", ondelete="SET NULL"), index=True, nullable=True)
    node_status = Column(String, default="pending", index=True)  # pending, in_progress, completed, stalled, dropped
    
    # Step 5 Ops Segregation Category: Demand-Side, Supply-Side, Both
    category = Column(String, nullable=True, index=True)  # "Demand-Side", "Supply-Side", "Both", or None
    
    # Assignment & Ownership
    assigned_to = Column(String, index=True, nullable=True)  # Email of assigned telecaller / operator
    in_calling_queue = Column(Boolean, default=False, index=True)  # Waiting for or owned by a caller, on any step
    queue_done = Column(Boolean, default=False, index=True)  # Call saved; stays on the manager list as done
    assigned_by = Column(String, nullable=True)
    assigned_at = Column(DateTime, nullable=True)
    assigned_form_id = Column(Integer, nullable=True)

    # Telecaller & Interaction Metrics
    call_count = Column(Integer, default=0)
    last_call_at = Column(DateTime, nullable=True)
    last_contacted_at = Column(DateTime, nullable=True)
    next_followup_at = Column(DateTime, nullable=True, index=True)  # Scheduled callback time
    disposition = Column(String, nullable=True, index=True)  # Connected, Busy, No Answer, Callback, Not Interested, Enrolled
    
    # Final Conclave Outcome
    participation_status = Column(String, default="unconfirmed")  # unconfirmed, confirmed, sponsorship_prospect, pass_issued, declined
    sponsorship_tier = Column(String, nullable=True)  # Platinum, Gold, Silver, Exhibitor, Delegate

    # Extensible Metadata (JSON)
    custom_data = Column(String, default="{}")

    created_at = Column(DateTime, default=datetime.utcnow, index=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    pipeline = relationship("ProjectPipeline", back_populates="leads")
    current_node = relationship("PipelineNode", foreign_keys=[current_node_id])
    communications = relationship("LeadCommunication", back_populates="lead", cascade="all, delete-orphan", order_by="desc(LeadCommunication.created_at)")
    remarks = relationship("LeadRemark", back_populates="lead", cascade="all, delete-orphan", order_by="desc(LeadRemark.created_at)")
    survey_responses = relationship("LeadSurveyResponse", back_populates="lead", cascade="all, delete-orphan")
    audit_logs = relationship("LeadAuditLog", back_populates="lead", cascade="all, delete-orphan", order_by="desc(LeadAuditLog.created_at)")


class LeadCommunication(Base):
    """Call logs, sent emails, inbound replies, SMS records."""
    __tablename__ = "lead_communications"

    id = Column(Integer, primary_key=True, index=True)
    lead_id = Column(Integer, ForeignKey("project_leads.id", ondelete="CASCADE"), index=True)
    project_id = Column(Integer, ForeignKey("meeting_events.id", ondelete="CASCADE"), index=True)
    channel = Column(String, default="phone")  # phone, email, sms, whatsapp, in_person
    direction = Column(String, default="outbound")  # outbound, inbound
    actor_email = Column(String, index=True)  # Telecaller or system email
    disposition = Column(String, nullable=True)  # Connected, No Answer, Busy, Callback Scheduled, Interested, etc.
    summary = Column(String, nullable=True)
    content = Column(String, nullable=True)  # Full email text, call notes
    duration_seconds = Column(Integer, default=0)
    scheduled_callback = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, index=True)

    lead = relationship("ProjectLead", back_populates="communications")


class LeadRemark(Base):
    """Internal notes and comments between PM, Ops, and Telecallers."""
    __tablename__ = "lead_remarks"

    id = Column(Integer, primary_key=True, index=True)
    lead_id = Column(Integer, ForeignKey("project_leads.id", ondelete="CASCADE"), index=True)
    project_id = Column(Integer, ForeignKey("meeting_events.id", ondelete="CASCADE"), index=True)
    author_email = Column(String, index=True)
    author_name = Column(String, nullable=True)
    author_role = Column(String, nullable=True)  # PM, Telecaller, Ops Team
    content = Column(String)
    is_flagged = Column(Boolean, default=False)
    created_at = Column(DateTime, default=datetime.utcnow, index=True)

    lead = relationship("ProjectLead", back_populates="remarks")


class CampaignForm(Base):
    """A form the user builds for this project and attaches to an email step."""
    __tablename__ = "campaign_forms"

    id = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, ForeignKey("meeting_events.id", ondelete="CASCADE"), index=True)
    title = Column(String, default="")
    kind = Column(String, default="general", index=True)  # intent, survey, general
    description = Column(String, nullable=True)
    questions_json = Column(String, default="[]")
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class LeadSurveyResponse(Base):
    """Structured responses for Survey 1 (Screening) and Survey 2 (Track-Specific)."""
    __tablename__ = "lead_survey_responses"

    id = Column(Integer, primary_key=True, index=True)
    lead_id = Column(Integer, ForeignKey("project_leads.id", ondelete="CASCADE"), index=True)
    project_id = Column(Integer, ForeignKey("meeting_events.id", ondelete="CASCADE"), index=True)
    survey_type = Column(String, index=True)  # "survey_1" (Screening) or "survey_2" (Detailed Technical)
    track = Column(String, nullable=True)  # "Demand-Side", "Supply-Side", "Both"
    conducted_by = Column(String, nullable=True)  # Telecaller or "online_form"
    answers_json = Column(String, default="{}")  # Full key-value dictionary of responses
    summary_verdict = Column(String, nullable=True)  # Qualified, High-Priority, Needs-Clarification
    created_at = Column(DateTime, default=datetime.utcnow, index=True)

    lead = relationship("ProjectLead", back_populates="survey_responses")


class LeadAuditLog(Base):
    """Immutable audit trail for lead actions, node transitions, and assignments."""
    __tablename__ = "lead_audit_logs"

    id = Column(Integer, primary_key=True, index=True)
    lead_id = Column(Integer, ForeignKey("project_leads.id", ondelete="CASCADE"), index=True)
    project_id = Column(Integer, ForeignKey("meeting_events.id", ondelete="CASCADE"), index=True)
    actor_email = Column(String, index=True)  # User or "system"
    action = Column(String, index=True)  # lead_created, node_transition, lead_assigned, call_logged, survey_submitted, category_updated
    from_state = Column(String, nullable=True)
    to_state = Column(String, nullable=True)
    details_json = Column(String, default="{}")
    created_at = Column(DateTime, default=datetime.utcnow, index=True)

    lead = relationship("ProjectLead", back_populates="audit_logs")


class MailApproval(Base):
    """A new step email must be approved before the first send, which goes to the CSV list."""
    __tablename__ = "mail_approvals"

    id = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, index=True)
    step_number = Column(Integer, index=True)
    subject = Column(String, default="")
    body_hash = Column(String, index=True)
    requested_by = Column(String)
    approver_email = Column(String, nullable=True)
    admin_approved = Column(Boolean, default=False)
    person_approved = Column(Boolean, default=False)
    csv_sent = Column(Boolean, default=False)
    status = Column(String, default="pending")
    preview_html = Column(String, default="")
    assets_json = Column(String, default="[]")
    template_id = Column(Integer, nullable=True, index=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow)


class CampaignEmailTemplate(Base):
    """Named step email. Everyone on the project can see it. Sending waits for admin approval."""
    __tablename__ = "campaign_email_templates"

    id = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, index=True)
    step_number = Column(Integer, index=True)
    name = Column(String, default="Untitled")
    subject = Column(String, default="")
    template_html = Column(String, default="")
    form_id = Column(Integer, nullable=True)
    assets_json = Column(String, default="[]")
    extra_json = Column(String, default="{}")
    body_hash = Column(String, default="")
    is_default = Column(Boolean, default=False)
    admin_approved = Column(Boolean, default=False)
    created_by = Column(String, index=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow)


class UserPagePermission(Base):
    """
    Person-level page and pipeline node accessibility.
    Allows Admins to select specific pipeline views for specific user IDs/emails.
    """
    __tablename__ = "user_page_permissions"

    id = Column(Integer, primary_key=True, index=True)
    user_email = Column(String, index=True)
    page_key = Column(String, index=True)  # e.g., "calling_queue", "ops_segregation", "survey_ops", "data_analyst", "pipeline_master"
    granted_by = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    __table_args__ = (UniqueConstraint("user_email", "page_key", name="_user_page_uc"),)


class MailboxCredential(Base):
    """Encrypted Microsoft refresh token for one mailbox, so a queue can keep sending."""
    __tablename__ = "mailbox_credentials"

    email = Column(String, primary_key=True, index=True)
    refresh_token = Column(Text, nullable=True)
    access_token = Column(Text, nullable=True)
    expires_at = Column(DateTime, nullable=True)
    pause_until = Column(DateTime, nullable=True)
    updated_at = Column(DateTime, default=datetime.utcnow)


class MailDispatchJob(Base):
    """One queued batch. The letter is stored once. Each person has their own result row."""
    __tablename__ = "mail_dispatch_jobs"

    id = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, ForeignKey("meeting_events.id", ondelete="CASCADE"), index=True)
    step_number = Column(Integer, index=True)
    kind = Column(String, default="blast")
    sender_email = Column(String, index=True)
    created_by = Column(String, index=True)
    status = Column(String, default="running", index=True)
    message = Column(String, default="")
    bytes_each = Column(Integer, default=0)
    source_node_id = Column(Integer, nullable=True)
    target_node_id = Column(Integer, nullable=True)
    payload_json = Column(Text, default="{}")
    created_at = Column(DateTime, default=datetime.utcnow, index=True)
    updated_at = Column(DateTime, default=datetime.utcnow)


class MailDispatchItem(Base):
    """One person in a batch: queued, sending, sent, failed, or waiting for sign-in."""
    __tablename__ = "mail_dispatch_items"

    id = Column(Integer, primary_key=True, index=True)
    job_id = Column(Integer, ForeignKey("mail_dispatch_jobs.id", ondelete="CASCADE"), index=True)
    project_id = Column(Integer, ForeignKey("meeting_events.id", ondelete="CASCADE"), index=True)
    lead_id = Column(Integer, ForeignKey("project_leads.id", ondelete="CASCADE"), index=True)
    sender_email = Column(String, index=True)
    status = Column(String, default="queued", index=True)
    error_text = Column(String, nullable=True)
    byte_count = Column(Integer, default=0)
    attempt_count = Column(Integer, default=0)
    graph_method = Column(String, nullable=True)
    claimed_at = Column(DateTime, nullable=True)
    sent_at = Column(DateTime, nullable=True, index=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    __table_args__ = (UniqueConstraint("job_id", "lead_id", name="_mail_dispatch_item_uc"),)


@event.listens_for(ProjectLead, "before_insert")
def _assign_survey_access_token(_mapper, _connection, target):
    if not getattr(target, "survey_access_token", None):
        target.survey_access_token = secrets.token_urlsafe(32)

