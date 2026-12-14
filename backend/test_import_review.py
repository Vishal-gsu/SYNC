"""Run directly: python test_import_review.py

Uses a temporary sqlite file so it does not touch the project database.
"""
import os
import tempfile


def run_check():
    db_file = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
    path = os.path.abspath(db_file.name).replace("\\", "/")
    db_file.close()
    os.environ["DATABASE_URL"] = f"sqlite:///{path}"
    os.environ["ENV"] = "test"
    os.environ["ALLOW_TEST_AUTH"] = "true"

    import io
    import csv
    from datetime import datetime

    from fastapi.testclient import TestClient

    import main
    import database
    import models

    client = TestClient(main.app)

    def auth(email="admin@example.org", admin=True):
        return {
            "X-Test-User": email,
            "X-Test-Admin": "true" if admin else "false",
        }

    db = database.SessionLocal()
    project = models.MeetingEvent(
        title="Import review check",
        start_time=datetime.utcnow(),
        end_time=datetime.utcnow(),
        location="organisation",
        is_project=True,
        organizer_email="admin@example.org",
    )
    db.add(project)
    db.commit()
    db.refresh(project)
    project_id = project.id
    db.close()

    res = client.post(f"/api/projects/{project_id}/pipeline/init", headers=auth())
    assert res.status_code == 200, res.text

    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["name", "email", "phone", "organization", "city"])
    writer.writerow(["Ada Lovelace", "ada@lab.org", "9000000001", "Lab A", "Bangalore"])
    writer.writerow(["Ben Franklin", "ben@lab.org", "9000000002", "Lab B", "Delhi"])
    writer.writerow(["Ada Again", "ada@lab.org", "9000000099", "Lab A", "Mumbai"])
    writer.writerow(["Phone Copy", "", "9000000002", "Lab B", "Delhi"])
    writer.writerow(["Nobody", "", "", "Nowhere", ""])
    writer.writerow(["Chi Wang", "chi@lab.org", "9000000003", "Lab C", "Bangalore"])
    files = {"file": ("people.csv", buffer.getvalue().encode("utf-8"), "text/csv")}

    res = client.post(f"/api/projects/{project_id}/leads/bulk-import", files=files, headers=auth())
    assert res.status_code == 200, res.text
    report = res.json()
    assert report["total_rows"] == 6
    assert report["imported_count"] == 4, report
    assert report["duplicate_count"] == 1
    assert report["skipped_count"] == 1
    by_code = {item["code"]: item for item in report["reasons"]}
    assert by_code["same_email"]["skipped"] == 1
    assert "same_phone" not in by_code
    assert by_code["no_contact"]["skipped"] == 1
    details = " ".join(item["detail"] for item in report["rejections"])
    assert "ada@lab.org" in details
    assert "email, a phone, or an NABL code" in details
    assert report["phone_bundles"]
    bundle = report["phone_bundles"][0]
    assert bundle["count"] == 2
    bundle_names = {person["name"] for person in bundle["people"]}
    assert bundle_names == {"Ben Franklin", "Phone Copy"}

    cities = next(column for column in report["analysis"] if column["column"] == "city")
    city_counts = {item["value"]: item["count"] for item in cities["values"]}
    assert city_counts["Bangalore"] == 2
    assert city_counts["Delhi"] == 2

    res = client.post(
        f"/api/projects/{project_id}/leads/review-group",
        json={"column": "city", "value": "Bangalore", "action": "remove", "lead_ids": report["reviewed_ids"]},
        headers=auth(),
    )
    assert res.status_code == 200, res.text
    assert res.json()["count"] == 2

    db = database.SessionLocal()
    dropped = db.query(models.ProjectLead).filter(
        models.ProjectLead.project_id == project_id,
        models.ProjectLead.node_status == "dropped",
    ).count()
    ben = db.query(models.ProjectLead).filter(
        models.ProjectLead.project_id == project_id,
        models.ProjectLead.email == "ben@lab.org",
    ).one()
    assert dropped == 2
    assert ben.node_status != "dropped"
    ben_id = ben.id
    ada = db.query(models.ProjectLead).filter(
        models.ProjectLead.project_id == project_id,
        models.ProjectLead.email == "ada@lab.org",
    ).one()
    ada_id = ada.id
    ben.in_calling_queue = True
    db.commit()
    db.close()

    res = client.post(
        f"/api/projects/{project_id}/leads/review-group",
        json={"column": "city", "value": "Bangalore", "action": "restore", "lead_ids": report["reviewed_ids"]},
        headers=auth(),
    )
    assert res.status_code == 200
    assert res.json()["count"] == 2

    res = client.patch(
        f"/api/projects/{project_id}/leads/{ada_id}",
        json={"phone": "9000001111", "note": "Call after 4pm", "city": "Pune"},
        headers=auth(),
    )
    assert res.status_code == 200, res.text
    saved = res.json()["lead"]
    assert saved["phone"] == "9000001111"
    assert saved["city"] == "Pune"
    assert saved["custom_data"]["owner_note"] == "Call after 4pm"

    res = client.post(f"/api/projects/{project_id}/lead-columns", json={"label": "Keep"}, headers=auth())
    assert res.status_code == 200, res.text
    assert res.json()["columns"][0]["key"] == "keep"

    res = client.patch(
        f"/api/projects/{project_id}/leads/{ada_id}",
        json={"custom_fields": {"keep": "yes"}},
        headers=auth(),
    )
    assert res.status_code == 200, res.text
    assert res.json()["lead"]["custom_data"]["keep"] == "yes"

    refresh = io.StringIO()
    writer = csv.writer(refresh)
    writer.writerow(["name", "email", "phone", "organization", "city"])
    writer.writerow(["Ada Lovelace", "ada@lab.org", "9000001111", "Lab A", "Pune"])
    files = {"file": ("again.csv", refresh.getvalue().encode("utf-8"), "text/csv")}
    res = client.post(
        f"/api/projects/{project_id}/leads/bulk-import?update_existing=true",
        files=files,
        headers=auth(),
    )
    assert res.status_code == 200, res.text
    again = res.json()
    assert again["imported_count"] == 0
    assert again["updated_count"] == 1
    assert again["reasons"][0]["code"] == "same_email"
    assert again["reasons"][0]["updated"] == 1

    res = client.get(
        f"/api/calling-queue/leads?project_id={project_id}&lead_ids={ben_id}",
        headers=auth(),
    )
    assert res.status_code == 200, res.text
    assert [person["id"] for person in res.json()["queue"]] == [ben_id]

    res = client.get(
        f"/api/calling-queue/leads?project_id={project_id}&lead_ids={ben_id}",
        headers=auth("telecaller@example.org", admin=False),
    )
    assert res.status_code == 200, res.text
    assert res.json()["queue"] == []

    queue = client.get(
        f"/api/calling-queue/leads?project_id={project_id}&lead_ids={ben_id}",
        headers=auth(),
    ).json()["queue"]
    assert queue[0]["shared_phone"][0]["name"] == "Phone Copy"

    bundles = client.get(f"/api/projects/{project_id}/phone-bundles", headers=auth())
    assert bundles.status_code == 200, bundles.text
    assert bundles.json()["bundles"][0]["count"] == 2

    dumped = client.post(
        f"/api/projects/{project_id}/leads/dump",
        json={"lead_ids": [ben_id], "reason": "Number not working"},
        headers=auth(),
    )
    assert dumped.status_code == 200, dumped.text
    main = client.get(f"/api/projects/{project_id}/leads?limit=50", headers=auth()).json()
    assert ben_id not in {person["id"] for person in main["leads"]}
    dumped_list = client.get(
        f"/api/projects/{project_id}/leads?node_status=dumped&limit=50",
        headers=auth(),
    ).json()
    dumped_ben = next(person for person in dumped_list["leads"] if person["id"] == ben_id)
    assert dumped_ben["custom_data"]["_dump_reason"] == "Number not working"
    hidden = client.get(
        f"/api/calling-queue/leads?project_id={project_id}&lead_ids={ben_id}",
        headers=auth(),
    ).json()["queue"]
    assert hidden == []

    restored = client.post(
        f"/api/projects/{project_id}/leads/restore-dump",
        json={"lead_ids": [ben_id]},
        headers=auth(),
    )
    assert restored.status_code == 200, restored.text
    back = client.get(f"/api/projects/{project_id}/leads?limit=50", headers=auth()).json()
    assert ben_id in {person["id"] for person in back["leads"]}
    print("Import report, shared phones, dump list, and owner call selection passed.")


if __name__ == "__main__":
    run_check()
