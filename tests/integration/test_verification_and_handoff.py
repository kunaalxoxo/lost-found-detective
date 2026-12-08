"""Integration tests for 3-question verification, lockout, PIN issuance, and confirm-handoff."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from tests.conftest import make_test_png_b64


def _create_matched_pair(client: TestClient) -> tuple[str, str, str]:
    now = datetime.now(UTC)
    lost_res = client.post(
        "/api/items",
        json={
            "type": "lost",
            "title": "Black Sony Headphones",
            "user_description": (
                "Lost black Sony WH1000XM5 headphones with red phoenix sticker "
                "and scratch on left earcup."
            ),
            "location": {"label": "Main Library Security Desk", "lat": 37.4275, "lng": -122.1697},
            "event_timestamp": (now - timedelta(hours=2)).isoformat(),
        },
    ).json()

    found_res = client.post(
        "/api/items",
        json={
            "type": "found",
            "title": "Found Black Headphones",
            "user_description": (
                "Found black Sony WH1000XM5 headphones with red phoenix sticker "
                "and scratch on left earcup."
            ),
            "location": {"label": "Main Library Security Desk", "lat": 37.4275, "lng": -122.1697},
            "event_timestamp": (now - timedelta(hours=1)).isoformat(),
            "image_b64": make_test_png_b64(),
            "image_mime_type": "image/png",
        },
    ).json()

    match = next(m for m in found_res["matches"] if m["lost_item_id"] == lost_res["item"]["id"])
    return match["id"], lost_res["reporter_token"], found_res["reporter_token"]


def test_full_verification_pin_handoff_and_recovery_lifecycle(client: TestClient) -> None:
    match_id, owner_token, finder_token = _create_matched_pair(client)

    # 1. Start verification (requires owner token)
    unauth = client.post(f"/api/verifications/{match_id}/start")
    assert unauth.status_code == 401

    start_resp = client.post(
        f"/api/verifications/{match_id}/start",
        headers={"X-Reporter-Token": owner_token},
    )
    assert start_resp.status_code == 200
    questions = start_resp.json()["questions"]
    assert len(questions) == 3

    # 2. Attempt 1 fails with vague answers
    fail_resp = client.post(
        f"/api/verifications/{match_id}/submit",
        headers={"X-Reporter-Token": owner_token},
        json={
            "answers": [{"question_id": q["id"], "answer": "nothing special"} for q in questions]
        },
    )
    assert fail_resp.status_code == 200
    assert fail_resp.json()["passed"] is False
    assert fail_resp.json()["attempts_used"] == 1
    assert fail_resp.json()["handoff_pin"] is None

    # 3. Attempt 2 succeeds with exact private details
    pass_resp = client.post(
        f"/api/verifications/{match_id}/submit",
        headers={"X-Reporter-Token": owner_token},
        json={
            "answers": [
                {
                    "question_id": q["id"],
                    "answer": (
                        "Black Sony WH1000XM5 headphones with red phoenix sticker "
                        "and scratch on left earcup"
                    ),
                }
                for q in questions
            ]
        },
    )
    assert pass_resp.status_code == 200
    pass_data = pass_resp.json()
    assert pass_data["passed"] is True
    pin = pass_data["handoff_pin"]
    assert pin is not None and len(pin) == 6 and pin.isdigit()
    assert pass_data["safe_zone"]["maps_url"].startswith("https://www.google.com/maps/")
    assert pass_data["revealed_image_b64"].startswith("data:image/webp;base64,")

    # 4. Finder notifications must NEVER contain the PIN
    finder_notifs = client.get(
        "/api/notifications",
        headers={"X-Reporter-Token": finder_token},
    ).json()
    assert len(finder_notifs) >= 1
    for notif in finder_notifs:
        assert "handoff_pin" not in notif
        assert pin not in notif["message"]

    # 5. Wrong PIN rejected on confirm-handoff
    bad_handoff = client.post(
        f"/api/verifications/{match_id}/confirm-handoff",
        headers={"X-Reporter-Token": finder_token},
        json={"pin": "000000" if pin != "000000" else "111111"},
    )
    assert bad_handoff.status_code == 403

    # 6. Correct PIN + finder token marks match and both items as recovered
    good_handoff = client.post(
        f"/api/verifications/{match_id}/confirm-handoff",
        headers={"X-Reporter-Token": finder_token},
        json={"pin": pin},
    )
    assert good_handoff.status_code == 200
    assert good_handoff.json()["status"] == "recovered"

    match_after = client.get(f"/api/matches/{match_id}").json()
    assert match_after["status"] == "recovered"


def test_verification_manual_review_appeal_and_finder_approval(client: TestClient) -> None:
    match_id, owner_token, finder_token = _create_matched_pair(client)
    questions = client.post(
        f"/api/verifications/{match_id}/start",
        headers={"X-Reporter-Token": owner_token},
    ).json()["questions"]

    wrong_payload = {"answers": [{"question_id": q["id"], "answer": "wrong"} for q in questions]}
    r1 = client.post(
        f"/api/verifications/{match_id}/submit",
        headers={"X-Reporter-Token": owner_token},
        json=wrong_payload,
    )
    assert r1.json()["status"] == "failed"

    r2 = client.post(
        f"/api/verifications/{match_id}/submit",
        headers={"X-Reporter-Token": owner_token},
        json=wrong_payload,
    )
    assert r2.json()["status"] == "manual_review"

    r3 = client.post(
        f"/api/verifications/{match_id}/submit",
        headers={"X-Reporter-Token": owner_token},
        json=wrong_payload,
    )
    assert r3.status_code == 403

    # Claimant submits manual review appeal
    appeal_resp = client.post(
        f"/api/verifications/{match_id}/appeal",
        headers={"X-Reporter-Token": owner_token},
        json={"note": "It has my red phoenix sticker and a scuff on the left earcup."},
    )
    assert appeal_resp.status_code == 200
    assert appeal_resp.json()["status"] == "manual_review"

    # Finder sees appeal notification and approves
    finder_notifs = client.get(
        "/api/notifications",
        headers={"X-Reporter-Token": finder_token},
    ).json()
    assert any(n["event_type"] == "appeal_submitted" for n in finder_notifs)

    approve_resp = client.post(
        f"/api/verifications/{match_id}/finder-decision",
        headers={"X-Reporter-Token": finder_token},
        json={"approved": True},
    )
    assert approve_resp.status_code == 200
    assert approve_resp.json()["status"] == "passed"

    # Claimant claims one-time PIN and finder confirms handoff
    pin_resp = client.post(
        f"/api/verifications/{match_id}/claim-pin",
        headers={"X-Reporter-Token": owner_token},
    )
    assert pin_resp.status_code == 200
    pin = pin_resp.json()["handoff_pin"]
    assert len(pin) == 6

    handoff_resp = client.post(
        f"/api/verifications/{match_id}/confirm-handoff",
        headers={"X-Reporter-Token": finder_token},
        json={"pin": pin},
    )
    assert handoff_resp.status_code == 200
    assert handoff_resp.json()["status"] == "recovered"


def test_finder_can_reject_manual_review_appeal(client: TestClient) -> None:
    match_id, owner_token, finder_token = _create_matched_pair(client)
    questions = client.post(
        f"/api/verifications/{match_id}/start",
        headers={"X-Reporter-Token": owner_token},
    ).json()["questions"]

    wrong_payload = {"answers": [{"question_id": q["id"], "answer": "wrong"} for q in questions]}
    client.post(
        f"/api/verifications/{match_id}/submit",
        headers={"X-Reporter-Token": owner_token},
        json=wrong_payload,
    )
    client.post(
        f"/api/verifications/{match_id}/submit",
        headers={"X-Reporter-Token": owner_token},
        json=wrong_payload,
    )
    client.post(
        f"/api/verifications/{match_id}/appeal",
        headers={"X-Reporter-Token": owner_token},
        json={"note": "Please let me claim it anyway."},
    )

    reject_resp = client.post(
        f"/api/verifications/{match_id}/finder-decision",
        headers={"X-Reporter-Token": finder_token},
        json={"approved": False},
    )
    assert reject_resp.status_code == 200
    assert reject_resp.json()["status"] == "rejected"


def test_handoff_mode_pickup_and_delivery_flow(client: TestClient) -> None:
    match_id, owner_token, finder_token = _create_matched_pair(client)
    questions = client.post(
        f"/api/verifications/{match_id}/start",
        headers={"X-Reporter-Token": owner_token},
    ).json()["questions"]

    pass_resp = client.post(
        f"/api/verifications/{match_id}/submit",
        headers={"X-Reporter-Token": owner_token},
        json={
            "answers": [
                {
                    "question_id": q["id"],
                    "answer": (
                        "Black Sony WH1000XM5 headphones with red phoenix sticker "
                        "and scratch on left earcup"
                    ),
                }
                for q in questions
            ]
        },
    )
    assert pass_resp.status_code == 200
    assert pass_resp.json()["passed"] is True

    # Unauthorized token is rejected
    unauth = client.post(
        f"/api/verifications/{match_id}/handoff-mode",
        headers={"X-Reporter-Token": "wrong-token"},
        json={"mode": "delivery", "note": "Campus quad at 4 PM"},
    )
    assert unauth.status_code == 401

    # Owner switches handoff to delivery / meetup with instructions
    delivery_resp = client.post(
        f"/api/verifications/{match_id}/handoff-mode",
        headers={"X-Reporter-Token": owner_token},
        json={
            "mode": "delivery",
            "note": "Please drop at Dorm B front desk after 5 PM.",
        },
    )
    assert delivery_resp.status_code == 200
    delivery_match = delivery_resp.json()
    assert delivery_match["handoff_mode"] == "delivery"
    assert delivery_match["handoff_details"] == "Please drop at Dorm B front desk after 5 PM."
    assert delivery_match["safe_zone"] is not None

    # Finder receives a handoff_updated notification
    finder_notifs = client.get(
        "/api/notifications",
        headers={"X-Reporter-Token": finder_token},
    ).json()
    assert any(n["event_type"] == "handoff_updated" for n in finder_notifs)

    # Finder can switch back to Safe Zone pickup
    pickup_resp = client.post(
        f"/api/verifications/{match_id}/handoff-mode",
        headers={"X-Reporter-Token": finder_token},
        json={"mode": "pickup", "note": None},
    )
    assert pickup_resp.status_code == 200
    pickup_match = pickup_resp.json()
    assert pickup_match["handoff_mode"] == "pickup"
    assert pickup_match["handoff_details"].startswith("Pickup at")

    # Owner can also confirm & close pickup directly with their 6-digit PIN
    pin = pass_resp.json()["handoff_pin"]
    assert pin is not None
    bad_token_confirm = client.post(
        f"/api/verifications/{match_id}/confirm-handoff",
        headers={"X-Reporter-Token": "wrong-token"},
        json={"pin": pin},
    )
    assert bad_token_confirm.status_code == 401

    # Cross-account/device user can confirm directly via the 6-digit OTP (wrong OTP -> 403)
    wrong_cross = client.post(
        f"/api/verifications/{match_id}/confirm-handoff",
        json={"pin": "000000" if pin != "000000" else "111111"},
    )
    assert wrong_cross.status_code == 403

    cross_confirm = client.post(
        f"/api/verifications/{match_id}/confirm-handoff",
        json={"pin": pin},
    )
    assert cross_confirm.status_code == 200
    assert cross_confirm.json()["status"] == "recovered"


def test_google_finder_sees_appeal_and_approves_across_sessions(
    client: TestClient,
    monkeypatch,
) -> None:
    now = datetime.now(UTC)
    found_res = client.post(
        "/api/items",
        json={
            "type": "found",
            "title": "Black Leather Backpack",
            "user_description": "Found black leather backpack in Engineering Quad.",
            "location": {"label": "Engineering Quad Front Desk", "lat": 37.4292, "lng": -122.1731},
            "event_timestamp": now.isoformat(),
            "contact_channel": "finder.person@campus.edu",
            "custom_questions": [
                {
                    "prompt": "What keytag color is clipped inside?",
                    "expected_answer": "Neon green silicone keytag",
                }
            ],
        },
    )
    assert found_res.status_code == 201
    found_id = found_res.json()["item"]["id"]

    claim = client.post(f"/api/items/{found_id}/claim").json()
    match_id = claim["match"]["id"]
    owner_token = claim["claimant_token"]

    questions = client.post(
        f"/api/verifications/{match_id}/start",
        headers={"X-Reporter-Token": owner_token},
    ).json()["questions"]
    wrong = {"answers": [{"question_id": q["id"], "answer": "no idea"} for q in questions]}
    client.post(
        f"/api/verifications/{match_id}/submit",
        headers={"X-Reporter-Token": owner_token},
        json=wrong,
    )
    client.post(
        f"/api/verifications/{match_id}/submit",
        headers={"X-Reporter-Token": owner_token},
        json=wrong,
    )
    appeal_resp = client.post(
        f"/api/verifications/{match_id}/appeal",
        headers={"X-Reporter-Token": owner_token},
        json={"note": "It has my initials K.S. stamped inside the front flap."},
    )
    assert appeal_resp.status_code == 200

    # Unauthenticated appeal read fails
    assert client.get(f"/api/verifications/{match_id}/appeal").status_code == 401

    # Mock verified Firebase Google bearer token for the Finder on another device/session
    def _mock_verify(auth_header: str | None) -> str | None:
        if auth_header == "Bearer fake-google-finder-jwt":
            return "finder.person@campus.edu"
        return None

    monkeypatch.setattr("backend.routers.items.verify_firebase_bearer_token", _mock_verify)
    monkeypatch.setattr("backend.routers.notifications.verify_firebase_bearer_token", _mock_verify)
    monkeypatch.setattr("backend.routers.verifications.verify_firebase_bearer_token", _mock_verify)

    bearer = {"Authorization": "Bearer fake-google-finder-jwt"}
    my_ids = client.get("/api/items/my-ids", headers=bearer).json()
    assert found_id in my_ids

    notifs = client.get("/api/notifications", headers=bearer).json()
    assert any(
        n["event_type"] == "appeal_submitted" and "K.S." in n["message"] for n in notifs
    )

    appeal_details = client.get(f"/api/verifications/{match_id}/appeal", headers=bearer).json()
    assert appeal_details["appeal_note"] == "It has my initials K.S. stamped inside the front flap."

    approve = client.post(
        f"/api/verifications/{match_id}/finder-decision",
        headers=bearer,
        json={"approved": True},
    )
    assert approve.status_code == 200
    assert approve.json()["status"] == "passed"


def test_full_cross_account_lost_found_appeal_initiate_otp_close(
    client: TestClient,
    monkeypatch,
) -> None:
    def _mock_verify(auth_header: str | None) -> str | None:
        if auth_header == "Bearer lost-user-jwt":
            return "lost.user@campus.edu"
        if auth_header == "Bearer found-user-jwt":
            return "found.user@campus.edu"
        return None

    monkeypatch.setattr("backend.routers.items.verify_firebase_bearer_token", _mock_verify)
    monkeypatch.setattr("backend.routers.notifications.verify_firebase_bearer_token", _mock_verify)
    monkeypatch.setattr("backend.routers.verifications.verify_firebase_bearer_token", _mock_verify)

    lost_bearer = {"Authorization": "Bearer lost-user-jwt"}
    found_bearer = {"Authorization": "Bearer found-user-jwt"}
    now = datetime.now(UTC)

    # 1. Lost guy posts report
    lost_res = client.post(
        "/api/items",
        headers=lost_bearer,
        json={
            "type": "lost",
            "title": "Silver Casio Watch",
            "user_description": "Lost silver Casio A158WA digital watch near Student Union.",
            "location": {"label": "Student Union Hub", "lat": 37.4241, "lng": -122.1704},
            "event_timestamp": (now - timedelta(hours=2)).isoformat(),
        },
    )
    assert lost_res.status_code == 201
    lost_id = lost_res.json()["item"]["id"]

    # 2. Found guy uploads matching report -> both get notified
    found_res = client.post(
        "/api/items",
        headers=found_bearer,
        json={
            "type": "found",
            "title": "Found Silver Digital Watch",
            "user_description": "Found silver Casio A158WA digital watch near Student Union.",
            "location": {"label": "Student Union Hub", "lat": 37.4241, "lng": -122.1704},
            "event_timestamp": (now - timedelta(hours=1)).isoformat(),
            "custom_questions": [
                {"prompt": "What engraving is on the clasp?", "expected_answer": "M.R. 2024"}
            ],
        },
    )
    assert found_res.status_code == 201
    found_data = found_res.json()
    match_id = next(m["id"] for m in found_data["matches"] if m["lost_item_id"] == lost_id)

    assert any(
        n["event_type"] == "match_found"
        for n in client.get("/api/notifications", headers=lost_bearer).json()
    )
    assert any(
        n["event_type"] == "match_found"
        for n in client.get("/api/notifications", headers=found_bearer).json()
    )

    # 3. Lost guy (Google auth only) fails quiz twice and appeals
    questions = client.post(
        f"/api/verifications/{match_id}/start",
        headers=lost_bearer,
    ).json()["questions"]
    wrong = {"answers": [{"question_id": q["id"], "answer": "wrong answer"} for q in questions]}
    client.post(f"/api/verifications/{match_id}/submit", headers=lost_bearer, json=wrong)
    client.post(f"/api/verifications/{match_id}/submit", headers=lost_bearer, json=wrong)
    assert (
        client.post(
            f"/api/verifications/{match_id}/appeal",
            headers=lost_bearer,
            json={"note": "Clasp says M.R. 2024 and strap is missing one link."},
        ).status_code
        == 200
    )

    # 4. Found guy gets appeal request and approves
    found_notifs = client.get("/api/notifications", headers=found_bearer).json()
    assert any(n["event_type"] == "appeal_submitted" for n in found_notifs)
    assert (
        client.post(
            f"/api/verifications/{match_id}/finder-decision",
            headers=found_bearer,
            json={"approved": True},
        ).status_code
        == 200
    )

    # 5. Lost guy initiates handoff & generates OTP; found guy gets alerted without PIN leak
    otp_resp = client.post(f"/api/verifications/{match_id}/claim-pin", headers=lost_bearer)
    assert otp_resp.status_code == 200
    otp = otp_resp.json()["handoff_pin"]
    assert otp is not None and len(otp) == 6

    found_after_otp = client.get("/api/notifications", headers=found_bearer).json()
    assert any("Handoff Initiated" in n["title"] for n in found_after_otp)
    assert all(otp not in n["message"] for n in found_after_otp)

    # 6. Found guy enters wrong OTP (403) then matching OTP (200) -> case closed
    bad = client.post(
        f"/api/verifications/{match_id}/confirm-handoff",
        json={"pin": "000000" if otp != "000000" else "111111"},
    )
    assert bad.status_code == 403

    close = client.post(
        f"/api/verifications/{match_id}/confirm-handoff",
        json={"pin": otp},
    )
    assert close.status_code == 200
    assert close.json()["status"] == "recovered"
