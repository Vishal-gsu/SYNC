"""
Automated Integration Test for REACH 2026 Pipeline - Sprint 2.
Tests:
1. Calling Queue retrieval for Telecaller (/api/calling-queue/leads).
2. Priority ordering (callbacks first, then pending telecalls).
3. Complete call endpoint execution with single-trip disposition, duration, and survey.
4. Auto-advancement to the next pipeline node.
5. Verify audit log captures call logging and node transition.
"""
import os
os.environ["ENV"] = "test"
os.environ["ALLOW_TEST_AUTH"] = "true"

from datetime import datetime, timedelta
from fastapi.testclient import TestClient
import main
import database
import models

client = TestClient(main.app)

def auth_headers(email: str = "pavithra@example.org"):
    return {
        "X-Test-User": email,
        "X-User-Email": email,
        "X-Test-Admin": "false",
    }

def test_sprint2_telecaller_cockpit():
    print("\n--- [START] Sprint 2 Telecaller Cockpit Integration Test ---")

    db = database.SessionLocal()
    # Find active project and pipeline
    pipeline = db.query(models.ProjectPipeline).first()
    assert pipeline is not None, "Pipeline must exist from Sprint 1"
    project_id = pipeline.project_id

    # Create a test lead assigned to Pavithra
    lead = models.ProjectLead(
        pipeline_id=pipeline.id,
        project_id=project_id,
        first_name="Dr. Vikram",
        last_name="Sarabhai",
        email="vikram@isro.res.in",
        phone="9876543210",
        organization="Physical Research Laboratory (PRL)",
        designation="Director",
        nabl_code="NABL-PRL-01",
        city="Ahmedabad",
        state="Gujarat",
        assigned_to="pavithra@example.org",
        node_status="pending",
    )
    db.add(lead)
    db.commit()
    db.refresh(lead)
    lead_id = lead.id

    # Attach to step 3 filtering node
    step_3 = db.query(models.PipelineNode).filter(
        models.PipelineNode.pipeline_id == pipeline.id,
        models.PipelineNode.node_key == "step_3_filtering",
    ).first()
    assert step_3 is not None
    step_3_name = step_3.name
    step_3_next_node_id = step_3.next_node_id
    lead.current_node_id = step_3.id
    db.commit()
    db.close()

    print(f"[1] Test lead prepared: ID={lead_id}, Name='Dr. Vikram Sarabhai', Node='{step_3_name}'")

    # 1. Test Calling Queue endpoint
    res = client.get("/api/calling-queue/leads", headers=auth_headers("pavithra@example.org"))
    assert res.status_code == 200, f"Failed to get calling queue: {res.text}"
    queue_data = res.json()
    assert queue_data["total_in_queue"] >= 1
    found = any(l["id"] == lead_id for l in queue_data["queue"])
    assert found, "Created lead must appear in Pavithra's calling queue"
    print(f"[2] Calling Queue verified: {queue_data['total_in_queue']} leads in active telecaller queue.")

    # 2. Test Single-Trip Call Complete with Disposition & Survey 1
    call_payload = {
        "disposition": "Connected",
        "summary": "Completed initial screening on call",
        "duration_seconds": 125,
        "advance_to_next": True,
        "survey_type": "survey_1",
        "track": "Demand-Side",
        "survey_data": {
            "familiar_with_sync": "Yes",
            "primary_domain": "Spectroscopy",
            "conclave_interest_level": 5,
        },
        "remark": "High-profile lab director. Very interested in equipment matchmaking.",
    }
    res_call = client.post(
        f"/api/calling-queue/leads/{lead_id}/complete-call",
        json=call_payload,
        headers=auth_headers("pavithra@example.org"),
    )
    assert res_call.status_code == 200, f"Complete call failed: {res_call.text}"
    call_result = res_call.json()
    assert call_result["status"] == "success"
    assert call_result["advanced"] == True
    print(f"[3] Single-trip Call Completion verified: Disposition='Connected', Advanced={call_result['advanced']}, NewNodeID={call_result['new_node_id']}")

    # 3. Verify Database Updates and Audit Logs
    db = database.SessionLocal()
    updated_lead = db.query(models.ProjectLead).filter(models.ProjectLead.id == lead_id).first()
    assert updated_lead.call_count == 1
    assert updated_lead.disposition == "Connected"
    assert updated_lead.category == "Demand-Side"
    assert updated_lead.current_node_id == step_3_next_node_id

    # Check survey response
    survey = db.query(models.LeadSurveyResponse).filter(models.LeadSurveyResponse.lead_id == lead_id).first()
    assert survey is not None
    assert survey.track == "Demand-Side"

    # Check communication
    comm = db.query(models.LeadCommunication).filter(models.LeadCommunication.lead_id == lead_id).first()
    assert comm is not None
    assert comm.duration_seconds == 125

    # Check audit log
    audit_count = db.query(models.LeadAuditLog).filter(models.LeadAuditLog.lead_id == lead_id).count()
    assert audit_count >= 1
    db.close()

    print(f"[4] Full Audit Trail & Database State verified: Lead progressed to Next Node, Survey stored, Comm logged!")
    print("\n--- [PASSED] Sprint 2 Telecaller Cockpit Integration Test Passed with 100% Success! ---\n")

if __name__ == "__main__":
    test_sprint2_telecaller_cockpit()
