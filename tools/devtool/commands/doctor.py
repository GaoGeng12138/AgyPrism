"""Toolchain & environment inspector (`python dev.py doctor`)."""

from __future__ import annotations

import platform
import shutil
import sys
from pathlib import Path
from typing import Optional

from devtool.context import DevContext, run_cmd


def _tool_version(name: str, args: list[str]) -> Optional[str]:
    exe = shutil.which(name)
    if not exe:
        return None
    proc = run_cmd([exe, *args], capture=True, check=False)
    out = (proc.stdout or proc.stderr or "").strip().splitlines()
    return out[0] if out else exe


def run_doctor_command(ctx: DevContext) -> int:
    print(f"Host       : {platform.system()} {platform.machine()} (Python {sys.version.split()[0]})")
    print(f"Checkout   : {ctx.root} ({ctx.checkout.name})")
    print(f"Version    : {ctx.version} (assets.go)")
    env_files = ", ".join(str(p.name) for p in ctx.config.env_files_loaded) or "(none — zero-config)"
    print(f"Env files  : {env_files}")

    required_ok = True
    for label, exe, args in (
        ("go", "go", ["version"]),
        ("git", "git", ["--version"]),
    ):
        ver = _tool_version(exe, args)
        if ver:
            print(f"[ok]       {label}: {ver}")
        else:
            print(f"[missing]  {label}: REQUIRED")
            required_ok = False

    for label, exe, args in (
        ("node", "node", ["--version"]),
        ("gh", "gh", ["--version"]),
        ("chrome", ctx.config.test_chrome or "google-chrome", ["--version"]),
        ("osslsigncode", "osslsigncode", ["--version"]),
        ("openssl", "openssl", ["version"]),
        ("agy", "agy", ["--version"]),
    ):
        ver = _tool_version(exe, args)
        status = f"[ok]       {label}: {ver}" if ver else f"[optional] {label}: not found"
        print(status)

    signing = "enabled (env/.env)" if ctx.config.windows_signing_enabled else "disabled (unsigned .exe)"
    print(f"Win sign   : {signing}")

    if not required_ok:
        print("DOCTOR_FAIL")
        return 1
    print("DOCTOR_OK")
    return 0
