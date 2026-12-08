"""Lightweight programmatic demo seeder (zero large binary files in git)."""

from __future__ import annotations

import io
from datetime import UTC, datetime, timedelta

from PIL import Image, ImageDraw

from backend.agents.orchestrator import DetectiveOrchestrator
from backend.config import Settings
from backend.models.schemas import (
    ItemInternalRecord,
    LocationSchema,
    MatchInternalRecord,
    NotificationInternalRecord,
    PrivateClue,
    PublicTraits,
)
from backend.services.firestore_repo import RepositoryProtocol
from backend.services.genai_client import compute_embedding_hash, deterministic_fallback_embedding
from backend.services.matching_math import compute_hybrid_score
from backend.services.security import (
    create_reporter_token,
    generate_blurred_webp_thumbnail,
    hash_token,
    normalize_private_webp,
)

DEMO_LOST_ID = "demo-lost-macbook-001"
DEMO_FOUND_ID = "demo-found-macbook-001"
DEMO_MATCH_ID = "demo-match-macbook-001"
DEMO_LOST_KEYS_ID = "demo-lost-keys-002"
DEMO_FOUND_KEYS_ID = "demo-found-keys-002"


def _make_sample_laptop_png() -> bytes:
    """Render a tiny procedural laptop illustration in memory (<10 KB)."""
    img = Image.new("RGB", (480, 320), color=(232, 236, 242))
    draw = ImageDraw.Draw(img)
    # Silver MacBook body
    draw.rounded_rectangle(
        [90, 60, 390, 260], radius=18, fill=(185, 192, 202), outline=(90, 98, 110), width=3
    )
    # Blue mountain sticker on corner
    draw.polygon([(310, 220), (340, 175), (370, 220)], fill=(37, 99, 235))
    # Subtle scratch mark
    draw.line([(125, 95), (165, 112)], fill=(120, 125, 135), width=2)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def get_demo_tokens(settings: Settings) -> dict[str, dict[str, str]]:
    """Return deterministic HMAC-signed demo persona tokens for seeded items."""
    return {
        "owner": {
            "label": "Alex (Lost Laptop Owner)",
            "item_id": DEMO_LOST_ID,
            "reporter_token": create_reporter_token(
                DEMO_LOST_ID, settings.hmac_secret, nonce="demoowner01"
            ),
        },
        "finder": {
            "label": "Jordan (Found Laptop Finder)",
            "item_id": DEMO_FOUND_ID,
            "reporter_token": create_reporter_token(
                DEMO_FOUND_ID, settings.hmac_secret, nonce="demofinder01"
            ),
        },
    }


async def seed_demo_data(
    repo: RepositoryProtocol,
    orchestrator: DetectiveOrchestrator,
    settings: Settings,
) -> dict[str, dict[str, str]]:
    """Populate realistic demo items idempotently across Cloud Run cold starts."""
    cleanup_fn = getattr(repo, "cleanup_prelaunch_test_data", None)
    if cleanup_fn is not None:
        await cleanup_fn()

    demo_tokens = get_demo_tokens(settings)
    if await repo.get_item(DEMO_LOST_ID) is not None:
        return demo_tokens

    now = datetime.now(UTC)
    raw_laptop = _make_sample_laptop_png()
    private_webp = normalize_private_webp(raw_laptop)
    blurred_webp = generate_blurred_webp_thumbnail(raw_laptop)

    lost_text = "Space Gray MacBook Pro 14 laptop backpack Main Library 2nd floor"
    found_text = "Silver Gray MacBook Pro 14 laptop Main Library Information Desk"

    lost_item = ItemInternalRecord(
        id=DEMO_LOST_ID,
        type="lost",
        status="matched",
        title="Space Gray MacBook Pro 14",
        category="electronics",
        public_description=(
            "Lost a 14-inch silver/space-gray laptop near the Main Library quiet study area."
        ),
        public_traits=PublicTraits(
            color="silver",
            brand="Apple",
            material="aluminum",
            distinctive_public_marks=["14-inch aluminum chassis"],
        ),
        location=LocationSchema(label="Main Library Security Desk", lat=37.4275, lng=-122.1697),
        event_timestamp=now - timedelta(hours=5),
        image_thumbnail_b64=None,
        is_demo=True,
        created_at=now - timedelta(hours=4),
        private_clues=[
            PrivateClue(
                clue_type="wallpaper_or_sticker",
                detail="Blue mountain triangle sticker on bottom-right lid",
            ),
            PrivateClue(
                clue_type="hidden_damage", detail="Small diagonal scratch near top-left hinge"
            ),
            PrivateClue(clue_type="serial_or_engraving", detail="Asset tag ending in 4829"),
        ],
        embedding=deterministic_fallback_embedding(lost_text),
        embedding_hash=compute_embedding_hash(lost_text),
        reporter_token_hash=hash_token(demo_tokens["owner"]["reporter_token"]),
        contact_channel="alex.demo@campus.edu",
    )

    found_item = ItemInternalRecord(
        id=DEMO_FOUND_ID,
        type="found",
        status="matched",
        title="Found 14-inch Aluminum Laptop",
        category="electronics",
        public_description=(
            "Found an unattended 14-inch silver aluminum laptop on a study table at Main Library."
        ),
        public_traits=PublicTraits(
            color="silver",
            brand="Apple",
            material="aluminum",
            distinctive_public_marks=["14-inch aluminum chassis"],
        ),
        location=LocationSchema(label="Main Library Security Desk", lat=37.4276, lng=-122.1695),
        event_timestamp=now - timedelta(hours=3),
        image_thumbnail_b64=blurred_webp,
        image_private_b64=private_webp,
        is_demo=True,
        created_at=now - timedelta(hours=2),
        private_clues=[
            PrivateClue(
                clue_type="wallpaper_or_sticker",
                detail="Blue mountain triangle sticker on bottom-right corner",
            ),
            PrivateClue(clue_type="hidden_damage", detail="Diagonal scratch near top-left corner"),
            PrivateClue(
                clue_type="serial_or_engraving", detail="Bottom sticker serial ends in 4829"
            ),
        ],
        embedding=deterministic_fallback_embedding(found_text),
        embedding_hash=compute_embedding_hash(found_text),
        reporter_token_hash=hash_token(demo_tokens["finder"]["reporter_token"]),
        contact_channel="jordan.finder@campus.edu",
    )

    lost_keys = ItemInternalRecord(
        id=DEMO_LOST_KEYS_ID,
        type="lost",
        status="open",
        title="Keychain with Brass Keys and Blue Lanyard",
        category="keys",
        public_description=(
            "Dropped a set of two brass keys on a navy campus lanyard near Engineering Quad."
        ),
        public_traits=PublicTraits(
            color="blue", material="metal", distinctive_public_marks=["navy lanyard"]
        ),
        location=LocationSchema(label="Engineering Quad Front Desk", lat=37.4292, lng=-122.1731),
        event_timestamp=now - timedelta(hours=8),
        is_demo=True,
        created_at=now - timedelta(hours=7),
        private_clues=[
            PrivateClue(clue_type="other", detail="Mini brass flashlight and tag 'Lab 304'")
        ],
        embedding=deterministic_fallback_embedding("brass keys blue navy lanyard engineering quad"),
        embedding_hash=compute_embedding_hash("keys"),
        reporter_token_hash=hash_token("demo-keys-owner"),
    )

    await repo.save_item(lost_item)
    await repo.save_item(found_item)
    await repo.save_item(lost_keys)

    breakdown = compute_hybrid_score(
        vector_score=0.89,
        geo_score=0.99,
        time_score=0.98,
        category_match=True,
    )
    match = MatchInternalRecord(
        id=DEMO_MATCH_ID,
        lost_item_id=DEMO_LOST_ID,
        found_item_id=DEMO_FOUND_ID,
        hybrid_score=breakdown.hybrid_score,
        score_breakdown=breakdown,
        reasoning_trace=(
            "High multimodal alignment for silver 14-inch Apple laptop reported and found at "
            "Main Library within 2 hours."
        ),
        status="candidate",
        created_at=now - timedelta(hours=2),
    )
    await repo.save_match(match)

    owner_notif = NotificationInternalRecord(
        id="demo-notif-owner-001",
        recipient_token_hash=lost_item.reporter_token_hash,
        match_id=DEMO_MATCH_ID,
        event_type="match_found",
        title="Potential Match Found: Space Gray MacBook Pro 14",
        message=(
            "DetectiveMatcherAgent found a 94% match near Main Library. "
            "Complete the 3-question ownership check to unlock recovery."
        ),
        read=False,
        created_at=now - timedelta(hours=1),
    )
    await repo.save_notification(owner_notif)

    return demo_tokens
