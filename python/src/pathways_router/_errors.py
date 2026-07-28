"""Public exception hierarchy for the pathways router.

Stable constructors, ``.args``, ``.code``, ``str()``, immutable diagnostics,
role validation, ``Path`` conversion, and ``__cause__`` chaining follow the
§4 "Public error contract" table.
"""

from __future__ import annotations

from collections.abc import Iterable
from pathlib import Path
from typing import ClassVar

from ._diagnostics import Diagnostic

__all__ = [
    "FeedFileError",
    "NoPathError",
    "PathwaysRouterError",
    "RoutingError",
    "SameOriginAndDestinationError",
    "UnknownElementError",
]


class PathwaysRouterError(Exception):
    """Base class for every package-specific failure."""

    code: ClassVar[str | None] = None


class RoutingError(PathwaysRouterError):
    """Common base for the three concrete route failures.

    Always exposes an immutable ``diagnostics`` tuple. ``plan()`` raises a
    concrete subclass with an empty tuple; ``route()`` raises the same concrete
    type with loader and builder diagnostics.
    """

    code: ClassVar[str | None] = None

    def __init__(
        self,
        *args: object,
        diagnostics: Iterable[Diagnostic] = (),
    ) -> None:
        super().__init__(*args)
        # Copy the caller-owned iterable into an immutable tuple.
        self._diagnostics: tuple[Diagnostic, ...] = tuple(diagnostics)

    @property
    def diagnostics(self) -> tuple[Diagnostic, ...]:
        return self._diagnostics


class NoPathError(RoutingError):
    code: ClassVar[str | None] = "no_path"

    def __init__(
        self,
        origin_id: str,
        destination_id: str,
        *,
        diagnostics: Iterable[Diagnostic] = (),
    ) -> None:
        super().__init__(origin_id, destination_id, diagnostics=diagnostics)
        self.origin_id = origin_id
        self.destination_id = destination_id

    def __str__(self) -> str:
        return f"no path from {self.origin_id!r} to {self.destination_id!r}"


class SameOriginAndDestinationError(RoutingError):
    code: ClassVar[str | None] = "same_origin_and_destination"

    def __init__(
        self,
        element_id: str,
        *,
        diagnostics: Iterable[Diagnostic] = (),
    ) -> None:
        super().__init__(element_id, diagnostics=diagnostics)
        self.element_id = element_id

    def __str__(self) -> str:
        return f"origin and destination are both {self.element_id!r}"


class UnknownElementError(RoutingError):
    code: ClassVar[str | None] = "unknown_element"

    def __init__(
        self,
        element_id: str,
        role: str,
        *,
        diagnostics: Iterable[Diagnostic] = (),
    ) -> None:
        if role not in ("origin", "destination"):
            raise ValueError(
                "role must be 'origin' or 'destination'; got " + repr(role)
            )
        super().__init__(element_id, role, diagnostics=diagnostics)
        self.element_id = element_id
        self.role = role

    def __str__(self) -> str:
        return f"unknown {self.role} element {self.element_id!r}"


class FeedFileError(PathwaysRouterError):
    code: ClassVar[str | None] = "file_error"

    def __init__(self, path: str | Path) -> None:
        self.path: Path = Path(path)
        super().__init__(str(self.path))

    def __str__(self) -> str:
        return f"unable to read GTFS file: {self.path}"
