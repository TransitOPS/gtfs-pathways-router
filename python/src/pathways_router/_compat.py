"""Foundational compatibility constants for the pathways router.

Records the package version, pinned OTP identity, and supported shared
versions. Constants are literals; the runtime package never resolves a
parent checkout path.
"""

from __future__ import annotations

#: Independent package version. Mirrored in ``pyproject.toml`` project metadata.
PACKAGE_VERSION: str = "0.1.0"

#: Pinned OpenTripPlanner commit targeted by this port (INV-001).
OTP_COMMIT: str = "e72f02dcf071292eb5c82e03eb3613a30cf3a9ed"

#: OTP graph serialization version produced by the pinned jar.
OTP_SERIALIZATION_VERSION_ID: int = 244

#: JDK required to run the pinned OTP jar.
OTP_REQUIRED_JDK: int = 21

#: Behavioral contract registry form this port consumes.
SUPPORTED_CONTRACT_VERSION: str = "C1-C152;D1-D9"

#: Shared corpus version-1 query schema.
SUPPORTED_CORPUS_QUERY_VERSION: int = 1

#: Common cross-language ordering grammar version (``corpus/vectors/ordering-v1.json``).
SUPPORTED_ORDERING_VERSION: str = "ordering-v1"


__all__ = [
    "OTP_COMMIT",
    "OTP_REQUIRED_JDK",
    "OTP_SERIALIZATION_VERSION_ID",
    "PACKAGE_VERSION",
    "SUPPORTED_CONTRACT_VERSION",
    "SUPPORTED_CORPUS_QUERY_VERSION",
    "SUPPORTED_ORDERING_VERSION",
]
