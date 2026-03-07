"""Ting electrical-safety sensor integration.

Set TING_EMAIL and TING_PASSWORD in .env to connect to the Ting cloud.
Without credentials, realistic demo data is returned so the dashboard
is still usable out of the box.

Data structure returned by get_sensor_data():
  {
    "status":           "online" | "offline" | "unknown",
    "demo":             bool,          # True when using demo data
    "safety_score":     int 0-100,
    "device_name":      str,
    "location":         str,
    "last_seen":        ISO-8601 UTC,
    "model":            str,
    "firmware":         str,
    "alerts": [
      { "id", "type", "severity", "message", "timestamp", "resolved" }
    ],
    "electrical_stats": {
      "voltage":     float (V),
      "frequency":   float (Hz),
      "noise_level": "low" | "moderate" | "high",
      "noise_db":    float,
    },
    "recent_events": [
      { "type", "timestamp", "note" }
    ],
  }
"""

import os
import time
from datetime import datetime, timezone
from typing import Any

# ── Cache ──────────────────────────────────────────────────────────────────────

_cache: dict[str, Any] = {}
_CACHE_TTL = 300  # seconds (5 minutes)


# ── Public API ─────────────────────────────────────────────────────────────────

async def get_sensor_data() -> dict:
    """Return Ting sensor data (live if credentials are set, else demo)."""
    now = time.monotonic()
    if _cache.get("ts", 0) + _CACHE_TTL > now:
        return _cache["data"]

    email = os.getenv("TING_EMAIL", "").strip()
    password = os.getenv("TING_PASSWORD", "").strip()

    if email and password:
        try:
            data = await _fetch_live(email, password)
        except Exception as exc:
            # Fallback to demo on any error; surface the error in the payload.
            data = _make_demo()
            data["fetch_error"] = str(exc)
    else:
        data = _make_demo()

    _cache["data"] = data
    _cache["ts"] = now
    return data


def invalidate_cache() -> None:
    """Force a fresh fetch on the next call."""
    _cache.clear()


# ── Demo data ──────────────────────────────────────────────────────────────────

def _make_demo() -> dict:
    """Return a realistic demo snapshot so the UI is always populated."""
    return {
        "demo": True,
        "status": "online",
        "safety_score": 87,
        "device_name": "Home Ting",
        "location": "Living Room Outlet",
        "last_seen": datetime.now(timezone.utc).isoformat(),
        "model": "Ting Gen 2",
        "firmware": "2.4.1",
        "alerts": [
            {
                "id": "a1",
                "type": "arc_fault",
                "severity": "warning",
                "message": "Intermittent arc fault detected on circuit",
                "timestamp": "2026-03-06T14:23:00Z",
                "resolved": True,
            }
        ],
        "electrical_stats": {
            "voltage": 120.4,
            "frequency": 60.01,
            "noise_level": "low",
            "noise_db": 12.3,
        },
        "recent_events": [
            {
                "type": "check_in",
                "timestamp": "2026-03-07T08:00:00Z",
                "note": "Device checked in",
            },
            {
                "type": "arc_fault",
                "timestamp": "2026-03-06T14:23:00Z",
                "note": "Arc fault warning — resolved automatically",
            },
            {
                "type": "check_in",
                "timestamp": "2026-03-06T08:00:00Z",
                "note": "Device checked in",
            },
        ],
    }


# ── Live fetch (placeholder) ───────────────────────────────────────────────────

async def _fetch_live(email: str, password: str) -> dict:
    """Fetch live data from the Ting cloud service.

    NOTE: Ting / Whisker Labs does not publish an official public API.
    Replace the body of this function with real HTTP calls once endpoint
    details are available (e.g. from network inspection of the Ting app).

    A typical implementation would:
      1. POST credentials to an auth endpoint → receive a JWT token.
      2. GET /devices  →  list of sensors.
      3. GET /devices/{id}/status  →  latest reading.
    """
    raise NotImplementedError(
        "Live Ting API integration requires official API access. "
        "See ting.py _fetch_live() to implement once endpoints are known."
    )
