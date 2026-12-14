import os
import sys
import json
import asyncio
import unittest
import logging
from html.parser import HTMLParser
from fastapi.testclient import TestClient

backend_dir = os.path.dirname(os.path.abspath(__file__))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

# Isolate tests from the live sqlite file before importing the app/engine.
# Overwrite (never setdefault) so a live DATABASE_URL cannot point drop_all at sql_app.db.
os.environ["DATABASE_URL"] = "sqlite:///./sql_app_test.db"
os.environ["FRONTEND_URL"] = "http://localhost:3000"
os.environ["NEXT_PUBLIC_BASE_PATH"] = "/sync_v1"
os.environ["BACKEND_PUBLIC_URL"] = "http://localhost:8000"
os.environ["ENV"] = "test"
os.environ["ALLOW_TEST_AUTH"] = "true"
os.environ["ADMIN_EMAILS"] = "admin@example.org,vip@example.org"

from main import (
    app,
    get_db,
    event_hub,
    get_frontend_base_path,
    get_frontend_url,
    get_backend_public_url,
    _seed_org_roles,
)
from graph import generate_meeting_approval_html, sign_vip_respond_token
import models
from database import engine, SessionLocal

_test_db_name = os.path.basename(engine.url.database or "")
if _test_db_name != "sql_app_test.db":
    raise RuntimeError(
        f"Refusing to drop tables: tests must use sql_app_test.db, got {_test_db_name!r}"
    )

# Re-create clean database tables for testing
models.Base.metadata.drop_all(bind=engine)
models.Base.metadata.create_all(bind=engine)
_seed_org_roles()


class SimpleHTMLValidator(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags = []
        self.errors = []
        self.has_doctype = False
        self.links = []

    def handle_decl(self, decl):
        if "html" in decl.lower():
            self.has_doctype = True

    def handle_starttag(self, tag, attrs):
        self.tags.append(tag)
        if tag == "a":
            attrs_dict = dict(attrs)
            if "href" in attrs_dict:
                self.links.append(attrs_dict["href"])

    def handle_endtag(self, tag):
        pass


class TestsyncInternal(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.client.headers.update({"x-test-user": "admin@example.org"})
        self.db = SessionLocal()

    def tearDown(self):
        self.db.close()

    def test_isolated_test_database_url(self):
        """Tests must overwrite DATABASE_URL so drop_all never targets live sql_app.db."""
        self.assertEqual(os.environ["DATABASE_URL"], "sqlite:///./sql_app_test.db")
        self.assertEqual(os.path.basename(engine.url.database or ""), "sql_app_test.db")

    # =========================================================================

    def test_r1_dynamic_base_path_resolution(self):
        """Verify dynamic base path is fetched from configuration without hardcoding."""
        # 1. Configured /sync_v1
        os.environ["NEXT_PUBLIC_BASE_PATH"] = "/sync_v1"
        self.assertEqual(get_frontend_base_path(), "/sync_v1")
        self.assertEqual(get_frontend_url("/dashboard"), "http://localhost:3000/sync_v1/dashboard")

        # 2. Configured custom path /hub_v2
        os.environ["NEXT_PUBLIC_BASE_PATH"] = "hub_v2"
        self.assertEqual(get_frontend_base_path(), "/hub_v2")
        self.assertEqual(get_frontend_url("/dashboard"), "http://localhost:3000/hub_v2/dashboard")

        # 3. Root path / empty
        os.environ["NEXT_PUBLIC_BASE_PATH"] = ""
        self.assertEqual(get_frontend_base_path(), "")
        self.assertEqual(get_frontend_url("/dashboard"), "http://localhost:3000/dashboard")

        # Reset to /sync_v1
        os.environ["NEXT_PUBLIC_BASE_PATH"] = "/sync_v1"
        self.assertEqual(get_frontend_base_path(), "/sync_v1")

    def test_r1_dynamic_base_path_edge_cases(self):
        """Adversarial testing of base path formatting variants and subpaths."""
        test_cases = [
            ("/sync_v1/", "/sync_v1"),
            ("/sync_v1///", "/sync_v1"),
            ("sync_v1", "/sync_v1"),
            ("sync_v1/", "/sync_v1"),
            ("  /sync_v1/  ", "/sync_v1"),
            ("/", ""),
            ("   ", ""),
            ("", ""),
            ("/custom_base/v2/", "/custom_base/v2"),
        ]
        for raw_val, expected_base in test_cases:
            os.environ["NEXT_PUBLIC_BASE_PATH"] = raw_val
            resolved_base = get_frontend_base_path()
            self.assertEqual(resolved_base, expected_base, f"Failed for raw='{raw_val}'")

            url = get_frontend_url("/dashboard")
            expected_url = f"http://localhost:3000{expected_base}/dashboard"
            self.assertEqual(url, expected_url, f"Failed URL for raw='{raw_val}'")

        # Reset
        os.environ["NEXT_PUBLIC_BASE_PATH"] = "/sync_v1"

    def test_r1_login_and_auth_urls_include_base_path(self):
        """Verify auth endpoints include configured base path."""
        os.environ["NEXT_PUBLIC_BASE_PATH"] = "/sync_v1"
        # Test frontend callback URL generation
        callback_url = get_frontend_url("/api/auth/callback")
        self.assertEqual(callback_url, "http://localhost:3000/sync_v1/api/auth/callback")

        # Test dashboard redirect URL generation
        dash_url = get_frontend_url("/dashboard")
        self.assertEqual(dash_url, "http://localhost:3000/sync_v1/dashboard")

        # Test home redirect URL generation
        home_url = get_frontend_url("/")
        self.assertEqual(home_url, "http://localhost:3000/sync_v1/")

    def test_r1_backend_public_url_resolution(self):
        """Verify backend public URL helper handles trailing slashes and environment variables."""
        os.environ["BACKEND_PUBLIC_URL"] = "https://api.sync.example.org/"
        self.assertEqual(get_backend_public_url(), "https://api.sync.example.org")

        os.environ["BACKEND_PUBLIC_URL"] = "http://localhost:8000"
        self.assertEqual(get_backend_public_url(), "http://localhost:8000")

    # =========================================================================
    # R2. Fix Real-time Task Updates, SSE Streaming & Concurrency
    # =========================================================================

    def test_r2_realtime_task_creation_event_emission(self):
        """Verify creating a task emits a real-time event that a connected client receives."""
        async def run_async_test():
            # 1. Connect a client to SSE event hub
            q = await event_hub.register(email="ar@example.org")

            # 2. Post a new task via API
            task_payload = {
                "title": "WCAG 2.2 Form Label Verification",
                "description": "Ensure every form element has accessible ARIA label.",
                "status": "todo",
                "priority": "high",
                "email": "ar@example.org",
                "assigneeIds": ["ar@example.org"],
                "start": "2026-08-25",
                "due": "2026-08-28",
            }
            res = self.client.post("/api/tasks", json=task_payload)
            self.assertEqual(res.status_code, 200)
            data = res.json()
            self.assertEqual(data["status"], "success")
            self.assertIn("task_id", data)

            # 3. Client receives event from queue
            event_raw = await asyncio.wait_for(q.get(), timeout=2.0)
            event = json.loads(event_raw)
            self.assertEqual(event["event"], "task_created")
            self.assertEqual(event["task"]["title"], "WCAG 2.2 Form Label Verification")
            self.assertEqual(event["task"]["email"], "ar@example.org")
            self.assertEqual(event["task"]["priority"], "high")

            # Unregister queue
            await event_hub.unregister(q)

        asyncio.run(run_async_test())

    def test_r2_multi_user_task_propagation(self):
        """Verify multi-user scenario: targeted user receives task, other user does not, global listener receives all."""
        async def run_multi_user_test():
            q_user1 = await event_hub.register(email="user1@example.org")
            q_user2 = await event_hub.register(email="user2@example.org")
            q_global = await event_hub.register(email=None)  # Broadcast listener

            # Create task for user1
            task_payload = {
                "title": "User1 Specific Task",
                "status": "todo",
                "priority": "medium",
                "email": "user1@example.org",
                "assigneeIds": ["user1@example.org"],
            }
            res = self.client.post("/api/tasks", json=task_payload)
            self.assertEqual(res.status_code, 200)

            # user1 and global must receive it
            ev1_raw = await asyncio.wait_for(q_user1.get(), timeout=2.0)
            ev1 = json.loads(ev1_raw)
            self.assertEqual(ev1["task"]["title"], "User1 Specific Task")

            ev_global_raw = await asyncio.wait_for(q_global.get(), timeout=2.0)
            ev_global = json.loads(ev_global_raw)
            self.assertEqual(ev_global["task"]["title"], "User1 Specific Task")

            # user2 queue must be empty
            self.assertTrue(q_user2.empty())

            # Cleanup
            await event_hub.unregister(q_user1)
            await event_hub.unregister(q_user2)
            await event_hub.unregister(q_global)

        asyncio.run(run_multi_user_test())

    def test_r2_task_status_update_event_emission(self):
        """Verify updating task status emits task_updated real-time event."""
        async def run_status_test():
            # Create a task first
            res = self.client.post(
                "/api/tasks",
                json={"title": "Task Status Test", "email": "test@example.org", "status": "todo"},
            )
            task_id = res.json()["task_id"]

            q = await event_hub.register(email="test@example.org")

            # Update status to done
            update_res = self.client.put(
                f"/api/tasks/{task_id}/status", json={"status": "done"}
            )
            self.assertEqual(update_res.status_code, 200)
            self.assertEqual(update_res.json()["new_status"], "done")

            # Receive real-time update
            event_raw = await asyncio.wait_for(q.get(), timeout=2.0)
            event = json.loads(event_raw)
            self.assertEqual(event["event"], "task_updated")
            self.assertEqual(event["task"]["status"], "done")

            await event_hub.unregister(q)

        asyncio.run(run_status_test())

    def test_r2_task_deletion_event_emission(self):
        """Verify deleting a task emits task_deleted real-time event."""
        async def run_delete_test():
            # Create task
            res = self.client.post(
                "/api/tasks",
                json={"title": "Task To Delete", "email": "del@example.org", "status": "todo"},
            )
            task_id = res.json()["task_id"]

            q = await event_hub.register(email="del@example.org")

            # Delete task
            del_res = self.client.delete(f"/api/tasks/{task_id}")
            self.assertEqual(del_res.status_code, 200)
            self.assertEqual(del_res.json()["status"], "success")

            # Receive real-time deletion event
            event_raw = await asyncio.wait_for(q.get(), timeout=2.0)
            event = json.loads(event_raw)
            self.assertEqual(event["event"], "task_deleted")
            self.assertEqual(str(event["task"]["id"]), str(task_id))

            await event_hub.unregister(q)

        asyncio.run(run_delete_test())

    def test_r2_concurrent_sse_subscribers_lock_safety(self):
        """Stress-test RealtimeEventHub with rapid concurrent subscriber registrations and event dispatches."""
        async def run_concurrent_test():
            num_clients = 25
            queues = []
            for i in range(num_clients):
                q = await event_hub.register(email=f"client{i}@example.org")
                queues.append((f"client{i}@example.org", q))

            # Broadcast event to all
            await event_hub.emit_task_event("task_created", {"id": "999", "title": "Broadcast Test Task"})

            # Verify all received
            for email, q in queues:
                raw_ev = await asyncio.wait_for(q.get(), timeout=2.0)
                ev = json.loads(raw_ev)
                self.assertEqual(ev["event"], "task_created")
                self.assertEqual(ev["task"]["id"], "999")

            # Concurrent unregister
            for _, q in queues:
                await event_hub.unregister(q)

        asyncio.run(run_concurrent_test())

    def test_r2_sse_stream_proxy_headers(self):
        """Verify SSE endpoint sets correct headers to prevent buffering and caching behind reverse proxies."""
        from main import tasks_stream

        async def verify_stream():
            response = await tasks_stream(email="test@example.org")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.media_type, "text/event-stream")
            self.assertIn("no-cache", response.headers.get("Cache-Control", response.headers.get("cache-control", "")))
            self.assertEqual(response.headers.get("X-Accel-Buffering", response.headers.get("x-accel-buffering")), "no")

            # Safely verify first event from iterator without infinite blocking
            gen = response.body_iterator
            first_chunk = await gen.__anext__()
            self.assertIn('"event": "connected"', first_chunk)
            self.assertIn('"email": "test@example.org"', first_chunk)
            await gen.aclose()

        asyncio.run(verify_stream())

    # =========================================================================
    # R3. Fix Meeting Approval Email Template & Application Logic
    # =========================================================================

    def test_r3_generate_meeting_approval_html_validity(self):
        """Verify meeting approval email HTML is valid HTML5, well-formed, and contains actionable links."""
        meeting_id = 42
        title = "VIP Strategy Session <Q3 & Q4> & 'Budget Review'"
        vip_email = "vip.director@example.org"
        base_url = "https://syncstaging.example.org"

        html_output = generate_meeting_approval_html(
            meeting_id=meeting_id,
            title=title,
            vip_email=vip_email,
            base_url=base_url,
        )

        # 1. Structure checks
        self.assertTrue(html_output.startswith("<!DOCTYPE html>"))
        self.assertIn('<html lang="en">', html_output)
        self.assertIn("<meta charset=\"UTF-8\">", html_output)
        self.assertIn("<title>", html_output)
        self.assertIn("</html>", html_output)

        # 2. XSS and escaping checks
        self.assertNotIn("<script>", html_output)
        self.assertIn("VIP Strategy Session &lt;Q3 &amp; Q4&gt; &amp; &#x27;Budget Review&#x27;", html_output)

        # 3. Actionable Links (signed token is required)
        confirm_needle = "/api/meetings/42/respond?email=vip.director%40example.org&action=confirm&token="
        reject_needle = "/api/meetings/42/respond?email=vip.director%40example.org&action=reject&token="
        html_unescaped = html_output.replace("&amp;", "&")
        self.assertIn(confirm_needle, html_unescaped)
        self.assertIn(reject_needle, html_unescaped)

        # 4. HTML Parser validation
        parser = SimpleHTMLValidator()
        parser.feed(html_output)
        self.assertTrue(parser.has_doctype)
        confirm_links = [l for l in parser.links if "action=confirm" in l]
        reject_links = [l for l in parser.links if "action=reject" in l]
        self.assertTrue(confirm_links)
        self.assertTrue(reject_links)
        self.assertTrue(all("token=" in l for l in confirm_links))
        self.assertTrue(all("token=" in l for l in reject_links))

    def test_r3_meeting_approval_response_flow(self):
        """Verify VIP approval links perform status transition and return valid HTML with dynamic planner link."""
        os.environ["NEXT_PUBLIC_BASE_PATH"] = "/sync_v1"

        # 1. Create a meeting in DB
        meeting = models.MeetingEvent(
            title="VIP Budget Sign-off",
            status="Pending VIP Approval",
            location="Microsoft Teams",
            organizer_email="pm@example.org",
        )
        self.db.add(meeting)
        self.db.commit()
        self.db.refresh(meeting)

        vip_task = models.Task(
            meeting_id=meeting.id,
            title="VIP attend",
            status="todo",
            priority="high",
            source_type="meeting",
            source_id=str(meeting.id),
        )
        self.db.add(vip_task)
        self.db.commit()
        self.db.refresh(vip_task)
        self.db.add(models.TaskAssignment(task_id=vip_task.id, email="vip@example.org", is_vip=True))
        self.db.commit()

        def respond_url(action):
            tok = sign_vip_respond_token(meeting.id, "vip@example.org", action)
            return f"/api/meetings/{meeting.id}/respond?email=vip@example.org&action={action}&token={tok}"

        # 2. Confirm action
        res = self.client.get(respond_url("confirm"))
        self.assertEqual(res.status_code, 200)
        self.assertIn("<!DOCTYPE html>", res.text)
        self.assertIn("confirmed the meeting: VIP Budget Sign-off", res.text)
        # Check return URL includes dynamic base path
        self.assertIn("http://localhost:3000/sync_v1/schedule", res.text)

        # Verify DB updated
        self.db.refresh(meeting)
        self.assertEqual(meeting.status, "Scheduled")

        # 3. Reject action (case-insensitive)
        res_reject = self.client.get(respond_url("REJECT"))
        self.assertEqual(res_reject.status_code, 200)
        self.assertIn("rejected the meeting: VIP Budget Sign-off", res_reject.text)
        self.db.refresh(meeting)
        self.assertEqual(meeting.status, "Cancelled")

        # 4. Action aliases: decline, approve, accept, cancel
        res_decline = self.client.get(respond_url("decline"))
        self.assertEqual(res_decline.status_code, 200)
        self.assertIn("rejected the meeting: VIP Budget Sign-off", res_decline.text)

        res_approve = self.client.get(respond_url("approve"))
        self.assertEqual(res_approve.status_code, 200)
        self.assertIn("confirmed the meeting: VIP Budget Sign-off", res_approve.text)

        res_cancel = self.client.get(respond_url("cancel"))
        self.assertEqual(res_cancel.status_code, 200)
        self.assertIn("rejected the meeting: VIP Budget Sign-off", res_cancel.text)

        # 5. Invalid action check
        res_invalid = self.client.get(
            f"/api/meetings/{meeting.id}/respond?email=vip@example.org&action=unknown_act"
        )
        self.assertEqual(res_invalid.status_code, 400)
        self.assertIn("Invalid Action", res_invalid.text)

        # 6. Non-existent meeting check
        res_404 = self.client.get(
            "/api/meetings/99999/respond?email=vip@example.org&action=confirm"
        )
        self.assertEqual(res_404.status_code, 404)
        self.assertIn("Meeting Not Found", res_404.text)

    def test_r1_base_path_env_precedence_and_fallbacks(self):
        """Verify precedence: FRONTEND_BASE_PATH -> NEXT_PUBLIC_BASE_PATH -> BASE_PATH."""
        if "FRONTEND_BASE_PATH" in os.environ:
            del os.environ["FRONTEND_BASE_PATH"]
        if "NEXT_PUBLIC_BASE_PATH" in os.environ:
            del os.environ["NEXT_PUBLIC_BASE_PATH"]
        os.environ["BASE_PATH"] = "/custom_base"
        self.assertEqual(get_frontend_base_path(), "/custom_base")

        os.environ["NEXT_PUBLIC_BASE_PATH"] = "/public_base"
        self.assertEqual(get_frontend_base_path(), "/public_base")

        os.environ["FRONTEND_BASE_PATH"] = "/override_base"
        self.assertEqual(get_frontend_base_path(), "/override_base")

        del os.environ["FRONTEND_BASE_PATH"]
        del os.environ["BASE_PATH"]
        os.environ["NEXT_PUBLIC_BASE_PATH"] = "/sync_v1"

    def test_r1_frontend_url_nested_paths_and_query_strings(self):
        """Verify get_frontend_url handles nested paths and query strings accurately."""
        os.environ["NEXT_PUBLIC_BASE_PATH"] = "/sync_v1"
        url = get_frontend_url("/projects/42/tasks?view=board&priority=high")
        self.assertEqual(
            url,
            "http://localhost:3000/sync_v1/projects/42/tasks?view=board&priority=high",
        )
        self.assertEqual(get_frontend_url(""), "http://localhost:3000/sync_v1")
        self.assertEqual(get_frontend_url("/"), "http://localhost:3000/sync_v1/")

    def test_r2_multi_user_project_filtering(self):
        """Verify subscriber filtering by project_id only receives events for that specific project."""
        async def run_project_filter_test():
            q_proj10 = await event_hub.register(project_id=10)
            q_proj20 = await event_hub.register(project_id=20)

            await event_hub.emit_task_event("task_created", {"id": "1001", "title": "Proj 10 Task"}, project_id=10)

            ev_proj10_raw = await asyncio.wait_for(q_proj10.get(), timeout=2.0)
            ev_proj10 = json.loads(ev_proj10_raw)
            self.assertEqual(ev_proj10["task"]["title"], "Proj 10 Task")

            self.assertTrue(q_proj20.empty())

            await event_hub.unregister(q_proj10)
            await event_hub.unregister(q_proj20)

        asyncio.run(run_project_filter_test())

    def test_r2_full_task_update_event_emission(self):
        """Verify updating task details via PUT /api/tasks/{task_id} emits task_updated event."""
        async def run_full_update_test():
            res = self.client.post(
                "/api/tasks",
                json={"title": "Original Title", "email": "editor@example.org", "status": "todo"},
            )
            task_id = res.json()["task_id"]

            q = await event_hub.register(email="editor@example.org")

            update_res = self.client.put(
                f"/api/tasks/{task_id}",
                json={"title": "Updated Title", "priority": "high", "due": "2026-09-01"},
            )
            self.assertEqual(update_res.status_code, 200)

            event_raw = await asyncio.wait_for(q.get(), timeout=2.0)
            event = json.loads(event_raw)
            self.assertEqual(event["event"], "task_updated")
            self.assertEqual(event["task"]["priority"], "high")

            await event_hub.unregister(q)

        asyncio.run(run_full_update_test())

    def test_r2_admin_delete_task_realtime_propagation(self):
        """Verify admin deletion of tasks broadcasts real-time task_deleted event."""
        async def run_admin_delete_test():
            res = self.client.post(
                "/api/tasks",
                json={"title": "Admin Delete Target", "email": "admintarget@example.org", "status": "todo"},
            )
            task_id = res.json()["task_id"]

            q = await event_hub.register(email="admintarget@example.org")

            # Simulate admin deletion
            del_res = self.client.delete(
                f"/api/tasks/{task_id}"
            )
            self.assertEqual(del_res.status_code, 200)

            event_raw = await asyncio.wait_for(q.get(), timeout=2.0)
            event = json.loads(event_raw)
            self.assertEqual(event["event"], "task_deleted")
            self.assertEqual(str(event["task"]["id"]), str(task_id))

            await event_hub.unregister(q)

        asyncio.run(run_admin_delete_test())

    def test_r2_api_approve_and_decline_meeting_realtime_emission(self):
        """Verify approving and declining a meeting emits real-time task_updated events for attendee tasks."""
        async def run_approve_decline_test():
            meeting = models.MeetingEvent(
                title="VIP Realtime Test Meeting",
                status="Pending VIP Approval",
                location="Teams",
                organizer_email="organizer@example.org",
            )
            self.db.add(meeting)
            self.db.commit()
            self.db.refresh(meeting)

            att = models.AttendeeTask(
                meeting_id=meeting.id,
                email="att1@example.org",
                is_vip=True,
                task_description="Review Q4 Roadmap",
            )
            self.db.add(att)
            self.db.commit()
            self.db.refresh(att)

            q = await event_hub.register(email="att1@example.org")

            # Mock authentication token for approve
            from auth import server_sessions
            server_sessions["mock_test_session"] = {
                "user": {"preferred_username": "organizer@example.org", "name": "Organizer"},
                "token": "mock_token",
            }
            cookies = {"session_id": "mock_test_session"}

            # 1. Approve meeting
            appr_res = self.client.post(
                "/api/approve-meeting",
                json={"meeting_id": meeting.id},
                cookies=cookies,
            )
            self.assertEqual(appr_res.status_code, 200)

            ev1_raw = await asyncio.wait_for(q.get(), timeout=2.0)
            ev1 = json.loads(ev1_raw)
            self.assertEqual(ev1["event"], "task_updated")
            self.assertEqual(ev1["task"]["status"], "done")
            self.assertEqual(ev1["task"]["meetingStatus"], "Scheduled")

            # 2. Decline meeting
            decl_res = self.client.post(
                "/api/decline-meeting",
                json={"meeting_id": meeting.id, "remark": "Schedule conflict"},
                cookies=cookies,
            )
            self.assertEqual(decl_res.status_code, 200)

            ev2_raw = await asyncio.wait_for(q.get(), timeout=2.0)
            ev2 = json.loads(ev2_raw)
            self.assertEqual(ev2["event"], "task_updated")
            self.assertEqual(ev2["task"]["meetingStatus"], "Declined")

            await event_hub.unregister(q)

        asyncio.run(run_approve_decline_test())

    def test_r2_admin_delete_meeting_tasks_cleanup_and_emission(self):
        """Verify admin deletion of a meeting deletes attendee tasks and emits task_deleted events."""
        async def run_admin_del_meeting_test():
            meeting = models.MeetingEvent(
                title="Admin Delete Meeting Target",
                status="Scheduled",
                organizer_email="admin_target@example.org",
            )
            self.db.add(meeting)
            self.db.commit()
            self.db.refresh(meeting)

            att = models.AttendeeTask(
                meeting_id=meeting.id,
                email="att_del@example.org",
                task_description="Target Attendee Task",
            )
            self.db.add(att)
            self.db.commit()
            self.db.refresh(att)
            task_id = att.id

            q = await event_hub.register(email="att_del@example.org")

            # Simulate admin deletion
            del_res = self.client.delete(f"/api/admin/meetings/{meeting.id}")
            self.assertEqual(del_res.status_code, 200)
            self.assertEqual(del_res.json()["status"], "deleted")

            ev_raw = await asyncio.wait_for(q.get(), timeout=2.0)
            ev = json.loads(ev_raw)
            self.assertEqual(ev["event"], "task_deleted")
            self.assertEqual(str(ev["task"]["id"]), str(task_id))

            # Confirm DB record removed
            deleted_task = self.db.query(models.AttendeeTask).filter(models.AttendeeTask.id == task_id).first()
            self.assertIsNone(deleted_task)

            await event_hub.unregister(q)

        asyncio.run(run_admin_del_meeting_test())

    def test_r3_calculate_meeting_times_soft_conflict_without_end_time(self):
        """Verify calculate_custom_meeting_times handles pending meetings with missing end_time gracefully."""
        from datetime import datetime, timedelta
        from graph import calculate_custom_meeting_times

        now = datetime.utcnow()
        pending_meetings = [
            {
                "title": "Pending Meeting Without End Time",
                "start": now.strftime("%Y-%m-%dT10:00:00Z"),
                "end": (now + timedelta(hours=1)).strftime("%Y-%m-%dT11:00:00Z"),
            },
            {
                "title": "Pending Meeting With Empty End Time",
                "start": now.strftime("%Y-%m-%dT14:00:00Z"),
                "end": "",
            },
            {
                "title": "Pending Meeting With Malformed Time",
                "start": "not-a-date",
                "end": "not-a-date",
            }
        ]

        result = calculate_custom_meeting_times(
            user_token="mock_token",
            attendees=[{"email": "test@example.org", "is_vip": True}],
            duration="PT30M",
            protect_lunch=True,
            date=now.strftime("%Y-%m-%d"),
            time="10:00",
            mode="nearest",
            pending_meetings=pending_meetings,
        )

        self.assertIn("meetingTimeSuggestions", result)
        self.assertIsInstance(result["meetingTimeSuggestions"], list)

    def test_r1_base_path_extended_slash_variants(self):
        """Verify dynamic basePath resolution handles leading/trailing multi-slashes."""
        slash_cases = [
            ("///sync_v1///", "/sync_v1"),
            ("////", ""),
            ("///custom/hub///", "/custom/hub"),
            ("   /sync_v1   ", "/sync_v1"),
        ]
        for raw, expected in slash_cases:
            os.environ["NEXT_PUBLIC_BASE_PATH"] = raw
            self.assertEqual(get_frontend_base_path(), expected)

        # Reset
        os.environ["NEXT_PUBLIC_BASE_PATH"] = "/sync_v1"

    # =========================================================================
    # R4. Production Readiness & Logging Verification
    # =========================================================================

    def test_r4_production_logging_and_no_hardcoding(self):
        """Verify structured logs are emitted for auth, tasks, and approval flows without hardcoded URLs."""
        with self.assertLogs("sync_internal.api", level="INFO") as cm:
            # 1. Login flow log
            get_frontend_url("/dashboard")

            # 2. Task creation log
            self.client.post(
                "/api/tasks",
                json={"title": "Logging Test Task", "email": "logger@example.org"},
            )

            # 3. Meeting response log
            meeting = models.MeetingEvent(
                title="Log Verification Meeting",
                status="Pending VIP Approval",
            )
            self.db.add(meeting)
            self.db.commit()
            self.db.refresh(meeting)

            vip_task = models.Task(
                meeting_id=meeting.id,
                title="VIP attend",
                status="todo",
                priority="high",
                source_type="meeting",
                source_id=str(meeting.id),
            )
            self.db.add(vip_task)
            self.db.commit()
            self.db.refresh(vip_task)
            self.db.add(models.TaskAssignment(task_id=vip_task.id, email="logger@example.org", is_vip=True))
            self.db.commit()

            tok = sign_vip_respond_token(meeting.id, "logger@example.org", "confirm")
            self.client.get(
                f"/api/meetings/{meeting.id}/respond?email=logger@example.org&action=confirm&token={tok}"
            )

            log_output = "\n".join(cm.output)
            self.assertIn("[Tasks] Creating manual task", log_output)
            self.assertIn("[RealtimeEventHub] Dispatched event 'task_created'", log_output)
            self.assertIn("[MeetingResponse] Received VIP response", log_output)
            self.assertIn("Resolved dynamic frontend URL", log_output)

    # =========================================================================
    # R5. Backend Security, Multi-User Isolation & Extended Admin APIs
    # =========================================================================

    def test_r5_unauthenticated_requests_rejected_with_401(self):
        """Verify unauthenticated requests to protected endpoints return 401 Unauthorized."""
        anon_client = TestClient(app)

        # 1. Tasks endpoints
        res = anon_client.get("/api/tasks")
        self.assertEqual(res.status_code, 401)

        res = anon_client.post("/api/tasks", json={"title": "Unauth Task"})
        self.assertEqual(res.status_code, 401)

        res = anon_client.put("/api/tasks/1", json={"title": "Unauth Task"})
        self.assertEqual(res.status_code, 401)

        res = anon_client.put("/api/tasks/1/status", json={"status": "done"})
        self.assertEqual(res.status_code, 401)

        res = anon_client.delete("/api/tasks/1")
        self.assertEqual(res.status_code, 401)

        # 2. Notifications & Meetings & Notes
        res = anon_client.get("/api/notifications")
        self.assertEqual(res.status_code, 401)

        res = anon_client.get("/api/meetings")
        self.assertEqual(res.status_code, 401)

        res = anon_client.get("/api/pending-approvals")
        self.assertEqual(res.status_code, 401)

        res = anon_client.get("/api/meetings/1/notes")
        self.assertEqual(res.status_code, 401)

        res = anon_client.post("/api/approve-meeting", json={"meeting_id": 1})
        self.assertEqual(res.status_code, 401)

        res = anon_client.post("/api/decline-meeting", json={"meeting_id": 1})
        self.assertEqual(res.status_code, 401)

        res = anon_client.get("/api/admin/check")
        self.assertEqual(res.status_code, 401)

    def test_r5_task_multi_user_isolation_and_ownership_enforcement(self):
        """Verify strict tenant isolation: User B cannot view, modify, or delete User A's tasks."""
        client_a = TestClient(app)
        client_a.headers.update({"x-test-user": "alice@example.org"})

        client_b = TestClient(app)
        client_b.headers.update({"x-test-user": "bob@example.org"})

        # 1. Alice creates a task
        res_a = client_a.post("/api/tasks", json={
            "title": "Alice Confidential Task",
            "description": "Proprietary research notes",
            "priority": "high",
            "status": "todo"
        })
        self.assertEqual(res_a.status_code, 200)
        alice_task_id = res_a.json()["task_id"]

        # 2. Bob creates a task
        res_b = client_b.post("/api/tasks", json={
            "title": "Bob Public Task",
            "priority": "medium",
            "status": "todo"
        })
        self.assertEqual(res_b.status_code, 200)
        bob_task_id = res_b.json()["task_id"]

        # 3. Bob queries /api/tasks: Must NOT see Alice's task
        b_tasks = client_b.get("/api/tasks").json()
        b_task_ids = [t["id"] for t in b_tasks]
        self.assertIn(str(bob_task_id), b_task_ids)
        self.assertNotIn(str(alice_task_id), b_task_ids)

        # 4. Bob attempts IDOR query override: ?email=alice@example.org
        b_override = client_b.get("/api/tasks?email=alice@example.org").json()
        b_override_ids = [t["id"] for t in b_override]
        self.assertNotIn(str(alice_task_id), b_override_ids)

        # 5. Bob attempts unauthorized mutation on Alice's task -> 403 Forbidden
        res_hack_update = client_b.put(f"/api/tasks/{alice_task_id}", json={"title": "Hacked Title"})
        self.assertEqual(res_hack_update.status_code, 403)

        res_hack_status = client_b.put(f"/api/tasks/{alice_task_id}/status", json={"status": "done"})
        self.assertEqual(res_hack_status.status_code, 403)

        res_hack_delete = client_b.delete(f"/api/tasks/{alice_task_id}")
        self.assertEqual(res_hack_delete.status_code, 403)

        # 6. Alice successfully mutates and deletes her own task
        res_alice_status = client_a.put(f"/api/tasks/{alice_task_id}/status", json={"status": "done"})
        self.assertEqual(res_alice_status.status_code, 200)

        res_alice_delete = client_a.delete(f"/api/tasks/{alice_task_id}")
        self.assertEqual(res_alice_delete.status_code, 200)

    def test_r5_task_isolation_holds_with_project_and_assignor_filters(self):
        """Project_id / assignor_email query params must not leak another user's tasks."""
        client_a = TestClient(app)
        client_a.headers.update({"x-test-user": "alice.iso@example.org"})
        client_b = TestClient(app)
        client_b.headers.update({"x-test-user": "bob.iso@example.org"})

        project = models.MeetingEvent(
            title="Shared Isolation Project",
            status="Scheduled",
            is_project=True,
            organizer_email="alice.iso@example.org",
        )
        self.db.add(project)
        self.db.commit()
        self.db.refresh(project)

        created = client_a.post("/api/tasks", json={
            "title": "Alice project secret",
            "project_id": project.id,
            "assignees": ["alice.iso@example.org"],
        })
        self.assertEqual(created.status_code, 200)
        secret_id = str(created.json()["task_id"])

        bob_by_project_res = client_b.get(f"/api/tasks?project_id={project.id}")
        if bob_by_project_res.status_code == 403:
            self.assertEqual(bob_by_project_res.status_code, 403)
        else:
            self.assertEqual(bob_by_project_res.status_code, 200)
            self.assertNotIn(secret_id, [str(t["id"]) for t in bob_by_project_res.json()])

        bob_by_assignor = client_b.get("/api/tasks?assignor_email=alice.iso@example.org").json()
        self.assertNotIn(secret_id, [str(t["id"]) for t in bob_by_assignor])

        alice_own = client_a.get("/api/tasks").json()
        self.assertIn(secret_id, [str(t["id"]) for t in alice_own])

    def test_pending_vip_slot_stays_available_with_soft_conflict(self):
        """Not-yet-accepted holds remain bookable and are flagged as possible conflicts."""
        from graph import calculate_custom_meeting_times

        result = calculate_custom_meeting_times(
            "mock_token",
            [{"email": "bob@example.org"}],
            "PT1H",
            False,
            "2026-09-01",
            "11:00",
            "nearest",
            [{
                "title": "VIP Hold",
                "start": "2026-09-01T05:30:00Z",
                "end": "2026-09-01T06:30:00Z",
                "soft": True,
            }],
            organizer_email="alice@example.org",
        )
        suggestions = result["meetingTimeSuggestions"]
        hit = next(
            (s for s in suggestions if s["meetingTimeSlot"]["start"]["dateTime"].startswith("2026-09-01T05:30")),
            None,
        )
        self.assertIsNotNone(hit)
        self.assertTrue(hit.get("softConflict"))
        self.assertIn("conflict", (hit.get("conflictReason") or "").lower())

        hard = calculate_custom_meeting_times(
            "mock_token",
            [{"email": "bob@example.org"}],
            "PT1H",
            False,
            "2026-09-01",
            "11:00",
            "nearest",
            [{
                "title": "Confirmed",
                "start": "2026-09-01T05:30:00Z",
                "end": "2026-09-01T06:30:00Z",
            }],
            organizer_email="alice@example.org",
        )
        hard_starts = [s["meetingTimeSlot"]["start"]["dateTime"] for s in hard["meetingTimeSuggestions"]]
        self.assertFalse(any(s.startswith("2026-09-01T05:30") for s in hard_starts))

    def test_admin_user_overview_export_payload(self):
        """Admin dossier returns assigned tasks and attended meetings; non-admins are forbidden."""
        from datetime import datetime

        worker = models.User(email="dossier.worker@example.org", name="Dossier Worker", role="Standard")
        self.db.add(worker)
        task = models.Task(title="Worker Assigned Task", status="todo", assignor_email="admin@example.org")
        self.db.add(task)
        self.db.commit()
        self.db.refresh(task)
        self.db.add(models.TaskAssignment(task_id=task.id, email="dossier.worker@example.org"))

        meeting = models.MeetingEvent(
            title="Worker Attended Sync",
            status="Scheduled",
            organizer_email="admin@example.org",
            start_time=datetime.utcnow(),
            is_project=False,
        )
        self.db.add(meeting)
        self.db.commit()
        self.db.refresh(meeting)
        attend = models.Task(title="Attend Worker Attended Sync", meeting_id=meeting.id, status="todo")
        self.db.add(attend)
        self.db.commit()
        self.db.refresh(attend)
        self.db.add(models.TaskAssignment(task_id=attend.id, email="dossier.worker@example.org"))
        self.db.commit()

        outsider = TestClient(app)
        outsider.headers.update({"x-test-user": "regular.user@example.org"})
        self.assertEqual(
            outsider.get("/api/admin/users/overview?email=dossier.worker@example.org").status_code,
            403,
        )

        res = self.client.get("/api/admin/users/overview?email=dossier.worker@example.org")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["user"]["email"], "dossier.worker@example.org")
        self.assertGreaterEqual(data["summary"]["tasks_assigned"], 1)
        self.assertIn("Worker Assigned Task", [t["title"] for t in data["tasks_assigned"]])
        self.assertGreaterEqual(data["summary"]["meetings_attended"], 1)
        self.assertIn("Worker Attended Sync", [m["title"] for m in data["meetings_attended"]])

    def test_r5_notification_multi_user_isolation(self):
        """Verify notifications are strictly partitioned per user."""
        from datetime import datetime
        notif_alice = models.Notification(email="alice@example.org", message="Alice private alert", is_read=False, created_at=datetime.utcnow().isoformat())
        notif_bob = models.Notification(email="bob@example.org", message="Bob private alert", is_read=False, created_at=datetime.utcnow().isoformat())
        self.db.add(notif_alice)
        self.db.add(notif_bob)
        self.db.commit()
        self.db.refresh(notif_alice)
        self.db.refresh(notif_bob)

        client_alice = TestClient(app)
        client_alice.headers.update({"x-test-user": "alice@example.org"})

        # 1. Alice only sees her own notification
        alice_notifs = client_alice.get("/api/notifications").json()
        alice_msgs = [n["message"] for n in alice_notifs]
        self.assertIn("Alice private alert", alice_msgs)
        self.assertNotIn("Bob private alert", alice_msgs)

        # 2. Alice tries to pass ?email=bob@example.org -> should still receive only Alice's notifications
        spoofed = client_alice.get("/api/notifications?email=bob@example.org").json()
        spoofed_msgs = [n["message"] for n in spoofed]
        self.assertNotIn("Bob private alert", spoofed_msgs)

        # 3. Alice cannot mark Bob's notification as read
        res_hack_read = client_alice.put(f"/api/notifications/{notif_bob.id}/read")
        self.assertEqual(res_hack_read.status_code, 403)

        # 4. Alice can mark her own notification as read
        res_alice_read = client_alice.put(f"/api/notifications/{notif_alice.id}/read")
        self.assertEqual(res_alice_read.status_code, 200)

    def test_r5_meeting_and_notes_data_isolation(self):
        """Verify meetings and meeting notes are restricted to organizer/attendees."""
        meeting = models.MeetingEvent(
            title="Confidential Budget Strategy",
            status="Scheduled",
            organizer_email="alice@example.org",
            location="Boardroom A"
        )
        self.db.add(meeting)
        self.db.commit()
        self.db.refresh(meeting)

        att = models.AttendeeTask(
            meeting_id=meeting.id,
            email="bob@example.org",
            task_description="Prepare Q4 Forecast"
        )
        self.db.add(att)
        self.db.commit()

        client_alice = TestClient(app)
        client_alice.headers.update({"x-test-user": "alice@example.org"})

        client_eve = TestClient(app)
        client_eve.headers.update({"x-test-user": "eve@example.org"})

        # 1. Eve queries /api/meetings -> must NOT see Confidential Budget Strategy
        eve_meetings = client_eve.get("/api/meetings").json()
        eve_titles = [m["title"] for m in eve_meetings]
        self.assertNotIn("Confidential Budget Strategy", eve_titles)

        # 2. Eve tries /api/meetings?email=alice@example.org -> still does not see it
        eve_spoofed = client_eve.get("/api/meetings?email=alice@example.org").json()
        eve_spoofed_titles = [m["title"] for m in eve_spoofed]
        self.assertNotIn("Confidential Budget Strategy", eve_spoofed_titles)

        # 3. Alice creates a private note
        res_note = client_alice.post(f"/api/meetings/{meeting.id}/notes", json={
            "content": "Secret executive compensation figures",
            "is_private": True
        })
        self.assertEqual(res_note.status_code, 200)

        # 4. Eve tries to read notes for meeting -> 403 Forbidden
        eve_notes = client_eve.get(f"/api/meetings/{meeting.id}/notes")
        self.assertEqual(eve_notes.status_code, 403)

        # 5. Bob (attendee) reads notes -> can read public notes, but private note is filtered out
        client_bob = TestClient(app)
        client_bob.headers.update({"x-test-user": "bob@example.org"})
        bob_notes = client_bob.get(f"/api/meetings/{meeting.id}/notes").json()
        bob_contents = [n["content"] for n in bob_notes]
        self.assertNotIn("Secret executive compensation figures", bob_contents)

    def test_r5_vip_approval_authorization_and_security(self):
        """Verify unauthorized users cannot approve or decline VIP meetings."""
        meeting = models.MeetingEvent(
            title="VIP Strategic Alliance MoU",
            status="Pending VIP Approval",
            organizer_email="organizer@example.org",
        )
        self.db.add(meeting)
        self.db.commit()
        self.db.refresh(meeting)

        vip_task = models.AttendeeTask(
            meeting_id=meeting.id,
            email="vip.director@example.org",
            is_vip=True,
            task_description="Sign off MoU"
        )
        self.db.add(vip_task)
        self.db.commit()

        client_unauth = TestClient(app)
        client_unauth.headers.update({"x-test-user": "unauthorized.user@example.org"})

        client_vip = TestClient(app)
        client_vip.headers.update({"x-test-user": "vip.director@example.org"})

        # 1. Unauthorized user tries to approve -> 403
        res_unauth_appr = client_unauth.post("/api/approve-meeting", json={"meeting_id": meeting.id})
        self.assertEqual(res_unauth_appr.status_code, 403)

        # 2. Unauthorized user tries to decline -> 403
        res_unauth_decl = client_unauth.post("/api/decline-meeting", json={"meeting_id": meeting.id, "remark": "Unauthorized decline"})
        self.assertEqual(res_unauth_decl.status_code, 403)

        # 3. VIP attendee approves -> 200 OK
        res_vip_appr = client_vip.post("/api/approve-meeting", json={"meeting_id": meeting.id})
        self.assertEqual(res_vip_appr.status_code, 200)
        self.assertEqual(res_vip_appr.json()["state"], "Scheduled")

        self.db.refresh(meeting)
        self.assertEqual(meeting.status, "Scheduled")

    def test_r5_extended_admin_endpoints_and_privilege_checks(self):
        """Verify full suite of extended admin APIs: stats, unified tasks, meeting overrides, users, broadcast."""
        client_user = TestClient(app)
        client_user.headers.update({"x-test-user": "regular.user@example.org"})

        client_admin = TestClient(app)
        client_admin.headers.update({"x-test-user": "admin@example.org"})

        # 1. Non-admin access control checks
        self.assertEqual(client_user.get("/api/admin/check").status_code, 403)
        self.assertEqual(client_user.get("/api/admin/stats").status_code, 403)
        self.assertEqual(client_user.get("/api/admin/tasks").status_code, 403)
        self.assertEqual(client_user.get("/api/admin/meetings").status_code, 403)
        self.assertEqual(client_user.get("/api/admin/users").status_code, 403)
        self.assertEqual(client_user.get("/api/admin/users/overview?email=worker1@example.org").status_code, 403)
        self.assertEqual(client_user.post("/api/admin/broadcast", json={"message": "Hack"}).status_code, 403)

        # 2. Admin Check
        res_check = client_admin.get("/api/admin/check")
        self.assertEqual(res_check.status_code, 200)
        self.assertTrue(res_check.json()["is_admin"])
        self.assertEqual(res_check.json()["email"], "admin@example.org")

        # 3. Create sample data for stats and unified tasks
        sample_user = models.User(email="worker1@example.org", name="Worker One", role="Standard", created_at="2026-08-01")
        self.db.add(sample_user)

        sample_meeting = models.MeetingEvent(title="Admin Monitored Sync", status="Pending VIP Approval", organizer_email="worker1@example.org")
        self.db.add(sample_meeting)
        self.db.commit()
        self.db.refresh(sample_meeting)

        sample_att_task = models.AttendeeTask(meeting_id=sample_meeting.id, email="worker1@example.org", is_vip=True, task_description="Review Admin Guidelines", status="todo")
        self.db.add(sample_att_task)

        sample_proj_task = models.ProjectTask(title="Core Architecture Blueprint", status="in-progress", priority="high")
        self.db.add(sample_proj_task)
        self.db.commit()
        self.db.refresh(sample_att_task)
        self.db.refresh(sample_proj_task)

        # 4. Admin Stats
        res_stats = client_admin.get("/api/admin/stats")
        self.assertEqual(res_stats.status_code, 200)
        stats = res_stats.json()
        self.assertIn("total_users", stats)
        self.assertIn("total_meetings", stats)
        self.assertIn("pending_approvals", stats)
        self.assertIn("total_tasks", stats)
        self.assertIn("completed_tasks", stats)
        self.assertEqual(stats["system_health"], "operational")
        self.assertGreaterEqual(stats["total_users"], 1)
        self.assertGreaterEqual(stats["total_tasks"], 2)

        # 5. Unified Admin Tasks: Both AttendeeTask and ProjectTask are returned
        res_tasks = client_admin.get("/api/admin/tasks")
        self.assertEqual(res_tasks.status_code, 200)
        tasks_list = res_tasks.json()
        source_tables = {t["source_table"] for t in tasks_list}
        self.assertIn("attendee_tasks", source_tables)
        self.assertIn("project_tasks", source_tables)

        # 6. Admin Task Update
        res_task_update = client_admin.put(f"/api/admin/tasks/{sample_att_task.id}", json={
            "title": "Updated by Admin",
            "priority": "high",
            "status": "done"
        })
        self.assertEqual(res_task_update.status_code, 200)

        # 7. Admin Meetings Inspection & Status Override
        res_admin_meetings = client_admin.get("/api/admin/meetings")
        self.assertEqual(res_admin_meetings.status_code, 200)
        meeting_titles = [m["title"] for m in res_admin_meetings.json()]
        self.assertIn("Admin Monitored Sync", meeting_titles)

        res_override_status = client_admin.put(f"/api/admin/meetings/{sample_meeting.id}/status", json={
            "status": "Scheduled",
            "remark": "Overridden by Admin"
        })
        self.assertEqual(res_override_status.status_code, 200)
        self.assertEqual(res_override_status.json()["new_status"], "Scheduled")

        # 8. Admin Users List
        res_users = client_admin.get("/api/admin/users")
        self.assertEqual(res_users.status_code, 200)
        user_emails = [u["email"] for u in res_users.json()]
        self.assertIn("worker1@example.org", user_emails)

        # 9. Admin Broadcast Announcement
        res_broadcast = client_admin.post("/api/admin/broadcast", json={
            "message": "Platform maintenance scheduled tonight at 11 PM UTC",
            "level": "warning"
        })
        self.assertEqual(res_broadcast.status_code, 200)
        self.assertEqual(res_broadcast.json()["status"], "success")

        # Verify broadcast notification was recorded for users
        notif = self.db.query(models.Notification).filter(
            models.Notification.email == "worker1@example.org",
            models.Notification.message.contains("Platform maintenance scheduled")
        ).first()
        self.assertIsNotNone(notif)

    def _seed_graph_meeting(self, title="Still on Teams", status="Scheduled", organizer="events@example.org", graph_id=None):
        from datetime import datetime, timedelta
        import uuid
        start = datetime.utcnow() + timedelta(hours=2)
        end = start + timedelta(hours=1)
        meeting = models.MeetingEvent(
            title=title,
            status=status,
            organizer_email=organizer,
            start_time=start,
            end_time=end,
            graph_event_id=graph_id or f"AAMkAD-{uuid.uuid4()}",
            is_project=False,
        )
        self.db.add(meeting)
        self.db.commit()
        self.db.refresh(meeting)
        return meeting, start, end

    def _seed_attendee(self, meeting, email, *, vip=False, rsvp="pending"):
        attend = models.Task(
            meeting_id=meeting.id,
            title=f"Attend: {meeting.title}",
            status="todo",
            source_type="meeting",
            source_id=str(meeting.id),
            priority="high" if vip else "medium",
        )
        self.db.add(attend)
        self.db.commit()
        self.db.refresh(attend)
        assign = models.TaskAssignment(
            task_id=attend.id,
            email=email,
            is_vip=vip,
            rsvp_status=rsvp,
        )
        self.db.add(assign)
        self.db.commit()
        return attend

    def test_sync_calendar_does_not_cancel_when_event_missing_from_view(self):
        """Attendee calendarView IDs differ from the stored organizer id — that is not a cancel."""
        from unittest.mock import patch

        meeting, start, end = self._seed_graph_meeting()
        attend = self._seed_attendee(meeting, "worker1@example.org")

        live_event = {
            "id": meeting.graph_event_id,
            "isCancelled": False,
            "showAs": "busy",
            "subject": meeting.title,
            "start": {"dateTime": start.strftime("%Y-%m-%dT%H:%M:%S"), "timeZone": "UTC"},
            "end": {"dateTime": end.strftime("%Y-%m-%dT%H:%M:%S"), "timeZone": "UTC"},
        }

        with patch("main.is_live_graph_token", return_value=True), \
             patch("main.fetch_user_calendar", return_value=[{"id": "attendee-occurrence-id", "isCancelled": False, "subject": "Unrelated"}]), \
             patch("main.get_graph_event", return_value=live_event):
            res = self.client.get("/api/sync-calendar")
        self.assertEqual(res.status_code, 200)
        self.db.refresh(meeting)
        self.assertEqual(meeting.status, "Scheduled")
        self.db.refresh(attend)
        self.assertEqual(attend.status, "todo")

    def test_sync_calendar_does_not_restore_hub_cancelled_meeting(self):
        """Cancel in Sync must stick even if Teams still returns a live copy (Graph cancel lag/fail)."""
        from unittest.mock import patch

        meeting, start, end = self._seed_graph_meeting(status="Cancelled")
        attend = self._seed_attendee(meeting, "worker1@example.org")
        attend.status = "cancelled"
        self.db.commit()

        live_event = {
            "id": meeting.graph_event_id,
            "isCancelled": False,
            "showAs": "busy",
            "subject": meeting.title,
            "start": {"dateTime": start.strftime("%Y-%m-%dT%H:%M:%S"), "timeZone": "UTC"},
            "end": {"dateTime": end.strftime("%Y-%m-%dT%H:%M:%S"), "timeZone": "UTC"},
        }

        with patch("main.is_live_graph_token", return_value=True), \
             patch("main.fetch_user_calendar", return_value=[]), \
             patch("main.get_graph_event", return_value=live_event), \
             patch("main.cancel_graph_event", return_value=True) as cancel_mock:
            res = self.client.get("/api/sync-calendar")
        self.assertEqual(res.status_code, 200)
        self.db.refresh(meeting)
        self.assertEqual(meeting.status, "Cancelled")
        self.db.refresh(attend)
        self.assertEqual(attend.status, "cancelled")
        cancel_mock.assert_called()

        with patch("main.is_live_graph_token", return_value=True), \
             patch("main.fetch_user_calendar", return_value=[]), \
             patch("main.get_graph_event", return_value=None), \
             patch("main.cancel_graph_event", return_value=True):
            res_keep = self.client.get("/api/sync-calendar")
        self.assertEqual(res_keep.status_code, 200)
        self.db.refresh(meeting)
        self.assertEqual(meeting.status, "Cancelled")

    def test_sync_calendar_cancels_when_teams_marks_isCancelled(self):
        from unittest.mock import patch

        meeting, start, end = self._seed_graph_meeting()
        attend = self._seed_attendee(meeting, "worker1@example.org")

        with patch("main.is_live_graph_token", return_value=True), \
             patch("main.fetch_user_calendar", return_value=[]), \
             patch("main.get_graph_event", return_value={"id": meeting.graph_event_id, "isCancelled": True}):
            res = self.client.get("/api/sync-calendar")
        self.assertEqual(res.status_code, 200)
        self.db.refresh(meeting)
        self.assertEqual(meeting.status, "Cancelled")
        self.db.refresh(attend)
        self.assertEqual(attend.status, "cancelled")

    def test_sync_calendar_vip_decline_in_teams_cancels_meeting(self):
        from unittest.mock import patch

        meeting, start, end = self._seed_graph_meeting(title="VIP Call")
        vip_task = self._seed_attendee(meeting, "vip@example.org", vip=True)
        staff = self._seed_attendee(meeting, "worker1@example.org", vip=False)

        graph_event = {
            "id": meeting.graph_event_id,
            "isCancelled": False,
            "subject": meeting.title,
            "showAs": "busy",
            "start": {"dateTime": start.strftime("%Y-%m-%dT%H:%M:%S"), "timeZone": "UTC"},
            "end": {"dateTime": end.strftime("%Y-%m-%dT%H:%M:%S"), "timeZone": "UTC"},
            "attendees": [{
                "emailAddress": {"address": "vip@example.org"},
                "status": {"response": "declined"},
            }],
        }
        with patch("main.is_live_graph_token", return_value=True), \
             patch("main.fetch_user_calendar", return_value=[graph_event]), \
             patch("main.get_graph_event", return_value=graph_event), \
             patch("main.cancel_graph_event", return_value=True) as cancel_mock:
            res = self.client.get("/api/sync-calendar")
        self.assertEqual(res.status_code, 200)
        self.db.refresh(meeting)
        self.assertEqual(meeting.status, "Declined")
        self.db.refresh(vip_task)
        self.db.refresh(staff)
        self.assertEqual(vip_task.status, "cancelled")
        self.assertEqual(staff.status, "cancelled")
        cancel_mock.assert_called()
        vip_assign = self.db.query(models.TaskAssignment).filter(models.TaskAssignment.task_id == vip_task.id).first()
        self.assertEqual(vip_assign.rsvp_status, "declined")

    def test_sync_calendar_non_vip_decline_is_recorded_not_cancelled(self):
        from unittest.mock import patch

        meeting, start, end = self._seed_graph_meeting(title="Staff Standup")
        staff = self._seed_attendee(meeting, "worker1@example.org", vip=False)

        graph_event = {
            "id": meeting.graph_event_id,
            "isCancelled": False,
            "subject": meeting.title,
            "showAs": "busy",
            "start": {"dateTime": start.strftime("%Y-%m-%dT%H:%M:%S"), "timeZone": "UTC"},
            "end": {"dateTime": end.strftime("%Y-%m-%dT%H:%M:%S"), "timeZone": "UTC"},
            "attendees": [{
                "emailAddress": {"address": "worker1@example.org"},
                "status": {"response": "declined"},
            }],
        }
        with patch("main.is_live_graph_token", return_value=True), \
             patch("main.fetch_user_calendar", return_value=[graph_event]), \
             patch("main.get_graph_event", return_value=graph_event), \
             patch("main.cancel_graph_event") as cancel_mock:
            res = self.client.get("/api/sync-calendar")
        self.assertEqual(res.status_code, 200)
        self.db.refresh(meeting)
        self.assertEqual(meeting.status, "Scheduled")
        self.db.refresh(staff)
        self.assertEqual(staff.status, "todo")
        this_id = meeting.graph_event_id
        this_calls = [c for c in cancel_mock.call_args_list if this_id in c.args]
        self.assertEqual(this_calls, [])
        assign = self.db.query(models.TaskAssignment).filter(models.TaskAssignment.task_id == staff.id).first()
        self.assertEqual(assign.rsvp_status, "declined")


class TestTaskOwnershipAllocation(unittest.TestCase):
    """Smoke coverage for assignor-only allocation and request approve paths."""

    def setUp(self):
        self.manager = TestClient(app)
        self.manager.headers.update({"x-test-user": "manager@example.org"})
        self.intern = TestClient(app)
        self.intern.headers.update({"x-test-user": "intern@example.org"})
        self.db = SessionLocal()

    def tearDown(self):
        self.db.close()

    def _create(self, assignees):
        res = self.manager.post("/api/tasks", json={"title": "Owned task", "assignees": assignees})
        self.assertEqual(res.status_code, 200)
        return res.json()["task_id"]

    def _task_row(self, client, task_id):
        tasks = client.get("/api/tasks").json()
        return next(t for t in tasks if t["id"] == str(task_id))

    def test_isolated_test_database_url(self):
        """Tests must overwrite DATABASE_URL so drop_all never targets live sql_app.db."""
        self.assertEqual(os.environ["DATABASE_URL"], "sqlite:///./sql_app_test.db")
        self.assertEqual(os.path.basename(engine.url.database or ""), "sql_app_test.db")
        self.assertNotIn("sql_app.db", os.environ["DATABASE_URL"])
        self.assertNotEqual(os.path.basename(engine.url.database or ""), "sql_app.db")

    def test_assignee_cannot_put_assignees_but_can_put_status(self):
        task_id = self._create(["Intern@example.org"])
        forbidden = self.intern.put(f"/api/tasks/{task_id}", json={"assignees": ["thief@example.org"]})
        self.assertEqual(forbidden.status_code, 403)
        after_forbid = self._task_row(self.manager, task_id)
        self.assertEqual(after_forbid["assigneeIds"], ["intern@example.org"])
        self.assertNotIn("thief@example.org", after_forbid["assigneeIds"])
        ok = self.intern.put(f"/api/tasks/{task_id}", json={"status": "in-progress"})
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(self._task_row(self.intern, task_id)["status"], "in-progress")
        status = self.intern.put(f"/api/tasks/{task_id}/status", json={"status": "done"})
        self.assertEqual(status.status_code, 200)

    def test_transfer_keeps_original_credit_and_normalizes_email(self):
        task_id = self._create(["Intern@example.org"])
        original = self.db.query(models.TaskAssignment).filter(
            models.TaskAssignment.task_id == task_id,
            models.TaskAssignment.email == "intern@example.org",
        ).one()
        original_id = original.id
        original_credit = float(original.credit_share)
        original_role = original.role
        res = self.manager.put(f"/api/tasks/{task_id}", json={"assignees": ["Helper@example.org"]})
        self.assertEqual(res.status_code, 200)
        self.db.expire_all()
        rows = self.db.query(models.TaskAssignment).filter(models.TaskAssignment.task_id == task_id).all()
        by_email = {a.email: a for a in rows}
        self.assertIn("intern@example.org", by_email)
        intern_row = by_email["intern@example.org"]
        self.assertEqual(intern_row.id, original_id)
        self.assertIsNotNone(intern_row.left_at)
        self.assertEqual(intern_row.role, "original")
        self.assertEqual(intern_row.role, original_role)
        self.assertEqual(float(intern_row.credit_share), original_credit)
        self.assertEqual(float(intern_row.credit_share), 1.0)
        helper_row = by_email["helper@example.org"]
        self.assertIsNone(helper_row.left_at)
        row = self._task_row(self.manager, task_id)
        self.assertEqual(row["assigneeIds"], ["helper@example.org"])
        self.assertNotIn("intern@example.org", row["assigneeIds"])
        self.assertIn("intern@example.org", row["creditedEmails"])
        self.assertEqual(row["assignorEmail"], "manager@example.org")
        events = self.db.query(models.TaskAssignmentEvent).filter(models.TaskAssignmentEvent.task_id == task_id).all()
        actions = {e.action for e in events}
        self.assertIn("created", actions)
        self.assertIn("transferred_from", actions)
        self.assertIn("transferred_to", actions)

    def test_allocation_request_add_people_keeps_original_credit(self):
        task_id = self._create(["intern@example.org"])
        intern_before = self.db.query(models.TaskAssignment).filter(
            models.TaskAssignment.task_id == task_id,
            models.TaskAssignment.email == "intern@example.org",
        ).one()
        original_id = intern_before.id
        original_credit = float(intern_before.credit_share)
        created = self.intern.post(
            f"/api/tasks/{task_id}/allocation-requests",
            json={"kind": "add_people", "payload": {"emails": ["Helper@example.org"]}, "note": "need extra hands"},
        )
        self.assertEqual(created.status_code, 200)
        rid = created.json()["request"]["id"]
        listed = self.manager.get(f"/api/tasks/{task_id}/allocation-requests")
        self.assertEqual(listed.status_code, 200)
        self.assertEqual(listed.json()[0]["status"], "pending")
        resolve = self.manager.post(
            f"/api/tasks/{task_id}/allocation-requests/{rid}/resolve",
            json={"action": "approve"},
        )
        self.assertEqual(resolve.status_code, 200)
        self.assertEqual(resolve.json()["status"], "approved")
        self.db.expire_all()
        intern_row = self.db.query(models.TaskAssignment).filter(
            models.TaskAssignment.task_id == task_id,
            models.TaskAssignment.email == "intern@example.org",
        ).one()
        self.assertEqual(intern_row.id, original_id)
        self.assertIsNone(intern_row.left_at)
        self.assertEqual(intern_row.role, "original")
        self.assertEqual(float(intern_row.credit_share), original_credit)
        helper_row = self.db.query(models.TaskAssignment).filter(
            models.TaskAssignment.task_id == task_id,
            models.TaskAssignment.email == "helper@example.org",
        ).one()
        self.assertEqual(helper_row.role, "helper")
        self.assertIsNone(helper_row.left_at)
        row = self._task_row(self.manager, task_id)
        self.assertEqual(sorted(row["assigneeIds"]), ["helper@example.org", "intern@example.org"])
        self.assertIn("intern@example.org", row["creditedEmails"])
        self.assertNotIn("helper@example.org", row["creditedEmails"])

    def test_allocation_request_transfer_and_breakdown(self):
        task_id = self._create(["intern@example.org"])
        transfer = self.intern.post(
            f"/api/tasks/{task_id}/allocation-requests",
            json={"kind": "transfer", "payload": {"email": "NewOwner@example.org"}, "note": "moving on"},
        )
        self.assertEqual(transfer.status_code, 200)
        rid = transfer.json()["request"]["id"]
        intern_forbidden = self.intern.post(
            f"/api/tasks/{task_id}/allocation-requests/{rid}/resolve",
            json={"action": "approve"},
        )
        self.assertEqual(intern_forbidden.status_code, 403)
        approved = self.manager.post(
            f"/api/tasks/{task_id}/allocation-requests/{rid}/resolve",
            json={"action": "approve"},
        )
        self.assertEqual(approved.status_code, 200)
        self.db.expire_all()
        intern_row = self.db.query(models.TaskAssignment).filter(
            models.TaskAssignment.task_id == task_id,
            models.TaskAssignment.email == "intern@example.org",
        ).first()
        self.assertIsNotNone(intern_row.left_at)
        self.assertEqual(intern_row.role, "original")
        self.assertEqual(float(intern_row.credit_share), 1.0)
        live = [a.email for a in self.db.query(models.TaskAssignment).filter(
            models.TaskAssignment.task_id == task_id,
            models.TaskAssignment.left_at.is_(None),
        ).all()]
        self.assertEqual(live, ["newowner@example.org"])

        breakdown = self.manager.post(
            f"/api/tasks/{task_id}/allocation-requests",
            json={"kind": "breakdown", "payload": {"titles": ["Child A", "Child B"]}},
        )
        self.assertEqual(breakdown.status_code, 200)
        brid = breakdown.json()["request"]["id"]
        resolved = self.manager.post(
            f"/api/tasks/{task_id}/allocation-requests/{brid}/resolve",
            json={"action": "approve"},
        )
        self.assertEqual(resolved.status_code, 200)
        self.assertEqual(len(resolved.json().get("childTaskIds") or []), 2)
        children = self.db.query(models.Task).filter(models.Task.parent_id == task_id).all()
        self.assertEqual(len(children), 2)
        self.assertTrue(all(c.assignor_email == "manager@example.org" for c in children))


class TestFlexiblePowerTree(unittest.TestCase):
    def setUp(self):
        self.db = SessionLocal()
        self.admin = TestClient(app)
        self.admin.headers.update({"x-test-user": "admin@example.org"})
        self.owner = TestClient(app)
        self.owner.headers.update({"x-test-user": "owner@example.org"})
        self.intern = TestClient(app)
        self.intern.headers.update({"x-test-user": "leaf@example.org"})
        self.manager = TestClient(app)
        self.manager.headers.update({"x-test-user": "treemanager@example.org"})
        self.hr = TestClient(app)
        self.hr.headers.update({"x-test-user": "hr@example.org"})
        self.coo = TestClient(app)
        self.coo.headers.update({"x-test-user": "coo@example.org"})
        self.outsider = TestClient(app)
        self.outsider.headers.update({"x-test-user": "outsider@example.org"})
        self._assign_title("hr@example.org", "HR")
        self._assign_title("coo@example.org", "COO")

    def tearDown(self):
        self.db.close()

    def _assign_title(self, email, name):
        res = self.admin.put(f"/api/admin/users/{email}/org-role", json={"name": name})
        self.assertEqual(res.status_code, 200, res.text)

    def _create_project(self, client=None):
        client = client or self.owner
        res = client.post("/api/projects", json={
            "title": "Power Tree Project",
            "start_time": "2026-09-01T10:00:00",
            "location": "lab",
        })
        self.assertEqual(res.status_code, 200, res.text)
        return res.json()["project_id"]

    def _accept_latest_invite(self, client):
        pending = client.get("/api/projects/invites/pending")
        self.assertEqual(pending.status_code, 200, pending.text)
        rows = pending.json()
        self.assertTrue(rows, "expected a pending invite")
        for row in rows:
            res = client.put(f"/api/projects/invites/{row['id']}", json={"status": "accepted"})
            self.assertEqual(res.status_code, 200, res.text)

    def _add_accepted_seat(self, project_id, email, label, powers, parent_id=None):
        res = self.owner.post(f"/api/projects/{project_id}/seats", json={
            "parent_id": parent_id,
            "email": email,
            "label": label,
            "powers": powers,
        })
        self.assertEqual(res.status_code, 200, res.text)
        seat = res.json()["seat"]
        client = TestClient(app)
        client.headers.update({"x-test-user": email})
        self._accept_latest_invite(client)
        seats = self.owner.get(f"/api/projects/{project_id}/seats").json()
        return next(s for s in seats if s["id"] == seat["id"])

    def test_me_returns_org_role_and_powers(self):
        me = self.hr.get("/api/me")
        self.assertEqual(me.status_code, 200)
        body = me.json()
        self.assertEqual(body.get("orgRole"), "HR")
        self.assertIn("approve_help_requests", body.get("globalPowers") or [])

    def test_org_rename_and_reassign(self):
        created = self.admin.post("/api/admin/org-roles", json={"name": "Intern Title", "global_powers": ["request_help"]})
        self.assertEqual(created.status_code, 200, created.text)
        role_id = created.json()["role"]["id"]
        renamed = self.admin.put(f"/api/admin/org-roles/{role_id}", json={"name": "Junior Intern"})
        self.assertEqual(renamed.status_code, 200)
        self.assertEqual(renamed.json()["role"]["name"], "Junior Intern")
        assigned = self.admin.put("/api/admin/users/leaf@example.org/org-role", json={"org_role_id": role_id})
        self.assertEqual(assigned.status_code, 200)
        me = self.intern.get("/api/me")
        self.assertEqual(me.json().get("orgRole"), "Junior Intern")

    def test_non_member_and_pending_invite_hidden(self):
        pid = self._create_project()
        listed = self.outsider.get("/api/projects").json()
        self.assertFalse(any(p["id"] == pid for p in listed))
        denied = self.outsider.get(f"/api/projects/{pid}")
        self.assertEqual(denied.status_code, 403)
        tasks = self.outsider.get(f"/api/project-tasks?project_id={pid}")
        self.assertEqual(tasks.status_code, 403)
        invited = self.owner.post(f"/api/projects/{pid}/invites", json={"email": "outsider@example.org", "role": "Team Member"})
        self.assertEqual(invited.status_code, 200, invited.text)
        still_hidden = self.outsider.get("/api/projects").json()
        self.assertFalse(any(p["id"] == pid for p in still_hidden))
        pending_proj = self.outsider.get(f"/api/projects/{pid}")
        self.assertEqual(pending_proj.status_code, 403)
        self._accept_latest_invite(self.outsider)
        visible = self.outsider.get("/api/projects").json()
        self.assertTrue(any(p["id"] == pid for p in visible))

    def test_leaf_cannot_assign_but_can_request_help(self):
        from powers import DEFAULT_LEAF_POWERS, DEFAULT_MANAGER_POWERS
        pid = self._create_project()
        seats = self.owner.get(f"/api/projects/{pid}/seats").json()
        owner_seat = next(s for s in seats if s["parentId"] is None)
        mgr = self._add_accepted_seat(pid, "treemanager@example.org", "Manager", DEFAULT_MANAGER_POWERS, owner_seat["id"])
        self._add_accepted_seat(pid, "leaf@example.org", "Intern", DEFAULT_LEAF_POWERS, mgr["id"])
        created = self.intern.post("/api/tasks", json={
            "title": "Leaf work",
            "assignees": ["leaf@example.org"],
            "project_id": pid,
            "start_date": "2026-09-01",
            "hard_deadline": "2026-09-20",
        })
        self.assertEqual(created.status_code, 200, created.text)
        task_id = created.json()["task_id"]
        forbidden = self.intern.put(f"/api/tasks/{task_id}", json={"assignees": ["other@example.org"]})
        self.assertEqual(forbidden.status_code, 403)
        help_req = self.intern.post(f"/api/tasks/{task_id}/help-requests", json={"why": "Need another team"})
        self.assertEqual(help_req.status_code, 200, help_req.text)
        return pid, task_id, help_req.json()["request"]["id"]

    def test_manager_approve_blocks_parent_then_unblocks(self):
        pid, task_id, rid = self.test_leaf_cannot_assign_but_can_request_help()
        inbox = self.manager.get("/api/approvals")
        self.assertEqual(inbox.status_code, 200)
        ids = [r["id"] for r in inbox.json()]
        self.assertIn(rid, ids)
        approved = self.manager.post(f"/api/approvals/{rid}/resolve", json={
            "action": "approve",
            "assignee": "helper@example.org",
            "deadline": "2026-09-10",
            "impact": "help",
        })
        self.assertEqual(approved.status_code, 200, approved.text)
        child_id = approved.json()["childTaskId"]
        parent = next(t for t in self.owner.get(f"/api/project-tasks?project_id={pid}").json() if t["id"] == str(task_id))
        self.assertEqual(parent["status"], "blocked")
        self.assertEqual(parent["blockedByTaskId"], str(child_id))
        self.assertTrue(parent.get("waitingOn"))
        helper = TestClient(app)
        helper.headers.update({"x-test-user": "helper@example.org"})
        done = helper.put(f"/api/tasks/{child_id}/status", json={"status": "done"})
        self.assertEqual(done.status_code, 200, done.text)
        parent2 = next(t for t in self.owner.get(f"/api/project-tasks?project_id={pid}").json() if t["id"] == str(task_id))
        self.assertEqual(parent2["status"], "in-progress")
        self.assertFalse(parent2.get("blockedByTaskId"))

    def test_reject_requires_reason(self):
        _, task_id, rid = self.test_leaf_cannot_assign_but_can_request_help()
        missing = self.hr.post(f"/api/approvals/{rid}/resolve", json={"action": "reject"})
        self.assertEqual(missing.status_code, 400)
        rejected = self.hr.post(f"/api/approvals/{rid}/resolve", json={
            "action": "reject",
            "rejection_reason": "Not needed",
        })
        self.assertEqual(rejected.status_code, 200, rejected.text)
        parent = next(t for t in self.intern.get("/api/tasks").json() if t["id"] == str(task_id))
        self.assertNotEqual(parent["status"], "blocked")
        self.assertFalse(parent.get("blockedByTaskId"))

    def test_help_vs_major_impact(self):
        from powers import DEFAULT_LEAF_POWERS
        pid = self._create_project()
        seats = self.owner.get(f"/api/projects/{pid}/seats").json()
        owner_seat = next(s for s in seats if s["parentId"] is None)
        self._add_accepted_seat(pid, "leaf@example.org", "Intern", DEFAULT_LEAF_POWERS, owner_seat["id"])
        kinds = []
        for impact in ("help", "major"):
            created = self.intern.post("/api/tasks", json={
                "title": f"{impact} parent",
                "assignees": ["leaf@example.org"],
                "project_id": pid,
            })
            tid = created.json()["task_id"]
            req = self.intern.post(f"/api/tasks/{tid}/help-requests", json={"why": impact}).json()["request"]["id"]
            resolved = self.hr.post(f"/api/approvals/{req}/resolve", json={
                "action": "approve",
                "assignee": "helper@example.org",
                "deadline": "2026-09-12",
                "impact": impact,
            })
            self.assertEqual(resolved.status_code, 200, resolved.text)
            child = self.db.query(models.Task).filter(models.Task.id == resolved.json()["childTaskId"]).one()
            kinds.append(child.help_kind)
            parent = next(t for t in self.owner.get(f"/api/project-tasks?project_id={pid}").json() if t["id"] == str(tid))
            segs = parent.get("timelineSegments") or []
            self.assertGreaterEqual(len(segs), 3)
            self.assertIn(impact, [s.get("kind") for s in segs])
        self.assertEqual(kinds, ["help", "major"])

    def test_official_list_coo_approve_and_reject(self):
        pid = self._create_project()
        self.owner.post(f"/api/projects/{pid}/invites", json={"email": "hr@example.org", "role": "HR"})
        self._accept_latest_invite(self.hr)
        draft = self.hr.post("/api/tasks", json={
            "title": "Official hire plan",
            "project_id": pid,
            "official_status": "draft",
            "assignees": ["hr@example.org"],
        })
        self.assertEqual(draft.status_code, 200, draft.text)
        tid = draft.json()["task_id"]
        submitted = self.hr.post(f"/api/projects/{pid}/official-list/submit", json={"task_ids": [tid]})
        self.assertEqual(submitted.status_code, 200, submitted.text)
        rid = submitted.json()["request"]["id"]
        inbox = self.coo.get("/api/approvals").json()
        self.assertTrue(any(r["id"] == rid and r["kind"] == "official_list" for r in inbox))
        rejected = self.coo.post(f"/api/approvals/{rid}/resolve", json={"action": "reject"})
        self.assertEqual(rejected.status_code, 400)
        ok_reject = self.coo.post(f"/api/approvals/{rid}/resolve", json={
            "action": "reject",
            "rejection_reason": "Need more detail",
        })
        self.assertEqual(ok_reject.status_code, 200)
        self.db.expire_all()
        self.assertEqual(self.db.query(models.Task).filter(models.Task.id == tid).one().official_status, "rejected")
        draft2 = self.hr.post("/api/tasks", json={
            "title": "Official v2",
            "project_id": pid,
            "official_status": "draft",
            "assignees": ["hr@example.org"],
        })
        tid2 = draft2.json()["task_id"]
        submitted2 = self.hr.post(f"/api/projects/{pid}/official-list/submit", json={"task_ids": [tid2]})
        rid2 = submitted2.json()["request"]["id"]
        approved = self.coo.post(f"/api/approvals/{rid2}/resolve", json={"action": "approve"})
        self.assertEqual(approved.status_code, 200, approved.text)
        self.db.expire_all()
        self.assertEqual(self.db.query(models.Task).filter(models.Task.id == tid2).one().official_status, "official")

    def test_two_seats_different_see_powers(self):
        from powers import DEFAULT_LEAF_POWERS
        pid = self._create_project()
        seats = self.owner.get(f"/api/projects/{pid}/seats").json()
        owner_seat = next(s for s in seats if s["parentId"] is None)
        self._add_accepted_seat(pid, "leaf@example.org", "Intern", ["see_own_tasks", "request_help"], owner_seat["id"])
        peer = TestClient(app)
        peer.headers.update({"x-test-user": "peer@example.org"})
        self._add_accepted_seat(pid, "peer@example.org", "Peer", DEFAULT_LEAF_POWERS + ["see_all_project_tasks"], owner_seat["id"])
        mine = self.intern.post("/api/tasks", json={
            "title": "Secret leaf task",
            "assignees": ["leaf@example.org"],
            "project_id": pid,
        }).json()["task_id"]
        other = self.owner.post("/api/tasks", json={
            "title": "Owner only task",
            "assignees": ["owner@example.org"],
            "project_id": pid,
        }).json()["task_id"]
        intern_ids = {t["id"] for t in self.intern.get(f"/api/project-tasks?project_id={pid}").json()}
        peer_ids = {t["id"] for t in peer.get(f"/api/project-tasks?project_id={pid}").json()}
        self.assertIn(str(mine), intern_ids)
        self.assertNotIn(str(other), intern_ids)
        self.assertIn(str(mine), peer_ids)
        self.assertIn(str(other), peer_ids)

    def test_dependency_suggestions_cap_and_status_block(self):
        from powers import DEFAULT_LEAF_POWERS
        pid = self._create_project()
        seats = self.owner.get(f"/api/projects/{pid}/seats").json()
        owner_seat = next(s for s in seats if s["parentId"] is None)
        self._add_accepted_seat(pid, "leaf@example.org", "Intern", DEFAULT_LEAF_POWERS, owner_seat["id"])
        ids = []
        for i, prio in enumerate(["low", "medium", "high", "high"]):
            res = self.intern.post("/api/tasks", json={
                "title": f"Open {i} {prio}",
                "priority": prio,
                "project_id": pid,
                "assignees": ["leaf@example.org"],
            })
            self.assertEqual(res.status_code, 200, res.text)
            ids.append(res.json()["task_id"])
        capped = self.intern.get(f"/api/tasks/dependency-suggestions?project_id={pid}")
        self.assertEqual(capped.status_code, 200, capped.text)
        self.assertEqual(len(capped.json()), 3)
        searched = self.intern.get(f"/api/tasks/dependency-suggestions?project_id={pid}&q=Open 0")
        self.assertEqual(searched.status_code, 200)
        self.assertEqual(len(searched.json()), 1)
        blocker = ids[0]
        child = self.intern.post("/api/tasks", json={
            "title": "Blocked child",
            "project_id": pid,
            "depends_on": [str(blocker)],
            "assignees": ["leaf@example.org"],
        }).json()["task_id"]
        blocked = self.intern.put(f"/api/tasks/{child}/status", json={"status": "in-progress"})
        self.assertEqual(blocked.status_code, 400)
        self.owner.put(f"/api/tasks/{blocker}/status", json={"status": "done"})
        ok = self.intern.put(f"/api/tasks/{child}/status", json={"status": "in-progress"})
        self.assertEqual(ok.status_code, 200, ok.text)

    def test_locked_admin_title_cannot_be_deleted(self):
        roles = self.admin.get("/api/admin/org-roles").json()
        admin_role = next(r for r in roles if r["locked"] or r["name"] == "Admin")
        doomed = self.admin.delete(f"/api/admin/org-roles/{admin_role['id']}")
        self.assertEqual(doomed.status_code, 400)

    def test_tree_save_parent_links_and_non_editor_forbidden(self):
        from powers import DEFAULT_MANAGER_POWERS, DEFAULT_LEAF_POWERS
        pid = self._create_project()
        seats = self.owner.get(f"/api/projects/{pid}/seats").json()
        owner_seat = next(s for s in seats if s["parentId"] is None)
        saved = self.owner.put(f"/api/projects/{pid}/seats/tree", json={
            "nodes": [
                {"id": owner_seat["id"], "clientId": "owner", "parentClientId": None, "email": "owner@example.org", "label": "Owner", "powers": owner_seat["powers"]},
                {"clientId": "po", "parentClientId": "owner", "email": None, "label": "Project Owner", "powers": owner_seat["powers"]},
                {"clientId": "pm", "parentClientId": "po", "email": "pm@example.org", "label": "Project Manager", "powers": DEFAULT_MANAGER_POWERS},
                {"clientId": "leaf", "parentClientId": "pm", "email": "leaf@example.org", "label": "Team Member", "powers": DEFAULT_LEAF_POWERS},
            ]
        })
        self.assertEqual(saved.status_code, 200, saved.text)
        body = saved.json()["seats"]
        by_label = {s["label"]: s for s in body}
        self.assertEqual(by_label["Project Owner"]["parentId"], owner_seat["id"])
        self.assertEqual(by_label["Project Manager"]["parentId"], by_label["Project Owner"]["id"])
        self.assertEqual(by_label["Team Member"]["parentId"], by_label["Project Manager"]["id"])
        self.assertEqual(by_label["Project Manager"]["inviteStatus"], "pending")
        notes = self.db.query(models.Notification).filter(models.Notification.email == "pm@example.org").all()
        self.assertEqual(len(notes), 0)
        forbidden = self.intern.put(f"/api/projects/{pid}/seats/tree", json={"nodes": []})
        self.assertEqual(forbidden.status_code, 403)

    def test_invite_all_notifies_once(self):
        from powers import DEFAULT_LEAF_POWERS
        pid = self._create_project()
        seats = self.owner.get(f"/api/projects/{pid}/seats").json()
        owner_seat = next(s for s in seats if s["parentId"] is None)
        created = self.owner.post(f"/api/projects/{pid}/seats", json={
            "parent_id": owner_seat["id"],
            "email": "invitee@example.org",
            "label": "Intern",
            "powers": DEFAULT_LEAF_POWERS,
            "notify": False,
        })
        self.assertEqual(created.status_code, 200, created.text)
        before = self.db.query(models.Notification).filter(models.Notification.email == "invitee@example.org").count()
        self.assertEqual(before, 0)
        first = self.owner.post(f"/api/projects/{pid}/seats/invite-all")
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(first.json()["invited"], 1)
        after = self.db.query(models.Notification).filter(models.Notification.email == "invitee@example.org").count()
        self.assertEqual(after, 1)
        second = self.owner.post(f"/api/projects/{pid}/seats/invite-all")
        self.assertEqual(second.status_code, 200, second.text)
        self.assertEqual(second.json()["invited"], 0)
        self.assertEqual(second.json()["alreadyNotified"], 1)
        still = self.db.query(models.Notification).filter(models.Notification.email == "invitee@example.org").count()
        self.assertEqual(still, 1)
        denied = self.outsider.post(f"/api/projects/{pid}/seats/invite-all")
        self.assertEqual(denied.status_code, 403)

    def test_xlsx_import_happy_and_bad_row(self):
        from openpyxl import Workbook
        import io
        pid = self._create_project()
        wb = Workbook()
        ws = wb.active
        ws.append(["title", "description", "assignee_email", "start_date", "target_date", "hard_deadline", "estimated_hours", "priority", "status", "parent_title"])
        ws.append(["Kickoff", "Start here", "owner@example.org", "2026-09-01", "2026-09-05", "2026-09-08", 3, "high", "todo", ""])
        ws.append(["Child of kickoff", "", "owner@example.org", "", "", "", 1, "medium", "todo", "Kickoff"])
        ws.append(["", "missing title", "", "", "", "", "", "", "", ""])
        buf = io.BytesIO()
        wb.save(buf)
        buf.seek(0)
        uploaded = self.owner.post(
            f"/api/projects/{pid}/tasks/import-xlsx",
            files={"file": ("tasks.xlsx", buf.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
        self.assertEqual(uploaded.status_code, 200, uploaded.text)
        payload = uploaded.json()
        self.assertEqual(payload["created"], 2)
        self.assertTrue(any(err["row"] == 4 for err in payload["errors"]))
        tasks = self.owner.get(f"/api/project-tasks?project_id={pid}").json()
        titles = {t["title"]: t for t in tasks}
        self.assertIn("Kickoff", titles)
        self.assertIn("Child of kickoff", titles)
        self.assertEqual(str(titles["Child of kickoff"].get("parentId")), str(titles["Kickoff"]["id"]))
        denied = self.outsider.post(
            f"/api/projects/{pid}/tasks/import-xlsx",
            files={"file": ("tasks.xlsx", buf.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
        self.assertEqual(denied.status_code, 403)
        template = self.owner.get(f"/api/projects/{pid}/tasks/import-template.xlsx")
        self.assertEqual(template.status_code, 200)
        self.assertIn("spreadsheetml", template.headers.get("content-type", ""))
        leaf_denied = self.intern.get(f"/api/projects/{pid}/tasks/import-template.xlsx")
        self.assertEqual(leaf_denied.status_code, 403)

    def test_dev_login_mints_session(self):
        anon = TestClient(app)
        res = anon.post("/api/auth/dev-login", json={"email": "intern3@example.org"})
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(res.json()["email"], "intern3@example.org")
        me = anon.get("/api/me")
        self.assertEqual(me.status_code, 200, me.text)
        self.assertEqual(me.json().get("username"), "intern3@example.org")

    def test_notifications_kind_link_and_read_all(self):
        from datetime import datetime
        n1 = models.Notification(
            email="alice@example.org",
            message="Task 'Ship docs' was marked as Done by bob@example.org",
            kind="task",
            link="/tasks",
            is_read=False,
            created_at=datetime.utcnow().isoformat() + "Z",
        )
        n2 = models.Notification(
            email="alice@example.org",
            message="Meeting 'Sync' scheduled — join link ready",
            kind="meeting",
            link="https://teams.microsoft.com/l/meetup-join/x",
            is_read=False,
            created_at=datetime.utcnow().isoformat() + "Z",
        )
        self.db.add_all([n1, n2])
        self.db.commit()

        client = TestClient(app)
        client.headers.update({"x-test-user": "alice@example.org"})

        listed = client.get("/api/notifications").json()
        self.assertTrue(any(n.get("kind") == "task" and n.get("link") == "/tasks" for n in listed))
        self.assertTrue(any(n.get("kind") == "meeting" for n in listed))

        count = client.get("/api/notifications/unread-count").json()
        self.assertGreaterEqual(count["count"], 2)

        all_read = client.put("/api/notifications/read-all")
        self.assertEqual(all_read.status_code, 200, all_read.text)
        self.assertEqual(client.get("/api/notifications/unread-count").json()["count"], 0)

    def test_profile_update_and_photo_fields_on_me(self):
        client = TestClient(app)
        client.headers.update({"x-test-user": "alice@example.org"})

        before = client.get("/api/profile")
        self.assertEqual(before.status_code, 200, before.text)

        updated = client.patch("/api/profile", json={
            "name": "Alice Updated",
            "bio": "Helps with accessibility",
            "job_title": "A11y lead",
        })
        self.assertEqual(updated.status_code, 200, updated.text)
        body = updated.json()
        self.assertEqual(body["name"], "Alice Updated")
        self.assertEqual(body["bio"], "Helps with accessibility")
        self.assertEqual(body["job_title"], "A11y lead")

        me = client.get("/api/me").json()
        self.assertEqual(me.get("name"), "Alice Updated")
        self.assertEqual(me.get("job_title"), "A11y lead")

        # Org role must remain admin-controlled (not overwritten by job_title)
        self.assertIn("orgRole", me)


if __name__ == "__main__":
    unittest.main()

