"""
Automated Integration Test for REACH 2026 Pipeline - Sprint 5.
Tests:
1. Admin Catalog Query: GET /api/admin/pipeline-pages
2. Admin Permissions Query: GET /api/admin/user-page-permissions
3. Admin Permission Assignment: PUT /api/admin/user-page-permissions
4. User Contextual Permission Enforcement: GET /api/me/pipeline-pages
5. Dynamic Node Engine: POST /api/projects/{project_id}/pipeline/nodes (attach runtime node)
6. Master Funnel Lead Query & Pagination: GET /api/projects/{project_id}/leads
7. Bulk CSV Lead Importer & Deduplication: POST /api/projects/{project_id}/leads/bulk-import
"""
import os
import io
os.environ["ENV"] = "test"
os.environ["ALLOW_TEST_AUTH"] = "true"

import json
from datetime import datetime
from fastapi.testclient import TestClient
import main
import database
import models

client = TestClient(main.app)

def admin_headers(email: str = "admin@example.org"):
    return {
        "X-Test-User": email,
        "X-User-Email": email,
        "X-Test-Admin": "true",
    }

def user_headers(email: str = "pavithra@example.org"):
    return {
        "X-Test-User": email,
        "X-User-Email": email,
        "X-Test-Admin": "false",
    }

def test_sprint5_admin_permissions_and_dynamic_funnel():
    print("\n--- [START] Sprint 5 Admin Permissions & Dynamic Funnel Test ---")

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

    # Auto-initialize pipeline via API
    init_res = client.post(f"/api/projects/{project_id}/pipeline/init", headers=admin_headers())
    assert init_res.status_code == 200, f"Pipeline init failed: {init_res.text}"

    pipeline = db.query(models.ProjectPipeline).filter(models.ProjectPipeline.project_id == project_id).first()
    assert pipeline is not None, "Pipeline must exist"
    pipeline_id = pipeline.id

    # Ensure a test user exists
    test_user_email = "pavithra@example.org"
    existing_user = db.query(models.User).filter(models.User.email == test_user_email).first()
    if not existing_user:
        user_rec = models.User(
            email=test_user_email,
            name="Pavithra (Telecalling Specialist)",
            role="telecaller",
            created_at=datetime.utcnow(),
        )
        db.add(user_rec)
        db.commit()
    db.close()

    # 1. Admin Catalog Query
    cat_res = client.get("/api/admin/pipeline-pages", headers=admin_headers())
    assert cat_res.status_code == 200, f"Catalog query failed: {cat_res.text}"
    catalog = cat_res.json()
    catalog_keys = [item["key"] for item in catalog]
    print(f" Catalog loaded with {len(catalog)} views: {catalog_keys}")
    assert "calling_queue" in catalog_keys
    assert "ops_segregation" in catalog_keys
    assert "data_analyst" in catalog_keys
    assert "pipeline_master" in catalog_keys

    # 2. Admin Permissions Query
    list_res = client.get("/api/admin/user-page-permissions", headers=admin_headers())
    assert list_res.status_code == 200, f"Permissions listing failed: {list_res.text}"
    users_list = list_res.json()
    print(f" Permissions list returned {len(users_list)} users.")

    # 3. Assign Granular Page Permissions to Pavithra
    target_pages = ["calling_queue", "ops_segregation"]
    assign_payload = {
        "user_email": test_user_email,
        "page_keys": target_pages,
    }
    put_res = client.put("/api/admin/user-page-permissions", json=assign_payload, headers=admin_headers())
    assert put_res.status_code == 200, f"Permission assignment failed: {put_res.text}"
    print(f" Granted pages {target_pages} to {test_user_email}")

    # 4. Check User's Pipeline Pages (Contextual Check)
    my_pages_res = client.get("/api/me/pipeline-pages", headers=user_headers(test_user_email))
    assert my_pages_res.status_code == 200, f"User pages query failed: {my_pages_res.text}"
    my_pages = my_pages_res.json()
    print(f" User {test_user_email} sees allowed pages: {my_pages.get('allowed_pages')}")
    assert set(target_pages).issubset(set(my_pages.get("allowed_pages", [])))
    assert "pipeline_master" not in my_pages.get("allowed_pages", [])

    # 5. Dynamic Node Attachment Engine
    new_node_payload = {
        "step_number": 9,
        "node_key": "step_9_vip_dinner",
        "name": "Step 9: VIP Dinner & Gala Invitation",
        "description": "Exclusive R&D Director banquet invite and logistics dispatch.",
        "node_type": "manual_ops",
        "assigned_role": "Operations",
    }
    node_res = client.post(
        f"/api/projects/{project_id}/pipeline/nodes",
        json=new_node_payload,
        headers=admin_headers(),
    )
    assert node_res.status_code == 200, f"Node attachment failed: {node_res.text}"
    created_node_id = node_res.json()["node_id"]
    print(f" Dynamically attached Node ID #{created_node_id}: '{new_node_payload['name']}' at Step #{new_node_payload['step_number']}")
    assert created_node_id > 0

    # Verify pipeline node list has the new node
    pipe_res = client.get(f"/api/projects/{project_id}/pipeline", headers=admin_headers())
    assert pipe_res.status_code == 200
    all_nodes = pipe_res.json()["nodes"]
    node_keys = [n["node_key"] for n in all_nodes]
    assert "step_9_vip_dinner" in node_keys
    print(f" Verified pipeline now contains {len(all_nodes)} nodes including dynamic runtime nodes.")

    # 6. Bulk CSV Lead Importer & Deduplication
    ts = int(datetime.utcnow().timestamp())
    csv_content = f"""first_name,last_name,email,phone,organization,designation,city,state,nabl_code
Vikram,Sarabhai_{ts},vikram_{ts}@isro-space.gov.in,9811{ts % 1000000:06d},ISRO Space Applications,Director,Ahmedabad,Gujarat,NABL-ISRO-{ts}
Homi,Bhabha_{ts},homi_{ts}@tifr-atomic.res.in,9822{ts % 1000000:06d},Tata Institute of Fundamental Research,Senior Scientist,Mumbai,Maharashtra,NABL-TIFR-{ts}
"""
    csv_file = io.BytesIO(csv_content.encode("utf-8"))
    files = {"file": ("leads_test_batch.csv", csv_file, "text/csv")}

    import_res = client.post(
        f"/api/projects/{project_id}/leads/bulk-import",
        files=files,
        headers=admin_headers(),
    )
    assert import_res.status_code == 200, f"Bulk import failed: {import_res.text}"
    import_data = import_res.json()
    print(f" Bulk Fresh Import: {import_data.get('imported_count', 0)} imported, {import_data.get('duplicate_count', 0)} duplicates (Batch: {import_data.get('batch_id')})")
    assert import_data.get("imported_count", 0) == 2

    # Re-import same file to test deduplication catching duplicates
    csv_file_dup = io.BytesIO(csv_content.encode("utf-8"))
    dup_res = client.post(
        f"/api/projects/{project_id}/leads/bulk-import",
        files={"file": ("leads_test_batch.csv", csv_file_dup, "text/csv")},
        headers=admin_headers(),
    )
    assert dup_res.status_code == 200
    dup_data = dup_res.json()
    print(f" Bulk Deduplication Test: {dup_data.get('imported_count', 0)} imported, {dup_data.get('duplicate_count', 0)} duplicate skipped")
    assert dup_data.get("duplicate_count", 0) == 2

    # 7. Master Funnel Lead Query & Pagination
    leads_res = client.get(
        f"/api/projects/{project_id}/leads?page=1&limit=10&search=Sarabhai_{ts}",
        headers=admin_headers(),
    )
    assert leads_res.status_code == 200, f"Leads query failed: {leads_res.text}"
    leads_data = leads_res.json()
    print(f" Master Leads Search: found {leads_data['total']} lead(s) for 'Sarabhai_{ts}'")
    assert leads_data["total"] >= 1
    found_lead = leads_data["leads"][0]
    assert f"Sarabhai_{ts}" in found_lead["last_name"]
    print(f" Found Lead: {found_lead['first_name']} {found_lead['last_name']} ({found_lead['organization']}) in step '{found_lead['current_node_name']}'")

    print("\n--- [SUCCESS] Sprint 5 Admin Permissions & Dynamic Funnel Test Passed 100%! ---\n")

if __name__ == "__main__":
    test_sprint5_admin_permissions_and_dynamic_funnel()
