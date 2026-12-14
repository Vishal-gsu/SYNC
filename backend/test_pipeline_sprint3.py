"""
Automated Integration Test for REACH 2026 Pipeline - Sprint 3.
Tests:
1. Ops Segregation leads retrieval (Survey 1 data & track counts).
2. 1-Click Track Classification (Demand-Side, Supply-Side, Both) & Sponsorship tagging.
3. Auto-advancement to Step 6 (Survey 2).
4. Bulk Classification of multiple leads.
5. Survey 2 Granular Technical Specification submission.
6. Auto-advancement to Step 7 (Data Analyst Team).
7. Audit trail integrity verification.
"""
import os
os.environ["ENV"] = "test"
os.environ["ALLOW_TEST_AUTH"] = "true"

import json
from datetime import datetime
from fastapi.testclient import TestClient
import main
import database
import models

client = TestClient(main.app)

def auth_headers(email: str = "pandeysir@example.org"):
    return {
        "X-Test-User": email,
        "X-User-Email": email,
        "X-Test-Admin": "true",
    }

def test_sprint3_ops_segregation_and_survey2():
    print("\n--- [START] Sprint 3 Ops Segregation & Survey 2 Integration Test ---")

    db = database.SessionLocal()
    pipeline = db.query(models.ProjectPipeline).first()
    assert pipeline is not None
    project_id = pipeline.project_id
    pipeline_id = pipeline.id

    # Create 3 test leads for Pandey Sir
    leads = []
    for i in range(1, 4):
        l = models.ProjectLead(
            pipeline_id=pipeline.id,
            project_id=project_id,
            first_name=f"Lead_Ops_{i}",
            last_name="Test",
            email=f"ops_test_{i}@lab.org",
            organization=f"National Testing Center {i}",
            nabl_code=f"NABL-TC-00{i}",
            node_status="pending",
        )
        db.add(l)
        leads.append(l)
    db.commit()

    # Step 5 node
    step_5 = db.query(models.PipelineNode).filter(
        models.PipelineNode.pipeline_id == pipeline.id,
        models.PipelineNode.node_key == "step_5_segregation",
    ).first()
    assert step_5 is not None
    step_5_id = step_5.id

    for l in leads:
        l.current_node_id = step_5_id
        # Add mock Survey 1
        s1 = models.LeadSurveyResponse(
            lead_id=l.id,
            project_id=project_id,
            survey_type="survey_1",
            answers_json=json.dumps({
                "familiar_with_sync": "Yes",
                "equipment_domains": ["Analytical / Spectroscopy", "SEM"],
            }),
            summary_verdict="Qualified",
        )
        db.add(s1)
    db.commit()

    test_lead_id = leads[0].id
    bulk_lead_ids = [leads[1].id, leads[2].id]
    db.close()

    print(f"[1] Test leads prepared: Primary ID={test_lead_id}, Bulk IDs={bulk_lead_ids}")

    # 1. Test Ops Segregation Leads retrieval
    res_get = client.get(f"/api/ops-segregation/leads?project_id={project_id}", headers=auth_headers("pandeysir@example.org"))
    assert res_get.status_code == 200, f"Failed to get ops leads: {res_get.text}"
    ops_data = res_get.json()
    assert ops_data["total"] >= 3
    assert "counts" in ops_data
    print(f"[2] Ops Segregation retrieval verified: {ops_data['total']} leads available for Pandey Sir.")

    # 2. Test 1-Click Classification into 'Demand-Side' + Sponsorship Tier 'Gold'
    classify_payload = {
        "category": "Demand-Side",
        "sponsorship_tier": "Gold",
        "advance_to_survey_2": True,
        "remark": "High-priority enterprise seeking advanced spectroscopy testing.",
    }
    res_class = client.post(
        f"/api/ops-segregation/leads/{test_lead_id}/classify",
        json=classify_payload,
        headers=auth_headers("pandeysir@example.org"),
    )
    assert res_class.status_code == 200, f"Classification failed: {res_class.text}"
    class_res = res_class.json()
    assert class_res["category"] == "Demand-Side"
    print(f"[3] 1-Click Classification verified: Lead ID={test_lead_id} classified into 'Demand-Side' with Gold Sponsorship.")

    # 3. Test Bulk Classification into 'Supply-Side'
    bulk_payload = {
        "lead_ids": bulk_lead_ids,
        "category": "Supply-Side",
        "sponsorship_tier": "Exhibitor",
        "advance_to_survey_2": True,
    }
    res_bulk = client.post(
        "/api/ops-segregation/bulk-classify",
        json=bulk_payload,
        headers=auth_headers("pandeysir@example.org"),
    )
    assert res_bulk.status_code == 200
    bulk_res = res_bulk.json()
    assert bulk_res["classified_count"] == 2
    print(f"[4] Bulk Classification verified: {bulk_res['classified_count']} leads bulk classified into 'Supply-Side'!")

    # 4. Test Step 6 Survey 2 Technical Specifications Submission
    survey_2_payload = {
        "technical_specs": {
            "standards_compliance": ["ISO 17025", "ASTM E112"],
            "testing_turnaround_days": 5,
            "sample_volume_monthly": 45,
        },
        "testing_demanded": ["HR-TEM Imaging", "XRD Powder Diffraction"],
        "testing_budget": "Rs. 2.5 Lakhs / month",
        "advance_to_analysis": True,
    }
    res_s2 = client.post(
        f"/api/leads/{test_lead_id}/survey-2-submit",
        json=survey_2_payload,
        headers=auth_headers("pandeysir@example.org"),
    )
    assert res_s2.status_code == 200, f"Survey 2 failed: {res_s2.text}"
    s2_res = res_s2.json()
    assert s2_res["advanced_to_step_7"] == True
    print(f"[5] Survey 2 Detailed Assessment verified: Lead ID={test_lead_id} submitted technical specs and advanced to Step 7!")

    # 5. Verify Database State & Audit Trail
    db = database.SessionLocal()
    final_lead = db.query(models.ProjectLead).filter(models.ProjectLead.id == test_lead_id).first()
    assert final_lead.category == "Demand-Side"
    assert final_lead.sponsorship_tier == "Gold"

    # Step 7 node check
    step_7 = db.query(models.PipelineNode).filter(
        models.PipelineNode.pipeline_id == pipeline_id,
        models.PipelineNode.node_key == "step_7_analysis",
    ).first()
    assert step_7 is not None
    assert final_lead.current_node_id == step_7.id

    # Check survey 2 in DB
    s2_db = db.query(models.LeadSurveyResponse).filter(
        models.LeadSurveyResponse.lead_id == test_lead_id,
        models.LeadSurveyResponse.survey_type == "survey_2",
    ).first()
    assert s2_db is not None
    assert s2_db.track == "Demand-Side"

    # Audit count
    audit_count = db.query(models.LeadAuditLog).filter(models.LeadAuditLog.lead_id == test_lead_id).count()
    assert audit_count >= 2  # ops_segregated and node_transition to step 7
    db.close()

    print(f"[6] Complete Workflow Audit verified: Lead in Step 7 ({step_7.name}), Survey 2 stored, {audit_count} audit logs!")
    print("\n--- [PASSED] Sprint 3 Ops Segregation & Survey 2 Integration Test Passed with 100% Success! ---\n")

if __name__ == "__main__":
    test_sprint3_ops_segregation_and_survey2()
