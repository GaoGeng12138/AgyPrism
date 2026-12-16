"""Zero-config configuration loader (.env optional; process environment wins)."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Mapping, Optional, Tuple

_ENV_LINE_RE = re.compile(r"^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$")


class ConfigError(RuntimeError):
    """Raised when .env syntax or configuration values are invalid."""


def parse_dotenv(path: Path) -> Dict[str, str]:
    values: Dict[str, str] = {}
    if not path.is_file():
        return values
    text = path.read_text(encoding="utf-8")
    for lineno, raw_line in enumerate(text.splitlines(), start=1):
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        match = _ENV_LINE_RE.match(line)
        if not match:
            raise ConfigError(f"{path}:{lineno}: expected KEY=VALUE")
        key, val = match.group(1), match.group(2).strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
            val = val[1:-1]
        values[key] = val
    return values


def _parse_int(raw: str, name: str, default: int, minimum: int = 0) -> int:
    text = raw.strip()
    if not text or text.lower() == "auto":
        return default
    try:
        value = int(text)
    except ValueError as exc:
        raise ConfigError(f"{name}={raw!r} must be an integer.") from exc
    if value < minimum:
        raise ConfigError(f"{name}={value} must be >= {minimum}.")
    return value


@dataclass(frozen=True)
class DevConfig:
    """Resolved settings (process env > checkout .env > main .env > zero-config defaults)."""

    env_files_loaded: Tuple[Path, ...] = field(default_factory=tuple)
    cache_root: str = ""
    artifact_root: str = ""
    go_mod_cache: str = ""
    go_build_cache: str = ""
    test_chrome: str = ""
    windows_sign_pfx_b64: str = ""
    windows_sign_pfx_password: str = ""
    windows_sign_timestamp_url: str = "http://timestamp.digicert.com"
    jobs: int = 0
    in_ci: bool = False

    @property
    def windows_signing_enabled(self) -> bool:
        return bool(self.windows_sign_pfx_b64 and self.windows_sign_pfx_password)


def load_config(
    checkout_root: Path,
    main_root: Path,
    *,
    environ: Optional[Mapping[str, str]] = None,
) -> DevConfig:
    """Load merged configuration without mutating host environment."""
    env_source: Mapping[str, str] = os.environ if environ is None else environ
    merged: Dict[str, str] = dict(env_source)

    candidates: List[Path] = [checkout_root / ".env"]
    if main_root != checkout_root:
        candidates.append(main_root / ".env")

    loaded_files: List[Path] = []
    for candidate in candidates:
        if not candidate.is_file():
            continue
        loaded_files.append(candidate)
        for key, value in parse_dotenv(candidate).items():
            if not merged.get(key):
                merged[key] = value

    def get(key: str, default: str = "") -> str:
        return merged.get(key, default).strip()

    in_ci = get("GITHUB_ACTIONS").lower() == "true" or get("CI").lower() == "true"
    return DevConfig(
        env_files_loaded=tuple(loaded_files),
        cache_root=get("DEVELOP_CACHE_ROOT"),
        artifact_root=get("DEVELOP_ARTIFACT_ROOT"),
        go_mod_cache=get("GOMODCACHE"),
        go_build_cache=get("GOCACHE"),
        test_chrome=get("AGYPRISM_TEST_CHROME"),
        windows_sign_pfx_b64=get("WINDOWS_SIGN_PFX_BASE64"),
        windows_sign_pfx_password=get("WINDOWS_SIGN_PFX_PASSWORD"),
        windows_sign_timestamp_url=get("WINDOWS_SIGN_TIMESTAMP_URL") or "http://timestamp.digicert.com",
        jobs=_parse_int(get("AGYPRISM_JOBS"), "AGYPRISM_JOBS", default=0, minimum=0),
        in_ci=in_ci,
    )
