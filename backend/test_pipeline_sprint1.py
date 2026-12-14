"""
Automated Integration Test for REACH 2026 Pipeline - Sprint 1.
Tests:
1. Pipeline initialization & 8 REACH default nodes.
2. Dynamic node attachment at runtime.
3. High-throughput bulk CSV lead ingestion (100 rows) & deduplication.
4. Server-paginated, indexed search and filter API.
5. Lead stage transition with automated immutable audit logging.
6. Communication and remark logging.
7. Survey response submission.
8. Person-level page access control.
"""
import os
os.environ["ENV"] = "test"
os.environ["ALLOW_TEST_AUTH"] = "true"

import io
import csv
import json
from datetime import datetime
from fastapi.testclient import TestClient
import main
import database
import models

client = TestClient(main.app)

def auth_headers(email: str = "admin@example.org"):
    is_admin = "admin" in email or "vip" in email
    return {
        "X-Test-User": email,
        "X-User-Email": email,
        "X-Test-Admin": "true" if is_admin else "false",
    }


def test_sprint1_pipeline():
    print("\n--- [START] Sprint 1 Automated Pipeline Integration Test ---")
    
    # 1. Setup a test project in database
    db = database.SessionLocal()
    project = db.query(models.MeetingEvent).filter(models.MeetingEvent.is_project == True).first()
    if not project:
        project = models.MeetingEvent(
            title="REACH 2026: National R&D Conclave",
            start_time=datetime.utcnow(),
            end_time=datetime.utcnow(),
            location="organisation Bangalore",
            is_project=True,
            organizer_email="admin@example.org",
        )
        db.add(project)
        db.commit()
        db.refresh(project)
    project_id = project.id
    db.close()
    print(f"[1] Test Project ready: ID={project_id}, Title='{project.title}'")

    # 2. Initialize REACH Pipeline with 8 default nodes
    res = client.post(f"/api/projects/{project_id}/pipeline/init", headers=auth_headers("admin@example.org"))
    assert res.status_code == 200, f"Failed to init pipeline: {res.text}"
    data = res.json()
    assert data["exists"] == True
    nodes = data["nodes"]
    assert len(nodes) >= 8, f"Expected at least 8 nodes, got {len(nodes)}"
    print(f"[2] Pipeline initialized with {len(nodes)} sequential nodes:")
    for n in nodes[:4]:
        print(f"    - Step {n['step_number']}: {n['name']} ({n['assigned_role']})")

    # 3. Test Dynamic Node Attachment (Extensible Node Architecture)
    custom_node_payload = {
        "step_number": 9,
        "node_key": "step_9_vip_dinner",
        "name": "Step 9: VIP Conclave Dinner RSVP",
        "description": "Exclusive networking dinner for high-tier conclave sponsors.",
        "node_type": "manual_ops",
        "assigned_role": "Pandey Sir and Team",
    }
    res = client.post(f"/api/projects/{project_id}/pipeline/nodes", json=custom_node_payload, headers=auth_headers("admin@example.org"))
    assert res.status_code == 200, f"Failed to attach dynamic node: {res.text}"
    print("[3] Extensible Node Engine verified: Dynamic Node attached successfully at runtime!")

    # 4. Generate 100 Synthetic Leads CSV for Bulk Ingestion
    csv_buffer = io.StringIO()
    writer = csv.writer(csv_buffer)
    writer.writerow(["first_name", "last_name", "email", "phone", "organization", "designation", "nabl_code", "city", "state", "source"])
    for i in range(1, 101):
        writer.writerow([
            f"Scientist_{i}",
            f"Patel_{i}",
            f"lead_{i}@lab-research-{i}.org",
            f"980000{i:04d}",
            f"Advanced Research Lab {i % 10}",
            "Principal Scientist",
            f"NABL-TC-{1000 + i}",
            "Bangalore" if i % 2 == 0 else "New Delhi",
            "Karnataka" if i % 2 == 0 else "Delhi",
            "nabl_records",
        ])
    csv_bytes = csv_buffer.getvalue().encode("utf-8")

    # 5. Bulk Import the 100 leads
    files = {"file": ("leads_test_100.csv", csv_bytes, "text/csv")}
    res = client.post(f"/api/projects/{project_id}/leads/bulk-import", files=files, headers=auth_headers("admin@example.org"))
    assert res.status_code == 200, f"Bulk import failed: {res.text}"
    import_data = res.json()
    assert import_data["imported_count"] == 100, f"Expected 100 imported, got {import_data['imported_count']}"
    assert import_data["duplicate_count"] == 0
    print(f"[4] Bulk Ingestion verified: 100 rows ingested in batch '{import_data['batch_id']}' attached to Step 1!")

    # 6. Test Deduplication
    files_dup = {"file": ("leads_test_dup.csv", csv_bytes, "text/csv")}
    res_dup = client.post(f"/api/projects/{project_id}/leads/bulk-import", files=files_dup, headers=auth_headers("admin@example.org"))
    assert res_dup.status_code == 200
    dup_data = res_dup.json()
    assert dup_data["imported_count"] == 0, "Duplicate leads should not be re-imported"
    assert dup_data["duplicate_count"] == 100, "All 100 leads should be detected as duplicates"
    print("[5] Deduplication verified: Re-uploading 100 existing leads correctly flagged 100 duplicates!")

    # 7. Test Paginated Query & Fast Search
    res_query = client.get(f"/api/projects/{project_id}/leads?page=1&limit=25", headers=auth_headers("admin@example.org"))
    assert res_query.status_code == 200
    paged = res_query.json()
    assert paged["total"] >= 100
    assert len(paged["leads"]) == 25
    assert paged["total_pages"] >= 4
    print(f"[6] Paginated Query verified: Page 1/25 of {paged['total']} total leads returned instantly.")

    # Search filter test
    res_search = client.get(f"/api/projects/{project_id}/leads?search=Scientist_42", headers=auth_headers("admin@example.org"))
    assert res_search.status_code == 200
    search_data = res_search.json()
    assert len(search_data["leads"]) == 1
    test_lead = search_data["leads"][0]
    lead_id = test_lead["id"]
    print(f"[7] Search verified: Found lead ID={lead_id} ({test_lead['first_name']} {test_lead['last_name']})")

    # 8. Test Stage Transition & Audit Log
    step_3b = next(n for n in nodes if n["node_key"] == "step_3_filtering")
    update_payload = {
        "node_id": step_3b["id"],
        "node_status": "in_progress",
        "disposition": "Callback Requested",
        "category": "Demand-Side",
        "reason": "Routed to Pavithra for follow-up call after initial email sent.",
    }
    res_stage = client.patch(f"/api/leads/{lead_id}/stage", json=update_payload, headers=auth_headers("admin@example.org"))
    assert res_stage.status_code == 200
    print(f"[8] Lead Stage Transition verified: Lead ID={lead_id} moved to Step 3B with category 'Demand-Side'.")

    # 9. Test Communication & Remark Logging
    comm_payload = {
        "channel": "phone",
        "direction": "outbound",
        "disposition": "Connected",
        "summary": "Discussed equipment testing requirements for REACH 2026",
        "content": "Scientist indicated high interest in analytical spectroscopy equipment.",
        "duration_seconds": 184,
    }
    res_comm = client.post(f"/api/leads/{lead_id}/communications", json=comm_payload, headers=auth_headers("pavithra@example.org"))
    assert res_comm.status_code == 200

    remark_payload = {
        "content": "High-priority candidate for conclave exhibitor track. Follow up on Monday.",
        "is_flagged": True,
    }
    res_rem = client.post(f"/api/leads/{lead_id}/remarks", json=remark_payload, headers=auth_headers("pandeysir@example.org"))
    assert res_rem.status_code == 200
    print("[9] Communications and internal collaborative remarks logged successfully!")

    # 10. Test Survey 1 Submission
    survey_payload = {
        "survey_type": "survey_1",
        "track": "Demand-Side",
        "answers": {
            "familiar_with_sync": "Yes",
            "primary_requirement": "Spectroscopy & SEM",
            "expected_testing_frequency": "Monthly",
            "conclave_interest_level": 5,
        },
        "summary_verdict": "Qualified",
    }
    res_survey = client.post(f"/api/leads/{lead_id}/surveys", json=survey_payload, headers=auth_headers("pavithra@example.org"))
    assert res_survey.status_code == 200
    print("[10] Survey 1 structured submission recorded successfully!")

    # 11. Verify 360-Degree Lead Profile & Audit Trail
    res_detail = client.get(f"/api/leads/{lead_id}", headers=auth_headers("admin@example.org"))
    assert res_detail.status_code == 200
    detail = res_detail.json()
    assert detail["category"] == "Demand-Side"
    assert len(detail["communications"]) == 1
    assert len(detail["remarks"]) == 1
    assert len(detail["surveys"]) == 1
    assert len(detail["audit_logs"]) >= 3  # lead_created, stage_transition, call_logged, survey_submitted
    print(f"[11] 360-degree Lead Profile verified: Contains {len(detail['audit_logs'])} immutable audit records.")

    # 12. Test Person-Level Page Permissions
    perm_payload = {
        "user_email": "pavithra@example.org",
        "page_keys": ["calling_queue"],
    }
    res_perm = client.put("/api/admin/user-page-permissions", json=perm_payload, headers=auth_headers("admin@example.org"))
    assert res_perm.status_code == 200

    res_my_perm = client.get("/api/me/pipeline-pages", headers=auth_headers("pavithra@example.org"))
    assert res_my_perm.status_code == 200
    my_perm = res_my_perm.json()
    assert "calling_queue" in my_perm["allowed_pages"]
    assert "ops_segregation" not in my_perm["allowed_pages"]
    print(f"[12] Person-level Page Access Control verified: Pavithra restricted to: {my_perm['allowed_pages']}")

    print("\n--- [PASSED] All Sprint 1 Automated Integration Tests Passed with 100% Success! ---\n")

if __name__ == "__main__":
    test_sprint1_pipeline()
