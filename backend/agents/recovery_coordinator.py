"""RecoveryCoordinatorAgent: grounded campus safe-zone selection and handoff notifications."""

from __future__ import annotations

import json

from backend.models.schemas import (
    LocationSchema,
    RecoveryCoordinatorOutput,
    SafeZone,
)
from backend.services.genai_client import GenAIClientWrapper
from backend.services.matching_math import haversine_km

# Curated campus safe-zone registry (no hallucinated coordinates)
CAMPUS_SAFE_ZONES: list[dict[str, object]] = [
    {
        "name": "Main Library Security Desk",
        "address": "101 University Ave, Ground Floor Lobby",
        "lat": 37.4275,
        "lng": -122.1697,
        "suggested_window": "Daily 08:00 - 22:00",
    },
    {
        "name": "Student Union Information & Lost-and-Found Hub",
        "address": "250 Campus Center Plaza, Suite 110",
        "lat": 37.4241,
        "lng": -122.1705,
        "suggested_window": "Mon-Fri 09:00 - 18:00",
    },
    {
        "name": "Engineering Quad Front Desk",
        "address": "415 Engineering Way, Atrium Reception",
        "lat": 37.4292,
        "lng": -122.1731,
        "suggested_window": "Mon-Fri 08:30 - 17:30",
    },
    {
        "name": "Campus Recreation & Athletics Desk",
        "address": "600 Stadium Rd, Main Entrance",
        "lat": 37.4314,
        "lng": -122.1628,
        "suggested_window": "Daily 07:00 - 21:00",
    },
]


def select_campus_safe_zone(lat: float, lng: float) -> dict[str, object]:
    """Deterministic tool: select the nearest curated campus safe zone and build Maps URL."""
    best = min(
        CAMPUS_SAFE_ZONES,
        key=lambda z: haversine_km(lat, lng, float(z["lat"]), float(z["lng"])),
    )
    z_lat = float(best["lat"])
    z_lng = float(best["lng"])
    return {
        "name": str(best["name"]),
        "address": str(best["address"]),
        "lat": z_lat,
        "lng": z_lng,
        "maps_url": f"https://www.google.com/maps/search/?api=1&query={z_lat},{z_lng}",
        "suggested_window": str(best["suggested_window"]),
    }


class RecoveryCoordinatorAgent:
    """Coordinates safe handoff using deterministic safe-zone grounding and Gemini copy."""

    def __init__(self, genai: GenAIClientWrapper) -> None:
        self.genai = genai

    async def coordinate(
        self,
        *,
        item_title: str,
        found_location: LocationSchema,
    ) -> RecoveryCoordinatorOutput:
        """Select closest grounded safe zone and draft claimant/finder notifications."""
        zone_dict = select_campus_safe_zone(found_location.lat, found_location.lng)
        safe_zone = SafeZone.model_validate(zone_dict)

        prompt = (
            "You are RecoveryCoordinatorAgent. Draft concise, helpful notification messages for "
            "the verified claimant and the finder.\n"
            "CRITICAL SECURITY RULE: NEVER include any 6-digit PIN in either notification. "
            "Instruct the finder to ask for the claimant's 6-digit PIN in person at the zone.\n"
            f"Item: {item_title}\n"
            f"Grounded SafeZone: {json.dumps(zone_dict)}"
        )
        llm_out = await self.genai.generate_structured(
            model=self.genai.settings.gemini_fast_model,
            prompt=prompt,
            response_schema=RecoveryCoordinatorOutput,
        )
        if llm_out is not None:
            # Always enforce deterministic grounded safe_zone coordinates and URL
            llm_out.safe_zone = safe_zone
            return llm_out

        return RecoveryCoordinatorOutput(
            safe_zone=safe_zone,
            claimant_notification_title=f"Ownership Verified: {item_title}",
            claimant_notification_message=(
                f"Meet at {safe_zone.name} ({safe_zone.address}, {safe_zone.suggested_window}). "
                "Present your one-time 6-digit PIN from verification to complete handoff."
            ),
            finder_notification_title=f"Verified Owner Ready: {item_title}",
            finder_notification_message=(
                f"Please bring the item to {safe_zone.name} ({safe_zone.address}, "
                f"{safe_zone.suggested_window}). Ask the claimant for their 6-digit PIN in person "
                "and enter it in the app to confirm recovery."
            ),
        )
