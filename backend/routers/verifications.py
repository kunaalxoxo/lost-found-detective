"""Verifications router: dynamic quiz, manual-review appeals, PIN issuance, and handoff."""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, status

from backend.agents.orchestrator import DetectiveOrchestrator
from backend.config import Settings
from backend.dependencies import (
    enforce_rate_limit,
    get_app_settings,
    get_orchestrator,
    get_repo,
)
from backend.models.schemas import (
    AppealRequest,
    AppealResponse,
    ConfirmHandoffRequest,
    ConfirmHandoffResponse,
    FinderDecisionRequest,
    FinderDecisionResponse,
    HandoffModeRequest,
    MatchInternalRecord,
    MatchPublicDTO,
    NotificationInternalRecord,
    VerificationInternalRecord,
    VerificationStartResponse,
    VerificationSubmitRequest,
    VerificationSubmitResponse,
)
from backend.services.firestore_repo import RepositoryProtocol, redact_match
from backend.services.security import (
    generate_handoff_pin,
    hash_pin,
    hash_token,
    sanitize_text,
    verify_firebase_bearer_token,
    verify_pin,
    verify_reporter_token,
)

router = APIRouter(prefix="/api/verifications", tags=["verifications"])
MAX_ATTEMPTS = 2


async def _require_owner_auth(
    match: MatchInternalRecord,
    x_reporter_token: str | None,
    authorization: str | None,
    repo: RepositoryProtocol,
    settings: Settings,
) -> str:
    """Verify claimant access via X-Reporter-Token or verified Google email, return token hash."""
    if x_reporter_token and verify_reporter_token(
        x_reporter_token, match.lost_item_id, settings.hmac_secret
    ):
        return hash_token(x_reporter_token)

    verified_email = verify_firebase_bearer_token(authorization)
    lost_item = await repo.get_item(match.lost_item_id)
    if (
        verified_email
        and lost_item
        and (lost_item.contact_channel or "").strip().lower() == verified_email
    ):
        return lost_item.reporter_token_hash

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Valid lost-item X-Reporter-Token or Google account authorization is required.",
    )


@router.post(
    "/{match_id}/start",
    response_model=VerificationStartResponse,
    dependencies=[Depends(enforce_rate_limit)],
)
async def start_verification(
    match_id: str,
    x_reporter_token: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
    repo: RepositoryProtocol = Depends(get_repo),
    orchestrator: DetectiveOrchestrator = Depends(get_orchestrator),
    settings: Settings = Depends(get_app_settings),
) -> VerificationStartResponse:
    """Generate or resume a 3-question ownership challenge for the lost-item reporter."""
    match = await repo.get_match(match_id)
    if not match:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Match not found.")

    claimant_hash = await _require_owner_auth(
        match, x_reporter_token, authorization, repo, settings
    )

    existing = await repo.get_verification_by_match(match_id)
    if existing:
        if existing.status == "rejected":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Verification was rejected by the finder.",
            )
        return VerificationStartResponse(
            verification_id=existing.id,
            match_id=existing.match_id,
            status=existing.status,
            attempts_used=existing.attempts_used,
            max_attempts=MAX_ATTEMPTS,
            questions=existing.questions,
        )

    found_item = await repo.get_item(match.found_item_id)
    if not found_item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Found item missing.")

    quiz = await orchestrator.run_generate_quiz(found_item)
    verification = VerificationInternalRecord(
        id=str(uuid4()),
        match_id=match_id,
        status="pending",
        attempts_used=0,
        questions=quiz.questions,
        claimant_token_hash=claimant_hash,
        expected_rubric=quiz.expected_rubric,
        created_at=datetime.now(UTC),
    )
    await repo.save_verification(verification)
    await repo.save_match(match.model_copy(update={"status": "verifying"}))

    return VerificationStartResponse(
        verification_id=verification.id,
        match_id=match_id,
        status=verification.status,
        attempts_used=0,
        max_attempts=MAX_ATTEMPTS,
        questions=verification.questions,
    )


@router.post(
    "/{match_id}/submit",
    response_model=VerificationSubmitResponse,
    dependencies=[Depends(enforce_rate_limit)],
)
async def submit_verification(
    match_id: str,
    payload: VerificationSubmitRequest,
    x_reporter_token: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
    repo: RepositoryProtocol = Depends(get_repo),
    orchestrator: DetectiveOrchestrator = Depends(get_orchestrator),
    settings: Settings = Depends(get_app_settings),
) -> VerificationSubmitResponse:
    """Grade claimant answers; transitions to manual_review after 2 failed attempts."""
    match = await repo.get_match(match_id)
    if not match:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Match not found.")

    await _require_owner_auth(match, x_reporter_token, authorization, repo, settings)

    verification = await repo.get_verification_by_match(match_id)
    if not verification:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Verification session not started.",
        )

    if verification.status in ("manual_review", "rejected") or (
        verification.attempts_used >= MAX_ATTEMPTS and verification.status != "passed"
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Quiz attempts exhausted. Submit a manual-review appeal to the finder.",
        )
    if verification.status == "passed":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Verification already passed.",
        )

    grade = await orchestrator.run_grade_verification(
        questions=verification.questions,
        rubric=verification.expected_rubric,
        answers=payload.answers,
    )

    attempts = verification.attempts_used + 1
    found_item = await repo.get_item(match.found_item_id)
    lost_item = await repo.get_item(match.lost_item_id)
    if not found_item or not lost_item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item records missing.")

    if not grade.passed:
        new_status = "manual_review" if attempts >= MAX_ATTEMPTS else "failed"
        updated = verification.model_copy(
            update={
                "attempts_used": attempts,
                "status": new_status,
                "grading_result": grade.model_dump(),
            }
        )
        await repo.save_verification(updated)
        return VerificationSubmitResponse(
            verification_id=verification.id,
            match_id=match_id,
            passed=False,
            status=new_status,
            attempts_used=attempts,
            max_attempts=MAX_ATTEMPTS,
            feedback=(
                "2 attempts used. You can now send a short private appeal note for finder review."
                if new_status == "manual_review"
                else "Answers did not sufficiently match private item details. One attempt remains."
            ),
        )

    pin = generate_handoff_pin()
    pin_hashed = hash_pin(pin, settings.hmac_secret)
    recovery = await orchestrator.run_recovery_coordination(
        item_title=found_item.title,
        found_item=found_item,
    )

    updated = verification.model_copy(
        update={
            "attempts_used": attempts,
            "status": "passed",
            "grading_result": grade.model_dump(),
            "handoff_pin_hash": pin_hashed,
            "safe_zone": recovery.safe_zone,
        }
    )
    await repo.save_verification(updated)
    await repo.save_match(
        match.model_copy(
            update={
                "status": "verified",
                "handoff_mode": "pickup",
                "safe_zone": recovery.safe_zone,
                "handoff_details": (
                    f"Pickup at {recovery.safe_zone.name} ({recovery.safe_zone.suggested_window})"
                ),
            }
        )
    )
    await repo.save_item(lost_item.model_copy(update={"status": "verified"}))
    await repo.save_item(found_item.model_copy(update={"status": "verified"}))

    now = datetime.now(UTC)
    await repo.save_notification(
        NotificationInternalRecord(
            id=str(uuid4()),
            recipient_token_hash=lost_item.reporter_token_hash,
            match_id=match_id,
            event_type="handoff_ready",
            title=recovery.claimant_notification_title,
            message=recovery.claimant_notification_message,
            maps_url=recovery.safe_zone.maps_url,
            created_at=now,
        )
    )
    await repo.save_notification(
        NotificationInternalRecord(
            id=str(uuid4()),
            recipient_token_hash=found_item.reporter_token_hash,
            match_id=match_id,
            event_type="handoff_ready",
            title=recovery.finder_notification_title,
            message=recovery.finder_notification_message,
            maps_url=recovery.safe_zone.maps_url,
            created_at=now,
        )
    )

    return VerificationSubmitResponse(
        verification_id=verification.id,
        match_id=match_id,
        passed=True,
        status="passed",
        attempts_used=attempts,
        max_attempts=MAX_ATTEMPTS,
        feedback="Ownership verified! Save your one-time 6-digit PIN and meet at the safe zone.",
        handoff_pin=pin,
        safe_zone=recovery.safe_zone,
        revealed_image_b64=found_item.image_private_b64,
    )


@router.post(
    "/{match_id}/appeal",
    response_model=AppealResponse,
    dependencies=[Depends(enforce_rate_limit)],
)
async def submit_appeal(
    match_id: str,
    payload: AppealRequest,
    x_reporter_token: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
    repo: RepositoryProtocol = Depends(get_repo),
    settings: Settings = Depends(get_app_settings),
) -> AppealResponse:
    """Allow claimant in manual_review to send 1 short private note to the finder."""
    match = await repo.get_match(match_id)
    if not match:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Match not found.")

    await _require_owner_auth(match, x_reporter_token, authorization, repo, settings)

    verification = await repo.get_verification_by_match(match_id)
    if not verification or verification.status != "manual_review":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Match is not in manual_review status.",
        )
    if verification.appeal_note is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Appeal note has already been submitted for this match.",
        )

    clean_note = sanitize_text(payload.note)
    await repo.save_verification(verification.model_copy(update={"appeal_note": clean_note}))

    found_item = await repo.get_item(match.found_item_id)
    if found_item and found_item.reporter_token_hash:
        await repo.save_notification(
            NotificationInternalRecord(
                id=str(uuid4()),
                recipient_token_hash=found_item.reporter_token_hash,
                match_id=match_id,
                event_type="appeal_submitted",
                title=f"Manual Review Appeal: {found_item.title}",
                message=f"Claimant sent a private appeal note: \"{clean_note}\"",
                created_at=datetime.now(UTC),
            )
        )

    return AppealResponse(
        verification_id=verification.id,
        match_id=match_id,
        status="manual_review",
        message="Appeal note sent to the finder for manual review.",
    )


@router.get("/{match_id}/appeal")
async def get_appeal_details(
    match_id: str,
    x_reporter_token: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
    repo: RepositoryProtocol = Depends(get_repo),
    settings: Settings = Depends(get_app_settings),
) -> dict[str, object]:
    """Return the private appeal note for the match finder or claimant."""
    match = await repo.get_match(match_id)
    if not match:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Match not found.")

    found_item = await repo.get_item(match.found_item_id)
    lost_item = await repo.get_item(match.lost_item_id)
    verified_email = verify_firebase_bearer_token(authorization)

    has_token = bool(
        x_reporter_token
        and (
            verify_reporter_token(x_reporter_token, match.found_item_id, settings.hmac_secret)
            or verify_reporter_token(x_reporter_token, match.lost_item_id, settings.hmac_secret)
        )
    )
    has_google = bool(
        verified_email
        and (
            (found_item and (found_item.contact_channel or "").strip().lower() == verified_email)
            or (lost_item and (lost_item.contact_channel or "").strip().lower() == verified_email)
        )
    )
    if not (has_token or has_google):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Valid finder or owner authentication required.",
        )

    verification = await repo.get_verification_by_match(match_id)
    return {
        "match_id": match_id,
        "status": verification.status if verification else "none",
        "appeal_note": verification.appeal_note if verification else None,
    }


@router.post(
    "/{match_id}/finder-decision",
    response_model=FinderDecisionResponse,
    dependencies=[Depends(enforce_rate_limit)],
)
async def finder_decision(
    match_id: str,
    payload: FinderDecisionRequest,
    x_reporter_token: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
    repo: RepositoryProtocol = Depends(get_repo),
    orchestrator: DetectiveOrchestrator = Depends(get_orchestrator),
    settings: Settings = Depends(get_app_settings),
) -> FinderDecisionResponse:
    """Finder approves or rejects a claimant's manual-review appeal."""
    match = await repo.get_match(match_id)
    if not match:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Match not found.")

    found_item = await repo.get_item(match.found_item_id)
    lost_item = await repo.get_item(match.lost_item_id)
    if not found_item or not lost_item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item records missing.")

    has_token = bool(
        x_reporter_token
        and verify_reporter_token(x_reporter_token, match.found_item_id, settings.hmac_secret)
    )
    verified_email = verify_firebase_bearer_token(authorization)
    has_google = bool(
        verified_email and (found_item.contact_channel or "").strip().lower() == verified_email
    )
    if not (has_token or has_google):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Valid found-item X-Reporter-Token or Google account authorization is required.",
        )

    verification = await repo.get_verification_by_match(match_id)
    if not verification or verification.status != "manual_review":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Match is not awaiting manual review.",
        )

    now = datetime.now(UTC)
    if not payload.approved:
        await repo.save_verification(verification.model_copy(update={"status": "rejected"}))
        await repo.save_match(match.model_copy(update={"status": "rejected"}))
        await repo.save_notification(
            NotificationInternalRecord(
                id=str(uuid4()),
                recipient_token_hash=lost_item.reporter_token_hash,
                match_id=match_id,
                event_type="appeal_rejected",
                title=f"Appeal Declined: {found_item.title}",
                message="The finder declined the manual review appeal.",
                created_at=now,
            )
        )
        return FinderDecisionResponse(
            match_id=match_id,
            status="rejected",
            message="Manual review appeal rejected.",
        )

    recovery = await orchestrator.run_recovery_coordination(
        item_title=found_item.title,
        found_item=found_item,
    )
    await repo.save_verification(
        verification.model_copy(
            update={
                "status": "passed",
                "safe_zone": recovery.safe_zone,
            }
        )
    )
    await repo.save_match(
        match.model_copy(
            update={
                "status": "verified",
                "handoff_mode": "pickup",
                "safe_zone": recovery.safe_zone,
                "handoff_details": (
                    f"Pickup at {recovery.safe_zone.name} ({recovery.safe_zone.suggested_window})"
                ),
            }
        )
    )
    await repo.save_item(lost_item.model_copy(update={"status": "verified"}))
    await repo.save_item(found_item.model_copy(update={"status": "verified"}))

    await repo.save_notification(
        NotificationInternalRecord(
            id=str(uuid4()),
            recipient_token_hash=lost_item.reporter_token_hash,
            match_id=match_id,
            event_type="handoff_ready",
            title=recovery.claimant_notification_title,
            message=(
                f"{recovery.claimant_notification_message} "
                "Open your verified match to claim your one-time 6-digit PIN."
            ),
            maps_url=recovery.safe_zone.maps_url,
            created_at=now,
        )
    )
    await repo.save_notification(
        NotificationInternalRecord(
            id=str(uuid4()),
            recipient_token_hash=found_item.reporter_token_hash,
            match_id=match_id,
            event_type="handoff_ready",
            title=recovery.finder_notification_title,
            message=recovery.finder_notification_message,
            maps_url=recovery.safe_zone.maps_url,
            created_at=now,
        )
    )

    return FinderDecisionResponse(
        match_id=match_id,
        status="passed",
        message="Appeal approved! Safe zone coordinated and claimant notified.",
        safe_zone=recovery.safe_zone,
    )


@router.post(
    "/{match_id}/claim-pin",
    response_model=VerificationSubmitResponse,
    dependencies=[Depends(enforce_rate_limit)],
)
async def claim_handoff_pin(
    match_id: str,
    x_reporter_token: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
    repo: RepositoryProtocol = Depends(get_repo),
    settings: Settings = Depends(get_app_settings),
) -> VerificationSubmitResponse:
    """Issue a one-time 6-digit PIN to the claimant after manual-review approval."""
    match = await repo.get_match(match_id)
    if not match:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Match not found.")

    await _require_owner_auth(match, x_reporter_token, authorization, repo, settings)

    verification = await repo.get_verification_by_match(match_id)
    if not verification or verification.status != "passed":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Verification has not passed.",
        )

    found_item = await repo.get_item(match.found_item_id)
    if not found_item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Found item missing.")

    pin = generate_handoff_pin()
    pin_hashed = hash_pin(pin, settings.hmac_secret)
    await repo.save_verification(verification.model_copy(update={"handoff_pin_hash": pin_hashed}))
    await repo.save_match(
        match.model_copy(
            update={
                "handoff_mode": match.handoff_mode or "pickup",
                "handoff_details": (
                    "Handoff initiated by owner. Finder: enter the 6-digit OTP to close the case."
                ),
            }
        )
    )
    if found_item.reporter_token_hash:
        await repo.save_notification(
            NotificationInternalRecord(
                id=str(uuid4()),
                recipient_token_hash=found_item.reporter_token_hash,
                match_id=match_id,
                event_type="handoff_ready",
                title=f"Handoff Initiated: {found_item.title}",
                message=(
                    "The verified owner initiated handoff and generated their 6-digit OTP. "
                    "Enter that OTP on the match card at meetup to close the case."
                ),
                maps_url=verification.safe_zone.maps_url if verification.safe_zone else None,
                created_at=datetime.now(UTC),
            )
        )

    return VerificationSubmitResponse(
        verification_id=verification.id,
        match_id=match_id,
        passed=True,
        status="passed",
        attempts_used=verification.attempts_used,
        max_attempts=MAX_ATTEMPTS,
        feedback=(
            "Manual review approved! Save your one-time 6-digit PIN and meet at the safe zone."
        ),
        handoff_pin=pin,
        safe_zone=verification.safe_zone,
        revealed_image_b64=found_item.image_private_b64,
    )


@router.post(
    "/{match_id}/confirm-handoff",
    response_model=ConfirmHandoffResponse,
    dependencies=[Depends(enforce_rate_limit)],
)
async def confirm_handoff(
    match_id: str,
    payload: ConfirmHandoffRequest,
    x_reporter_token: str | None = Header(default=None),
    repo: RepositoryProtocol = Depends(get_repo),
    settings: Settings = Depends(get_app_settings),
) -> ConfirmHandoffResponse:
    """Confirm handoff from any participant/device using the one-time 6-digit OTP."""
    match = await repo.get_match(match_id)
    if not match:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Match not found.")

    if x_reporter_token:
        is_finder = verify_reporter_token(
            x_reporter_token, match.found_item_id, settings.hmac_secret
        )
        is_owner = verify_reporter_token(x_reporter_token, match.lost_item_id, settings.hmac_secret)
        if not (is_finder or is_owner):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Valid owner or finder X-Reporter-Token header is required.",
            )

    verification = await repo.get_verification_by_match(match_id)
    if not verification or verification.status != "passed":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Verification has not passed yet.",
        )
    if not verification.handoff_pin_hash:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "The owner has not generated their 6-digit handoff OTP yet. "
                "Ask them to click Initiate Handoff first."
            ),
        )

    if not verify_pin(payload.pin, verification.handoff_pin_hash, settings.hmac_secret):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid 6-digit handoff PIN.",
        )

    lost_item = await repo.get_item(match.lost_item_id)
    found_item = await repo.get_item(match.found_item_id)
    if lost_item:
        await repo.save_item(lost_item.model_copy(update={"status": "recovered"}))
    if found_item:
        await repo.save_item(found_item.model_copy(update={"status": "recovered"}))

    await repo.save_match(match.model_copy(update={"status": "recovered"}))
    await repo.save_verification(verification.model_copy(update={"handoff_pin_hash": None}))

    now = datetime.now(UTC)
    for item in (lost_item, found_item):
        if item:
            await repo.save_notification(
                NotificationInternalRecord(
                    id=str(uuid4()),
                    recipient_token_hash=item.reporter_token_hash,
                    match_id=match_id,
                    event_type="item_recovered",
                    title=f"Recovery Complete: {item.title}",
                    message="In-person PIN handoff confirmed. Case closed as recovered.",
                    created_at=now,
                )
            )

    return ConfirmHandoffResponse(
        match_id=match_id,
        status="recovered",
        message="Handoff confirmed. Both items marked as recovered.",
    )


@router.post(
    "/{match_id}/handoff-mode",
    response_model=MatchPublicDTO,
    dependencies=[Depends(enforce_rate_limit)],
)
async def set_handoff_mode(
    match_id: str,
    payload: HandoffModeRequest,
    x_reporter_token: str | None = Header(default=None),
    repo: RepositoryProtocol = Depends(get_repo),
    settings: Settings = Depends(get_app_settings),
) -> MatchPublicDTO:
    """Allow verified owner or finder to select safe-zone pickup or campus delivery."""
    match = await repo.get_match(match_id)
    if not match:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Match not found.")

    is_owner = bool(
        x_reporter_token
        and verify_reporter_token(x_reporter_token, match.lost_item_id, settings.hmac_secret)
    )
    is_finder = bool(
        x_reporter_token
        and verify_reporter_token(x_reporter_token, match.found_item_id, settings.hmac_secret)
    )
    if not (is_owner or is_finder):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Valid owner or finder X-Reporter-Token header is required.",
        )
    if match.status != "verified":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Handoff mode can only be updated on verified matches.",
        )

    verification = await repo.get_verification_by_match(match_id)
    safe_zone = match.safe_zone or (verification.safe_zone if verification else None)
    clean_note = sanitize_text(payload.note) if payload.note else None

    if payload.mode == "pickup":
        details = clean_note or (
            f"Pickup at {safe_zone.name} ({safe_zone.suggested_window})"
            if safe_zone
            else "Pickup at campus safe zone"
        )
    else:
        details = clean_note or "Direct campus delivery/meetup coordinated by participants."

    updated_match = match.model_copy(
        update={
            "handoff_mode": payload.mode,
            "handoff_details": details,
            "safe_zone": safe_zone,
        }
    )
    await repo.save_match(updated_match)

    other_item_id = match.found_item_id if is_owner else match.lost_item_id
    other_item = await repo.get_item(other_item_id)
    if other_item and other_item.reporter_token_hash:
        role_label = "Owner" if is_owner else "Finder"
        mode_label = "Safe-Zone Pickup" if payload.mode == "pickup" else "Direct Delivery"
        await repo.save_notification(
            NotificationInternalRecord(
                id=str(uuid4()),
                recipient_token_hash=other_item.reporter_token_hash,
                match_id=match_id,
                event_type="handoff_updated",
                title=f"Handoff Preference Updated ({mode_label})",
                message=f"{role_label} selected {mode_label}: {details}",
                maps_url=safe_zone.maps_url if (safe_zone and payload.mode == "pickup") else None,
                created_at=datetime.now(UTC),
            )
        )

    return redact_match(updated_match)
