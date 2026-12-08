"""IntakeVisionAgent: extracts structured traits, private clues, and cached embeddings."""

from __future__ import annotations

import re

from backend.models.schemas import (
    IntakeVisionOutput,
    ItemCategory,
    PrivateClue,
    PublicTraits,
)
from backend.services.genai_client import GenAIClientWrapper, compute_embedding_hash

_CATEGORY_KEYWORDS: dict[ItemCategory, tuple[str, ...]] = {
    "electronics": (
        "phone",
        "iphone",
        "laptop",
        "macbook",
        "airpods",
        "earbuds",
        "tablet",
        "ipad",
        "charger",
        "watch",
    ),
    "wallet": ("wallet", "cardholder", "purse", "id card", "credit card"),
    "keys": ("key", "keys", "keychain", "fob", "lanyard"),
    "bag": ("backpack", "bag", "tote", "satchel", "duffel"),
    "document": ("passport", "notebook", "binder", "folder", "transcript", "badge"),
    "jewelry": ("ring", "necklace", "bracelet", "earring"),
    "accessory": ("glasses", "sunglasses", "umbrella", "bottle", "hydroflask", "scarf"),
}

_COLORS = (
    "black",
    "silver",
    "blue",
    "red",
    "green",
    "white",
    "gold",
    "gray",
    "grey",
    "brown",
    "pink",
)


def _infer_category(text: str) -> ItemCategory:
    lower = text.lower()
    for cat, kws in _CATEGORY_KEYWORDS.items():
        if any(kw in lower for kw in kws):
            return cat
    return "other"


def _heuristic_intake(user_description: str, explicit_title: str | None) -> IntakeVisionOutput:
    """Deterministic fallback when Gemini API is unavailable or rate-limited."""
    lower = user_description.lower()
    category = _infer_category(user_description)
    color = next((c for c in _COLORS if c in lower), "unknown")

    # Redact digits/serial-like tokens from public description
    public_desc = re.sub(r"\b[A-Z0-9]{4,}\b", "[REDACTED]", user_description)
    words = [w for w in user_description.split() if len(w) > 2][:6]
    title = explicit_title or (
        " ".join(words).title() if words else f"{color.title()} {category.title()}"
    )

    clues: list[PrivateClue] = []
    if "sticker" in lower or "wallpaper" in lower or "case" in lower:
        clues.append(PrivateClue(clue_type="wallpaper_or_sticker", detail=user_description[:160]))
    if "scratch" in lower or "dent" in lower or "crack" in lower:
        clues.append(PrivateClue(clue_type="hidden_damage", detail=user_description[:160]))
    if not clues:
        clues.append(PrivateClue(clue_type="other", detail=user_description[:160]))

    return IntakeVisionOutput(
        title=title[:120],
        category=category,
        public_description=public_desc[:1500],
        public_traits=PublicTraits(color=color),
        private_clues=clues,
    )


class IntakeVisionAgent:
    """Extracts public traits, private verification clues, and multimodal embeddings."""

    def __init__(self, genai: GenAIClientWrapper) -> None:
        self.genai = genai

    async def analyze(
        self,
        *,
        item_type: str,
        user_description: str,
        explicit_title: str | None,
        location_label: str,
        image_bytes: bytes | None = None,
        image_mime_type: str | None = None,
        cached_embedding: list[float] | None = None,
        cached_embedding_hash: str | None = None,
    ) -> tuple[IntakeVisionOutput, list[float], str]:
        """Analyze an item report and return structured output, embedding, and cache hash."""
        prompt = (
            "You are IntakeVisionAgent for a campus Lost & Found Detective system.\n"
            f"Report type: {item_type}\n"
            f"Location: {location_label}\n"
            f"User description: {user_description}\n"
            "Instructions:\n"
            "1. Create a concise title and pick the best category.\n"
            "2. Write a public_description that OMITS sensitive ownership proofs "
            "(serial numbers, lockscreen wallpapers, exact wallet contents, hidden engravings).\n"
            "3. Extract public_traits (color, brand, material, distinctive_public_marks).\n"
            "4. Extract 1-4 human-memorable private_clues (stickers, dents, color accents, "
            "contents, accessories). BAN unmemorable trivia (manufacturing serial numbers, "
            "barcodes, tiny bottom engravings, batch codes) unless the item is serialized "
            "electronics with user-provided details."
        )

        structured = await self.genai.generate_structured(
            model=self.genai.settings.gemini_fast_model,
            prompt=prompt,
            response_schema=IntakeVisionOutput,
            image_bytes=image_bytes,
            image_mime_type=image_mime_type,
        )
        if structured is None:
            structured = _heuristic_intake(user_description, explicit_title)
        elif explicit_title:
            structured.title = explicit_title[:120]

        embed_text = (
            f"{structured.title} | {structured.category} | "
            f"{structured.public_traits.color} {structured.public_traits.brand or ''} | "
            f"{structured.public_description}"
        )
        new_hash = compute_embedding_hash(
            embed_text, None if image_bytes is None else str(len(image_bytes))
        )

        if cached_embedding and cached_embedding_hash == new_hash:
            embedding = cached_embedding
        else:
            embedding = await self.genai.embed_item(
                text=embed_text,
                image_bytes=image_bytes,
                image_mime_type=image_mime_type,
            )

        return structured, embedding, new_hash
