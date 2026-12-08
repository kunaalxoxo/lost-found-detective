"""Integration tests for synchronous intake, blurred previews, and detective matching."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from tests.conftest import make_test_png_b64


def test_intake_found_and_lost_creates_match_and_redacts_public_api(client: TestClient) -> None:
    now = datetime.now(UTC)

    # 1. Report lost item (text-only)
    lost_resp = client.post(
        "/api/items",
        json={
            "type": "lost",
            "title": "Blue HydroFlask Bottle",
            "user_description": (
                "Lost my blue insulated HydroFlask water bottle with a space sticker "
                "at Engineering Quad."
            ),
            "location": {"label": "Engineering Quad Front Desk", "lat": 37.4292, "lng": -122.1731},
            "event_timestamp": (now - timedelta(hours=3)).isoformat(),
        },
    )
    assert lost_resp.status_code == 201
    lost_data = lost_resp.json()
    assert lost_data["item"]["type"] == "lost"
    assert lost_data["reporter_token"]

    # 2. Report matching found item (with PNG photo -> server-side blurred WebP)
    found_resp = client.post(
        "/api/items",
        json={
            "type": "found",
            "title": "Found Blue Insulated Bottle",
            "user_description": (
                "Found a blue insulated HydroFlask bottle with a space sticker "
                "near Engineering Quad."
            ),
            "location": {"label": "Engineering Quad Front Desk", "lat": 37.4293, "lng": -122.1730},
            "event_timestamp": (now - timedelta(hours=1)).isoformat(),
            "image_b64": make_test_png_b64(),
            "image_mime_type": "image/png",
        },
    )
    assert found_resp.status_code == 201
    found_data = found_resp.json()
    assert found_data["item"]["image_thumbnail_b64"].startswith("data:image/webp;base64,")
    assert found_data["matches_found"] >= 1
    assert any(m["lost_item_id"] == lost_data["item"]["id"] for m in found_data["matches"])

    # 3. Both lost owner and found finder immediately receive match_found notifications
    lost_notifs = client.get(
        "/api/notifications",
        headers={"X-Reporter-Token": lost_data["reporter_token"]},
    ).json()
    found_notifs = client.get(
        "/api/notifications",
        headers={"X-Reporter-Token": found_data["reporter_token"]},
    ).json()
    assert any(n["event_type"] == "match_found" for n in lost_notifs)
    assert any(n["event_type"] == "match_found" for n in found_notifs)

    # 4. Public GET /api/items must redact private fields
    list_resp = client.get("/api/items")
    assert list_resp.status_code == 200
    for item in list_resp.json():
        assert "private_clues" not in item
        assert "custom_questions" not in item
        assert "image_private_b64" not in item
        assert "embedding" not in item
        assert "reporter_token_hash" not in item


def test_semantic_search_sighting_comments_and_direct_claim(client: TestClient) -> None:
    now = datetime.now(UTC)

    # Create a lost item and a found item with custom question
    lost_item = client.post(
        "/api/items",
        json={
            "type": "lost",
            "title": "Green Milton Thermos",
            "user_description": "Lost my green Milton thermos bottle near Engineering Quad.",
            "location": {"label": "Engineering Quad Front Desk", "lat": 37.4292, "lng": -122.1731},
            "event_timestamp": (now - timedelta(hours=2)).isoformat(),
        },
    ).json()["item"]

    found_item = client.post(
        "/api/items",
        json={
            "type": "found",
            "title": "Found Green Bottle",
            "user_description": "Found a green insulated bottle near Engineering Quad.",
            "location": {"label": "Engineering Quad Front Desk", "lat": 37.4292, "lng": -122.1731},
            "event_timestamp": (now - timedelta(hours=1)).isoformat(),
            "custom_questions": [
                {
                    "prompt": "What sticker is on the cap?",
                    "expected_answer": "Yellow smiley star",
                }
            ],
        },
    ).json()["item"]

    # Semantic search + zone filter
    search_resp = client.get("/api/items", params={"q": "Milton thermos", "zone": "Engineering"})
    assert search_resp.status_code == 200
    results = search_resp.json()
    assert len(results) >= 1
    assert results[0]["relevance_score"] is not None

    # Sighting comments allowed on lost item (with XSS escaping), blocked on found item
    c_resp = client.post(
        f"/api/items/{lost_item['id']}/comments",
        json={"author_alias": "Sam", "message": "Saw it by <script>alert(1)</script> bench 2"},
    )
    assert c_resp.status_code == 201
    assert "<script>" not in c_resp.json()["message"]

    blocked_comment = client.post(
        f"/api/items/{found_item['id']}/comments",
        json={"author_alias": "Sam", "message": "Is it mine?"},
    )
    assert blocked_comment.status_code == 400

    # Direct claim from Found Feed starts verification with finder custom question first
    claim_resp = client.post(f"/api/items/{found_item['id']}/claim")
    assert claim_resp.status_code == 201
    claim_data = claim_resp.json()
    quiz_resp = client.post(
        f"/api/verifications/{claim_data['match']['id']}/start",
        headers={"X-Reporter-Token": claim_data["claimant_token"]},
    )
    assert quiz_resp.status_code == 200
    assert quiz_resp.json()["questions"][0]["prompt"] == "What sticker is on the cap?"


def test_unrelated_items_at_same_location_and_time_produce_zero_matches(
    client: TestClient,
) -> None:
    # Seeded Space Gray MacBook Pro 14 is at Main Library Security Desk (37.4275, -122.1697).
    # Submitting an unrelated Milton water bottle at the exact same location/time must NOT match.
    now = datetime.now(UTC)
    resp = client.post(
        "/api/items",
        json={
            "type": "found",
            "title": "Milton Water Bottle",
            "user_description": "Found a stainless steel Milton water bottle with orange cap.",
            "location": {"label": "Main Library Security Desk", "lat": 37.4275, "lng": -122.1697},
            "event_timestamp": now.isoformat(),
        },
    )
    assert resp.status_code == 201
    data = resp.json()
    assert data["matches_found"] == 0
    assert data["matches"] == []


def test_active_only_hides_settled_and_direct_claim_items(client: TestClient) -> None:
    now = datetime.now(UTC)
    found_res = client.post(
        "/api/items",
        json={
            "type": "found",
            "title": "Blue Herschel Wallet",
            "user_description": "Found navy Herschel cardholder with brass zip.",
            "location": {"label": "Main Library Security Desk", "lat": 37.4275, "lng": -122.1697},
            "event_timestamp": now.isoformat(),
            "finder_question": "What card color is inside?",
            "finder_answer": "Gold metallic debit card",
        },
    )
    assert found_res.status_code == 201
    found_item = found_res.json()["item"]

    claim_resp = client.post(f"/api/items/{found_item['id']}/claim")
    assert claim_resp.status_code == 201
    claim_data = claim_resp.json()
    match_id = claim_data["match"]["id"]
    claimant_token = claim_data["claimant_token"]
    shadow_lost_id = claim_data["match"]["lost_item_id"]

    # Direct Claim shadow lost item is excluded when active_only=true
    active_before = client.get("/api/items?active_only=true").json()
    active_ids_before = {item["id"] for item in active_before}
    assert shadow_lost_id not in active_ids_before
    assert found_item["id"] in active_ids_before

    # Pass verification so both items transition to 'verified'
    questions = client.post(
        f"/api/verifications/{match_id}/start",
        headers={"X-Reporter-Token": claimant_token},
    ).json()["questions"]
    pass_resp = client.post(
        f"/api/verifications/{match_id}/submit",
        headers={"X-Reporter-Token": claimant_token},
        json={
            "answers": [
                {
                    "question_id": q["id"],
                    "answer": (
                        "Gold metallic debit card inside navy Herschel cardholder "
                        "with brass zip"
                    ),
                }
                for q in questions
            ]
        },
    )
    assert pass_resp.status_code == 200
    assert pass_resp.json()["passed"] is True

    # active_only=true excludes both the verified item and the Direct Claim shadow item
    active_after = client.get("/api/items?active_only=true").json()
    active_ids_after = {item["id"] for item in active_after}
    assert found_item["id"] not in active_ids_after
    assert shadow_lost_id not in active_ids_after

    # Unfiltered GET /api/items still returns settled records for admin/audit callers
    all_items = client.get("/api/items").json()
    all_ids = {item["id"] for item in all_items}
    assert found_item["id"] in all_ids
    assert shadow_lost_id in all_ids
