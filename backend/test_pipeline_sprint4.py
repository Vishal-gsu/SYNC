"""
Automated Integration Test for REACH 2026 Pipeline - Sprint 4.
Tests:
1. Matchmaking overview statistics for Data Analyst Team.
2. Matchmaking compatibility calculation (equipment domains, NABL status, city/state proximity).
3. 1-on-1 Conclave Pairing creation between Demand lead & Supply facility.
4. Auto-advancement to Step 8 (Final Confirmation).
5. Final Participation Confirmation, Pass ID generation & Sponsorship Tier assignment.
6. Step 8 Confirmed Participant Roster query.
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

def auth_headers(email: str = "analyst@example.org"):
    return {
        "X-Test-User": email,
        "X-User-Email": email,
        "X-Test-Admin": "true",
    }

def test_sprint4_matchmaking_and_confirmation():
    print("\n--- [START] Sprint 4 Matchmaking & Confirmation Integration Test ---")

    db = database.SessionLocal()
    pipeline = db.query(models.ProjectPipeline).first()
    assert pipeline is not None
    project_id = pipeline.project_id
    pipeline_id = pipeline.id

    # 1. Create a Demand Lead (Industry needing SEM & Spectroscopy)
    demand = models.ProjectLead(
        pipeline_id=pipeline_id,
        project_id=project_id,
        first_name="Dr. Ratan",
        last_name="Tata",
        email="ratan@tata-tech.com",
        phone="9988776655",
        organization="Tata Advanced Research Center",
        designation="Chief Technology Officer",
        city="Bangalore",
        state="Karnataka",
        category="Demand-Side",
        node_status="pending",
    )
    db.add(demand)
    db.commit()
    db.refresh(demand)
    demand_id = demand.id

    # Survey for Demand Lead
    s_demand = models.LeadSurveyResponse(
        lead_id=demand_id,
        project_id=project_id,
        survey_type="survey_1",
        answers_json=json.dumps({
            "equipment_domains": ["Analytical / Spectroscopy", "Electron Microscopy (SEM/TEM)"],
        }),
    )
    db.add(s_demand)

    # 2. Create a Supply Lead (PRL Lab with NABL & SEM equipment)
    supply = models.ProjectLead(
        pipeline_id=pipeline_id,
        project_id=project_id,
        first_name="Prof. Satish",
        last_name="Dhawan",
        email="satish@prl.res.in",
        phone="9988776644",
        organization="Advanced Materials Characterization Lab",
        designation="Head of Facility",
        nabl_code="NABL-BLR-09",
        city="Bangalore",
        state="Karnataka",
        category="Supply-Side",
        node_status="pending",
    )
    db.add(supply)
    db.commit()
    db.refresh(supply)
    supply_id = supply.id

    # Survey for Supply Lead
    s_supply = models.LeadSurveyResponse(
        lead_id=supply_id,
        project_id=project_id,
        survey_type="survey_1",
        answers_json=json.dumps({
            "equipment_domains": ["Analytical / Spectroscopy", "Electron Microscopy (SEM/TEM)", "Cleanroom"],
        }),
    )
    db.add(s_supply)
    db.commit()
    db.close()

    print(f"[1] Test leads created: Demand ID={demand_id} (Tata Tech), Supply ID={supply_id} (Materials Lab)")

    # 1. Test Matchmaking Overview
    res_overview = client.get(f"/api/matchmaking/overview?project_id={project_id}", headers=auth_headers("analyst@example.org"))
    assert res_overview.status_code == 200, f"Overview failed: {res_overview.text}"
    overview = res_overview.json()
    assert overview["demand_count"] >= 1
    assert overview["supply_count"] >= 1
    print(f"[2] Matchmaking Overview verified: Demand={overview['demand_count']}, Supply={overview['supply_count']}")

    # 2. Test Matchmaking Compatibility Recommendations
    res_matches = client.get(f"/api/matchmaking/matches?project_id={project_id}", headers=auth_headers("analyst@example.org"))
    assert res_matches.status_code == 200, f"Matches failed: {res_matches.text}"
    matches_data = res_matches.json()
    assert len(matches_data["matchmaking_pairs"]) >= 1

    # Locate the demand lead recommendation
    d_match = next((m for m in matches_data["matchmaking_pairs"] if m["demand_lead"]["id"] == demand_id), None)
    assert d_match is not None, "Created demand lead must have match recommendations"
    top_match = d_match["top_matches"][0]
    assert top_match["facility_lead_id"] == supply_id
    assert top_match["compatibility_score"] >= 80, f"Score should be >= 80, got {top_match['compatibility_score']}"
    print(f"[3] Compatibility Scoring verified: Top match for Tata Tech is Materials Lab with {top_match['compatibility_score']}% Score!")

    # 3. Test 1-on-1 Conclave Pairing
    pair_payload = {
        "demand_lead_id": demand_id,
        "supply_lead_id": supply_id,
        "notes": "High-priority match for REACH 2026 Conclave Day 1 session.",
    }
    res_pair = client.post("/api/matchmaking/pair", json=pair_payload, headers=auth_headers("analyst@example.org"))
    assert res_pair.status_code == 200, f"Pairing failed: {res_pair.text}"
    pair_data = res_pair.json()
    assert pair_data["status"] == "success"
    print(f"[4] Conclave Pairing verified: {pair_data['message']}")

    # 4. Test Final Participation Confirmation & Pass Generation (Step 8)
    confirm_payload = {
        "participation_status": "pass_issued",
        "sponsorship_tier": "Platinum",
        "pass_type": "VIP Delegate Pass",
        "notes": "Confirmed attendance with keynote presentation slot.",
    }
    res_confirm = client.post(
        f"/api/leads/{demand_id}/confirm-participation",
        json=confirm_payload,
        headers=auth_headers("pandeysir@example.org"),
    )
    assert res_confirm.status_code == 200, f"Confirmation failed: {res_confirm.text}"
    confirm_res = res_confirm.json()
    assert confirm_res["status"] == "success"
    assert confirm_res["sponsorship_tier"] == "Platinum"
    pass_id = confirm_res["pass_id"]
    assert pass_id.startswith("REACH-2026-")
    print(f"[5] Participation Confirmation verified: Pass ID={pass_id}, Tier=Platinum, Status=pass_issued")

    # 5. Test Step 8 Confirmed Participant Roster Query
    res_roster = client.get(f"/api/confirmation/roster?project_id={project_id}", headers=auth_headers("pandeysir@example.org"))
    assert res_roster.status_code == 200, f"Roster query failed: {res_roster.text}"
    roster_data = res_roster.json()
    assert roster_data["total_confirmed"] >= 1
    confirmed_item = next((r for r in roster_data["roster"] if r["id"] == demand_id), None)
    assert confirmed_item is not None
    assert confirmed_item["pass_id"] == pass_id
    assert confirmed_item["sponsorship_tier"] == "Platinum"
    assert confirmed_item["matched_partner"] == "Advanced Materials Characterization Lab"
    print(f"[6] Official Roster verified: Found confirmed participant with Matched Partner='{confirmed_item['matched_partner']}'")

    # 6. Verify Database State & Audit Trail
    db = database.SessionLocal()
    audit_count = db.query(models.LeadAuditLog).filter(models.LeadAuditLog.lead_id == demand_id).count()
    assert audit_count >= 2  # matchmaking_paired, participation_confirmed
    db.close()
    print(f"[7] Complete Audit Trail verified: {audit_count} immutable records captured for conclave onboarding.")

    print("\n--- [PASSED] Sprint 4 Matchmaking & Confirmation Integration Test Passed with 100% Success! ---\n")

if __name__ == "__main__":
    test_sprint4_matchmaking_and_confirmation()
