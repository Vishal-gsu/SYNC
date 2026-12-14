"""Pacer, plain Graph errors, and one-send-per-person. Uses a throwaway sqlite file."""
import os
import tempfile
from datetime import datetime, timedelta

_fd, _path = tempfile.mkstemp(suffix=".db")
os.close(_fd)
os.environ["DATABASE_URL"] = "sqlite:///" + _path.replace("\\", "/")
os.environ["SESSION_SECRET"] = "mail-queue-test-secret"
os.environ["CAMPAIGN_EMAIL_TEST_MODE"] = "false"

import graph
import mail_queue
import models
from database import Base, SessionLocal, engine


def _fail(msg):
    raise SystemExit(msg)


def _project(db):
    now = datetime.utcnow()
    project = models.MeetingEvent(title="Queue test", start_time=now, end_time=now, is_project=True, organizer_email="owner@example.org")
    db.add(project)
    db.flush()
    pipeline = models.ProjectPipeline(project_id=project.id, name="Test")
    db.add(pipeline)
    db.flush()
    source = models.PipelineNode(pipeline_id=pipeline.id, step_number=1, node_key="step_1", name="List")
    target = models.PipelineNode(pipeline_id=pipeline.id, step_number=2, node_key="step_2", name="Mail")
    db.add(source)
    db.add(target)
    db.flush()
    return project, pipeline, source, target


def _lead(db, pipeline, project, source, name, email):
    lead = models.ProjectLead(
        pipeline_id=pipeline.id,
        project_id=project.id,
        first_name=name,
        email=email,
        current_node_id=source.id,
        node_status="pending",
        custom_data="{}",
    )
    db.add(lead)
    db.flush()
    return lead


def _sign_in(db, email):
    mail_queue.save_mailbox_token(db, email, {
        "access_token": "header.payload.signature",
        "refresh_token": "refresh-token-value",
        "expires_in": 3600,
    })


def _spec(sender):
    return {
        "subject": "Hello {name}",
        "template_html": "<p>Hello {name}</p>",
        "body_format": "html",
        "form_id": None,
        "survey_url": "",
        "assets": [{"name": "note.pdf", "kind": "file", "base64": "YQ=="}],
        "attachment_filename": None,
        "attachment_base64": None,
        "attachment_content_type": None,
        "attachment_column": "",
        "power_automate_url": None,
        "test_recipient": None,
        "sender_email": sender,
    }


def main():
    Base.metadata.create_all(bind=engine)
    plain = graph.classify_graph_failure(429, '{"error":{"code":"ApplicationThrottled","message":"Application is over its IncomingBytes limit."}}')
    if plain["pause"] != "throttle" or "5 minutes" not in plain["error"] or "IncomingBytes" in plain["error"]:
        _fail(f"throttle text leaked json: {plain}")
    signed_out = graph.classify_graph_failure(401, '{"error":{"code":"InvalidAuthenticationToken","message":"Invalid token lifetime."}}')
    if signed_out["pause"] != "signin" or "sign in" not in signed_out["error"].lower() or "{" in signed_out["error"]:
        _fail(f"signin text: {signed_out}")
    missing = graph.classify_graph_failure(403, "ErrorAccessDenied Mail.Send")
    if missing["pause"] != "permission" or "not allowed to send mail" not in missing["error"]:
        _fail(f"permission text: {missing}")
    secret = mail_queue.encrypt_secret("refresh-me")
    if secret == "refresh-me" or mail_queue.decrypt_secret(secret) != "refresh-me":
        _fail("refresh token did not round-trip encrypted")

    db = SessionLocal()
    try:
        project, pipeline, source, target = _project(db)
        ada = _lead(db, pipeline, project, source, "Ada", "ada@lab.test")
        ben = _lead(db, pipeline, project, source, "Ben", "")
        chi = _lead(db, pipeline, project, source, "Chi", "chi@lab.test")
        dee = _lead(db, pipeline, project, source, "Dee", "dee@lab.test")
        db.commit()
        _sign_in(db, "owner@example.org")
        _sign_in(db, "other@example.org")

        sent = models.MailDispatchItem(
            job_id=1,
            project_id=project.id,
            lead_id=ada.id,
            sender_email="owner@example.org",
            status="sent",
            byte_count=140 * 1024 * 1024,
            sent_at=datetime.utcnow(),
        )
        # job 1 does not exist yet; budget only reads sent rows, so insert after a holder job
        holder = models.MailDispatchJob(
            project_id=project.id, step_number=9, kind="blast", sender_email="owner@example.org",
            created_by="owner@example.org", status="done", payload_json="{}",
        )
        db.add(holder)
        db.flush()
        sent.job_id = holder.id
        db.add(sent)
        db.commit()
        verdict, _sentence = mail_queue.mailbox_budget(db, "owner@example.org", 20 * 1024 * 1024)
        if verdict != "bytes":
            _fail(f"140MB plus 20MB should wait, got {verdict}")
        other, _other_sentence = mail_queue.mailbox_budget(db, "other@example.org", 20 * 1024 * 1024)
        if other != "ok":
            _fail(f"a second mailbox should have its own 150 MB, got {other}")
        for _n in range(30):
            minute_job = models.MailDispatchJob(
                project_id=project.id, step_number=9, kind="blast", sender_email="busy@example.org",
                created_by="busy@example.org", status="done", payload_json="{}",
            )
            db.add(minute_job)
            db.flush()
            db.add(models.MailDispatchItem(
                job_id=minute_job.id, project_id=project.id, lead_id=ada.id, sender_email="busy@example.org",
                status="sent", byte_count=10, sent_at=datetime.utcnow(),
            ))
        db.commit()
        minute, _minute_sentence = mail_queue.mailbox_budget(db, "busy@example.org", 10)
        if minute != "minute":
            _fail(f"30 sends in a minute should wait, got {minute}")

        calls = []

        def fake_send(**kwargs):
            calls.append(kwargs.get("to_email"))
            mode = fake_send.mode
            if mode == "ok":
                return {"status": "success", "method": "microsoft_graph_me", "actual_recipient": kwargs.get("to_email")}
            if mode == "throttle":
                return {"status": "failed", "pause": "throttle", "error": "This mailbox uploaded too much file data in 5 minutes. Sync will continue when there is room."}
            return {"status": "failed", "pause": "signin", "error": "Microsoft signed this mailbox out. That person needs to sign in again. Unsent people stay in the queue."}

        fake_send.mode = "ok"
        graph.send_campaign_outreach_email = fake_send

        # Ada is not on step 2 yet. The holder sent-row is a different step, so Ada can still be queued for step 2.
        first = mail_queue.enqueue_mail(
            db, project=project, step_number=2, kind="blast", sender_email="other@example.org",
            created_by="owner@example.org", leads=[ada, ben], spec=_spec("other@example.org"),
            source_node_id=source.id, target_node_id=target.id, attachment_column="",
        )
        if first["queued"] != 1 or first["failed"] != 1:
            _fail(f"expected one queued and the person with no email failed, got {first}")
        mail_queue.process_tick(db)
        db.refresh(ada)
        if ada.current_node_id != target.id:
            _fail("a sent person should move to the next step")
        if calls != ["ada@lab.test"]:
            _fail(f"send called with {calls}")
        mail_queue.process_tick(db)
        if calls != ["ada@lab.test"]:
            _fail("a sent person was sent again")
        again = mail_queue.enqueue_mail(
            db, project=project, step_number=2, kind="blast", sender_email="other@example.org",
            created_by="owner@example.org", leads=[ada], spec=_spec("other@example.org"),
            source_node_id=source.id, target_node_id=target.id, attachment_column="",
        )
        if again["queued"] != 0:
            _fail("the same step queued a person who was already sent")

        fake_send.mode = "throttle"
        # Clear the owner's 140MB so the pre-check allows the attempt, then Graph throttles.
        sent.sent_at = datetime.utcnow() - timedelta(minutes=10)
        db.commit()
        throttled = mail_queue.enqueue_mail(
            db, project=project, step_number=2, kind="blast", sender_email="owner@example.org",
            created_by="owner@example.org", leads=[chi], spec=_spec("owner@example.org"),
            source_node_id=source.id, target_node_id=target.id, attachment_column="",
        )
        if throttled["queued"] != 1:
            _fail(f"chi should queue, got {throttled}")
        before = len(calls)
        mail_queue.process_tick(db)
        db.refresh(chi)
        chi_item = db.query(models.MailDispatchItem).filter(models.MailDispatchItem.lead_id == chi.id).one()
        if chi.current_node_id != source.id or chi_item.status != "queued":
            _fail(f"throttle should keep chi queued on the same step, status {chi_item.status}")
        cred = db.query(models.MailboxCredential).filter(models.MailboxCredential.email == "owner@example.org").one()
        if not cred.pause_until or cred.pause_until <= datetime.utcnow():
            _fail("throttle should pause only that mailbox")
        if len(calls) != before + 1:
            _fail("throttle should have tried once")
        mail_queue.process_tick(db)
        if len(calls) != before + 1:
            _fail("a paused mailbox sent again inside the pause")

        cred.pause_until = datetime.utcnow() - timedelta(seconds=1)
        chi_item.status = "failed"
        chi_item.error_text = "cleared for the sign-in case"
        db.commit()
        fake_send.mode = "signin"
        waiting = mail_queue.enqueue_mail(
            db, project=project, step_number=3, kind="blast", sender_email="owner@example.org",
            created_by="owner@example.org", leads=[dee], spec=_spec("owner@example.org"),
            source_node_id=source.id, target_node_id=target.id, attachment_column="",
        )
        if waiting["queued"] != 1:
            _fail(f"dee should queue, got {waiting}")
        mail_queue.process_tick(db)
        dee_item = db.query(models.MailDispatchItem).filter(models.MailDispatchItem.lead_id == dee.id, models.MailDispatchItem.status != "failed").one()
        db.refresh(dee)
        if dee_item.status != "waiting_for_signin" or dee.current_node_id != source.id:
            _fail(f"expired token should wait for sign-in, status {dee_item.status}")
        if "owner@example.org" not in (dee_item.error_text or ""):
            _fail("the sign-in message should name the mailbox")
        other_item = db.query(models.MailDispatchItem).filter(models.MailDispatchItem.lead_id == ada.id, models.MailDispatchItem.status == "sent").first()
        if not other_item:
            _fail("the other mailbox's sent mail was changed")
        _sign_in(db, "owner@example.org")
        db.refresh(dee_item)
        if dee_item.status != "queued":
            _fail("signing in should resume the same queue")
        dee_item.status = "failed"
        dee_item.error_text = "held so the oversized letter is the only queued row"
        db.commit()

        huge = models.MailDispatchItem(
            job_id=holder.id, project_id=project.id, lead_id=ben.id, sender_email="other@example.org",
            status="queued", byte_count=mail_queue.FIVE_MIN_BYTES + 1,
        )
        db.add(huge)
        db.commit()
        mail_queue.process_tick(db)
        db.refresh(huge)
        if huge.status != "failed" or "150 MB" not in (huge.error_text or ""):
            _fail(f"a letter over 150 MB should fail on its own, got {huge.status} {huge.error_text}")
    finally:
        db.close()
    print("Mail queue pacer, plain errors, and one-send-per-person passed.")


if __name__ == "__main__":
    main()
