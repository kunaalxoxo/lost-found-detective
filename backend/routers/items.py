"""Items router: report items, semantic search & filters, sighting comments, and direct claim."""

from __future__ import annotations

import html
import re
from datetime import UTC, datetime
from uuid import uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status

from backend.agents.orchestrator import DetectiveOrchestrator
from backend.config import Settings
from backend.dependencies import (
    enforce_rate_limit,
    get_app_settings,
    get_orchestrator,
    get_repo,
)
from backend.models.schemas import (
    ClaimFoundResponse,
    CustomQuestionInput,
    ItemCreateRequest,
    ItemCreateResponse,
    ItemInternalRecord,
    ItemPublicDTO,
    MatchInternalRecord,
    PublicTraits,
    ScoreBreakdown,
    SightingCommentDTO,
    SightingCommentRequest,
)
from backend.services.firestore_repo import RepositoryProtocol, redact_item, redact_match
from backend.services.matching_math import cosine_similarity
from backend.services.security import (
    UploadValidationError,
    create_reporter_token,
    generate_blurred_webp_thumbnail,
    hash_token,
    normalize_private_webp,
    sanitize_text,
    validate_and_decode_image,
    verify_firebase_bearer_token,
)

router = APIRouter(prefix="/api/items", tags=["items"])


def _keyword_boost(query: str, item: ItemInternalRecord) -> float:
    tokens = [t for t in re.findall(r"[a-z0-9]+", query.lower()) if len(t) >= 2]
    if not tokens:
        return 0.0
    haystack = (
        f"{item.title} {item.public_description} {item.category} "
        f"{item.location.label} {item.public_traits.color} {item.public_traits.brand or ''}"
    ).lower()
    hits = sum(1 for tok in tokens if tok in haystack)
    return 0.25 * (hits / len(tokens))


@router.get("/my-ids", response_model=list[str])
async def list_my_item_ids(
    authorization: str | None = Header(default=None),
    repo: RepositoryProtocol = Depends(get_repo),
) -> list[str]:
    """Return item IDs belonging to the authenticated Google/Firebase user's verified email."""
    verified_email = verify_firebase_bearer_token(authorization)
    if not verified_email:
        return []
    records = await repo.list_items()
    return [
        r.id for r in records if (r.contact_channel or "").strip().lower() == verified_email
    ]


@router.get("", response_model=list[ItemPublicDTO])
async def list_items(
    item_type: str | None = Query(default=None, alias="type"),
    zone: str | None = Query(default=None),
    category: str | None = Query(default=None),
    item_status: str | None = Query(default=None, alias="status"),
    active_only: bool = Query(default=False),
    q: str | None = Query(default=None, max_length=200),
    repo: RepositoryProtocol = Depends(get_repo),
    orchestrator: DetectiveOrchestrator = Depends(get_orchestrator),
) -> list[ItemPublicDTO]:
    """Return publicly safe items with optional filters and AI semantic search."""
    if item_type and item_type not in ("lost", "found"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid item type.")

    records = await repo.list_items(item_type=item_type)

    if active_only:
        records = [
            r
            for r in records
            if r.status not in ("verified", "recovered")
            and not r.title.startswith("Direct Claim:")
        ]

    if zone:
        zone_lower = zone.strip().lower()
        records = [r for r in records if zone_lower in r.location.label.lower()]
    if category:
        cat_lower = category.strip().lower()
        records = [r for r in records if r.category.lower() == cat_lower]
    if item_status:
        records = [r for r in records if r.status == item_status]

    clean_q = sanitize_text(q) if q else ""
    if not clean_q:
        return [redact_item(r) for r in records]

    q_embedding = await orchestrator.genai.embed_item(text=clean_q)
    scored: list[tuple[ItemInternalRecord, float]] = []
    for rec in records:
        cos = cosine_similarity(q_embedding, rec.embedding)
        boost = _keyword_boost(clean_q, rec)
        score = min(1.0, round(0.75 * cos + boost, 4))
        if score >= 0.12 or boost > 0.0:
            scored.append((rec, score))

    scored.sort(key=lambda pair: pair[1], reverse=True)
    return [redact_item(rec, relevance_score=score) for rec, score in scored]


@router.post(
    "",
    response_model=ItemCreateResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(enforce_rate_limit)],
)
async def create_item(
    payload: ItemCreateRequest,
    authorization: str | None = Header(default=None),
    repo: RepositoryProtocol = Depends(get_repo),
    orchestrator: DetectiveOrchestrator = Depends(get_orchestrator),
    settings: Settings = Depends(get_app_settings),
) -> ItemCreateResponse:
    """Create a lost or found report and run IntakeVision + DetectiveMatcher synchronously."""
    verified_email = verify_firebase_bearer_token(authorization)
    raw_bytes: bytes | None = None
    verified_mime: str | None = None
    public_thumb: str | None = None
    private_img: str | None = None

    if payload.image_b64:
        try:
            raw_bytes, verified_mime = validate_and_decode_image(
                payload.image_b64,
                payload.image_mime_type,
            )
        except UploadValidationError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            ) from exc

        if payload.type == "found":
            private_img = normalize_private_webp(raw_bytes, max_size=1024)
            public_thumb = generate_blurred_webp_thumbnail(raw_bytes)
        else:
            public_thumb = normalize_private_webp(raw_bytes, max_size=480)

    item_id = str(uuid4())
    reporter_token = create_reporter_token(item_id, settings.hmac_secret)
    clean_desc = sanitize_text(payload.user_description)
    clean_title = sanitize_text(payload.title) if payload.title else "Pending Analysis"
    clean_custom_qs = [
        CustomQuestionInput(
            prompt=sanitize_text(cq.prompt),
            expected_answer=sanitize_text(cq.expected_answer),
        )
        for cq in (payload.custom_questions if payload.type == "found" else [])
    ]
    now = datetime.now(UTC)

    initial_record = ItemInternalRecord(
        id=item_id,
        type=payload.type,
        status="open",
        title=clean_title,
        category="other",
        public_description=clean_desc,
        location=payload.location,
        event_timestamp=payload.event_timestamp,
        image_thumbnail_b64=public_thumb,
        image_private_b64=private_img,
        custom_questions=clean_custom_qs,
        created_at=now,
        reporter_token_hash=hash_token(reporter_token),
        contact_channel=(
            verified_email
            or (sanitize_text(payload.contact_channel).lower() if payload.contact_channel else None)
        ),
    )

    # Run IntakeVisionAgent -> DetectiveMatcherAgent synchronously (Cloud Run safe)
    enriched, matches = await orchestrator.run_intake_and_match(
        item=initial_record,
        image_bytes=raw_bytes,
        image_mime_type=verified_mime,
    )

    return ItemCreateResponse(
        item=redact_item(enriched),
        reporter_token=reporter_token,
        matches_found=len(matches),
        matches=[redact_match(m) for m in matches],
    )


@router.get("/{item_id}/comments", response_model=list[SightingCommentDTO])
async def list_item_comments(
    item_id: str,
    repo: RepositoryProtocol = Depends(get_repo),
) -> list[SightingCommentDTO]:
    """List public sighting comments (strictly restricted to lost items)."""
    item = await repo.get_item(item_id)
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found.")
    if item.type != "lost":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Sighting comments are only enabled on lost-item posts.",
        )
    return await repo.list_comments(item_id)


@router.post(
    "/{item_id}/comments",
    response_model=SightingCommentDTO,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(enforce_rate_limit)],
)
async def add_item_comment(
    item_id: str,
    payload: SightingCommentRequest,
    repo: RepositoryProtocol = Depends(get_repo),
) -> SightingCommentDTO:
    """Post an XSS-sanitized sighting comment on a lost-item post."""
    item = await repo.get_item(item_id)
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found.")
    if item.type != "lost":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Sighting comments are only enabled on lost-item posts.",
        )

    comment = SightingCommentDTO(
        id=str(uuid4()),
        item_id=item_id,
        author_alias=html.escape(sanitize_text(payload.author_alias)),
        message=html.escape(sanitize_text(payload.message)),
        created_at=datetime.now(UTC),
    )
    await repo.save_comment(comment)
    return comment


@router.post(
    "/{item_id}/claim",
    response_model=ClaimFoundResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(enforce_rate_limit)],
)
async def claim_found_item(
    item_id: str,
    authorization: str | None = Header(default=None),
    repo: RepositoryProtocol = Depends(get_repo),
    settings: Settings = Depends(get_app_settings),
) -> ClaimFoundResponse:
    """Create an on-demand claim match from the Found Feed so the user can verify directly."""
    verified_email = verify_firebase_bearer_token(authorization)
    found_item = await repo.get_item(item_id)
    if not found_item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found.")
    if found_item.type != "found":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Direct claims can only be started on found items.",
        )
    if found_item.status == "recovered":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This item has already been recovered.",
        )

    now = datetime.now(UTC)
    lost_id = str(uuid4())
    claimant_token = create_reporter_token(lost_id, settings.hmac_secret)
    shadow_lost = ItemInternalRecord(
        id=lost_id,
        type="lost",
        status="matched",
        title=f"Direct Claim: {found_item.title}",
        category=found_item.category,
        public_description=f"Direct ownership claim initiated for {found_item.title}.",
        public_traits=PublicTraits(color=found_item.public_traits.color),
        location=found_item.location,
        event_timestamp=found_item.event_timestamp,
        created_at=now,
        embedding=found_item.embedding,
        embedding_hash=found_item.embedding_hash,
        reporter_token_hash=hash_token(claimant_token),
        contact_channel=verified_email,
    )
    await repo.save_item(shadow_lost)

    match = MatchInternalRecord(
        id=str(uuid4()),
        lost_item_id=lost_id,
        found_item_id=found_item.id,
        hybrid_score=1.0,
        score_breakdown=ScoreBreakdown(
            vector=1.0, geo=1.0, time=1.0, category=1.0, hybrid_score=1.0
        ),
        reasoning_trace="Direct ownership claim initiated from the Found Feed.",
        status="candidate",
        created_at=now,
    )
    await repo.save_match(match)

    return ClaimFoundResponse(
        match=redact_match(match),
        claimant_token=claimant_token,
        lost_item_id=lost_id,
    )
