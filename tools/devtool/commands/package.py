"""Parallel cross-platform Go builder and 3-platform plugin zip packager (`python dev.py package`)."""

from __future__ import annotations

import base64
import json
import os
import re
import shutil
import sys
import tempfile
import zipfile
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from devtool.context import (
    MODULE,
    PRODUCT,
    SEMVER_RE,
    DevContext,
    DevError,
    move_to_trash,
    retry,
    run_cmd,
    sha256_file,
    timed_step,
)

TARGETS: Tuple[Tuple[str, str], ...] = (
    ("darwin", "amd64"),
    ("darwin", "arm64"),
    ("linux", "amd64"),
    ("linux", "arm64"),
    ("windows", "amd64"),
    ("windows", "arm64"),
)

PLATFORM_SPECS: Tuple[Tuple[str, str], ...] = (
    ("darwin-universal", "darwin"),
    ("windows-universal", "windows"),
    ("linux-universal", "linux"),
)


@dataclass(frozen=True)
class PackageResult:
    version: str
    out_dir: Path
    zip_paths: Tuple[Path, ...]
    sums_path: Path
    checksums: Dict[str, str]


def expected_zip_names(version: str) -> List[str]:
    return sorted(f"{PRODUCT}-{version}-{suffix}.zip" for suffix, _ in PLATFORM_SPECS)


def pack_zip(src_dir: Path, zip_path: Path) -> List[str]:
    entries: List[str] = []
    files = sorted(p for p in src_dir.rglob("*") if p.is_file() and p.name != ".DS_Store")
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for file_path in files:
            arcname = file_path.relative_to(src_dir).as_posix()
            info = zipfile.ZipInfo(arcname, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.create_system = 3  # Unix permissions preserved across OSes
            mode = 0o755 if arcname.startswith("agyprism/bin/") else 0o644
            info.external_attr = (mode & 0xFFFF) << 16
            zf.writestr(info, file_path.read_bytes())
            entries.append(arcname)
    return entries


def validate_platform_zip(zip_path: Path, version: str, target_os: str) -> None:
    ext = ".exe" if target_os == "windows" else ""
    expected_bins = {
        f"agyprism/bin/agyprism-{target_os}-amd64{ext}",
        f"agyprism/bin/agyprism-{target_os}-arm64{ext}",
    }
    with zipfile.ZipFile(zip_path, "r") as zf:
        entries = set(zf.namelist())
        if "agyprism/plugin.json" not in entries:
            raise DevError(f"{zip_path.name} is missing agyprism/plugin.json")
        plugin_meta = json.loads(zf.read("agyprism/plugin.json").decode("utf-8"))
        if plugin_meta.get("version") != version:
            raise DevError(
                f"{zip_path.name} plugin.json version={plugin_meta.get('version')!r}, expected {version!r}"
            )
        if "agyprism/SKILL.md" not in entries:
            raise DevError(f"{zip_path.name} is missing agyprism/SKILL.md")
        if not any(re.match(r"^agyprism/references/.*\.md$", e) for e in entries):
            raise DevError(f"{zip_path.name} is missing agyprism/references/*.md")
        if not any(re.match(r"^agyprism/skills/agyprism/references/.*\.md$", e) for e in entries):
            raise DevError(f"{zip_path.name} is missing agyprism/skills/agyprism/references/*.md")
        actual_bins = {e for e in entries if e.startswith("agyprism/bin/agyprism-")}
        if actual_bins != expected_bins:
            raise DevError(
                f"{zip_path.name} binaries mismatch: got {sorted(actual_bins)}, expected {sorted(expected_bins)}"
            )
        if any(".DS_Store" in e for e in entries):
            raise DevError(f"{zip_path.name} contains .DS_Store")


def _sign_windows_binaries(
    bins_dir: Path, pfx_b64: str, pfx_pass: str, ts_url: str, cleanup_paths: List[Path]
) -> None:
    for tool in ("osslsigncode", "openssl"):
        if not shutil.which(tool):
            raise DevError(f"`{tool}` is required to sign Windows binaries.")

    sign_tmp = Path(tempfile.mkdtemp(prefix="agyprism-sign-"))
    cleanup_paths.append(sign_tmp)
    try:
        try:
            pfx_bytes = base64.b64decode(pfx_b64, validate=True)
        except Exception as exc:
            raise DevError("WINDOWS_SIGN_PFX_BASE64 is not valid base64.") from exc
        pfx_path = sign_tmp / "sign.pfx"
        pass_path = sign_tmp / "pass"
        cert_path = sign_tmp / "cert.pem"
        pfx_path.write_bytes(pfx_bytes)
        pass_path.write_text(pfx_pass, encoding="utf-8")
        if sys.platform != "win32":
            os.chmod(sign_tmp, 0o700)
            os.chmod(pfx_path, 0o600)
            os.chmod(pass_path, 0o600)

        p12 = run_cmd(
            ["openssl", "pkcs12", "-in", str(pfx_path), "-passin", f"file:{pass_path}", "-nokeys", "-clcerts"],
            capture=True,
            check=False,
        )
        if p12.returncode != 0:
            raise DevError("Cannot open PFX certificate (wrong WINDOWS_SIGN_PFX_PASSWORD?).")
        x509 = run_cmd(["openssl", "x509"], input_text=p12.stdout, capture=True, check=False)
        if x509.returncode != 0:
            raise DevError("Cannot extract signing certificate from PFX.")
        cert_path.write_text(x509.stdout, encoding="utf-8")
        subj = run_cmd(["openssl", "x509", "-in", str(cert_path), "-noout", "-subject"], capture=True).stdout.strip()
        print(f"   signing Windows binaries as {subj.removeprefix('subject=')}")

        for exe in sorted(bins_dir.glob("agyprism-windows-*.exe")):
            signed = Path(str(exe) + ".signed")

            def sign_one() -> None:
                move_to_trash(signed)
                run_cmd(
                    [
                        "osslsigncode",
                        "sign",
                        "-pkcs12",
                        str(pfx_path),
                        "-readpass",
                        str(pass_path),
                        "-h",
                        "sha256",
                        "-n",
                        PRODUCT,
                        "-i",
                        f"https://{MODULE}",
                        "-ts",
                        ts_url,
                        "-in",
                        str(exe),
                        "-out",
                        str(signed),
                    ],
                    capture=True,
                )

            if not retry(3, 2.0, sign_one):
                raise DevError(f"Signing {exe.name} failed.")
            os.replace(signed, exe)
            v1 = run_cmd(["osslsigncode", "verify", "-in", str(exe)], capture=True, check=False)
            if v1.returncode != 0:
                v2 = run_cmd(
                    ["osslsigncode", "verify", "-in", str(exe), "-CAfile", str(cert_path)],
                    capture=True,
                    check=False,
                )
                if v2.returncode != 0:
                    raise DevError(f"Signature verification failed for {exe.name}.")
            print(f"   signed {exe.name}")
    finally:
        for secret in (sign_tmp / "sign.pfx", sign_tmp / "pass"):
            if secret.is_file():
                secret.write_bytes(b"")
        move_to_trash(sign_tmp)
        if sign_tmp in cleanup_paths:
            cleanup_paths.remove(sign_tmp)


def build_packages(
    ctx: DevContext,
    *,
    version: Optional[str] = None,
    out_dir: Optional[Path] = None,
    no_sign: bool = False,
    jobs: int = 0,
) -> PackageResult:
    if not shutil.which("go"):
        raise DevError("`go` is required to build release binaries.")

    ver = (version or ctx.version).lstrip("v")
    if not SEMVER_RE.match(ver):
        raise DevError(f"Version must be valid SemVer (got {ver!r}).")

    tag = f"v{ver}"
    dest_dir = out_dir.resolve() if out_dir else ctx.staging_dir(tag)
    move_to_trash(dest_dir)
    dest_dir.mkdir(parents=True, exist_ok=True)

    work_dir = Path(tempfile.mkdtemp(prefix=f"agyprism-pkg-{ver}-"))
    bins_dir = work_dir / "bin"
    stage_dir = work_dir / "stage"
    bins_dir.mkdir(parents=True, exist_ok=True)
    stage_dir.mkdir(parents=True, exist_ok=True)
    cleanup_paths: List[Path] = [work_dir]

    go_env = ctx.go_env()
    go_ver = run_cmd(["go", "version"], cwd=ctx.root, env=go_env, capture=True).stdout.split()[2]
    host_os = run_cmd(["go", "env", "GOOS"], cwd=ctx.root, env=go_env, capture=True).stdout.strip()
    host_arch = run_cmd(["go", "env", "GOARCH"], cwd=ctx.root, env=go_env, capture=True).stdout.strip()

    try:
        # 1. Parallel cross-compilation of all 6 Go targets
        def compile_one(target: Tuple[str, str]) -> Path:
            t_os, t_arch = target
            ext = ".exe" if t_os == "windows" else ""
            out_bin = bins_dir / f"agyprism-{t_os}-{t_arch}{ext}"
            env = dict(go_env)
            env["GOOS"] = t_os
            env["GOARCH"] = t_arch
            env["CGO_ENABLED"] = "0"
            run_cmd(
                [
                    "go",
                    "build",
                    "-trimpath",
                    "-ldflags",
                    f"-s -w -X {MODULE}.Version={ver}",
                    "-o",
                    str(out_bin),
                    "./cmd/agyprism",
                ],
                cwd=ctx.root,
                env=env,
                capture=True,
            )
            return out_bin

        max_workers = min(len(TARGETS), max(1, ctx.default_jobs(jobs)))
        with timed_step(f"Build 6 Go binaries ({tag}, {go_ver}, workers={max_workers})"):
            with ThreadPoolExecutor(max_workers=max_workers) as pool:
                built_bins = list(pool.map(compile_one, TARGETS))
            for b in built_bins:
                print(f"   {b.name} ({b.stat().st_size / (1024 * 1024):.1f} MiB)")

        # 2. Optional Windows Authenticode signing
        if not no_sign and ctx.config.windows_signing_enabled:
            with timed_step("Sign Windows binaries"):
                _sign_windows_binaries(
                    bins_dir,
                    ctx.config.windows_sign_pfx_b64,
                    ctx.config.windows_sign_pfx_password,
                    ctx.config.windows_sign_timestamp_url,
                    cleanup_paths,
                )
        else:
            print("   [sign] skipped (no signing certificate configured or --no-sign)")

        host_bin = bins_dir / f"agyprism-{host_os}-{host_arch}{'.exe' if host_os == 'windows' else ''}"
        if host_bin.is_file():
            reported = run_cmd([str(host_bin), "version"], capture=True).stdout.strip()
            if ver not in reported:
                raise DevError(f"{host_bin.name} reports {reported!r}, expected {ver!r}.")
            print(f"   verified {host_bin.name} version -> {reported}")

        def stage_plugin_for_os(target_os: str, target_dir: Path) -> None:
            if host_bin.is_file():
                run_cmd([str(host_bin), "stage-plugin", "--os", target_os, "--out", str(target_dir)], cwd=ctx.root, capture=True)
            else:
                run_cmd(
                    [
                        "go",
                        "run",
                        "-ldflags",
                        f"-X {MODULE}.Version={ver}",
                        "./cmd/agyprism",
                        "stage-plugin",
                        "--os",
                        target_os,
                        "--out",
                        str(target_dir),
                    ],
                    cwd=ctx.root,
                    env=go_env,
                    capture=True,
                )

        # Optional local `agy plugin validate --strict` check when CLI is installed
        agy_bin = shutil.which("agy") or (
            str(Path.home() / ".local" / "bin" / "agy") if (Path.home() / ".local" / "bin" / "agy").is_file() else ""
        )
        if agy_bin:
            base_stage = stage_dir / "_validate"
            stage_plugin_for_os(host_os, base_stage)
            shutil.copy2(ctx.root / "SKILL.md", base_stage / "SKILL.md")
            v = run_cmd([agy_bin, "plugin", "validate", str(base_stage), "--strict"], capture=True, check=False)
            if v.returncode != 0:
                raise DevError(f"`agy plugin validate --strict` rejected staged plugin:\n{v.stderr or v.stdout}")
            print("   agy plugin validate: ok")

        # 3. Parallel staging & zipping for the 3 target platforms (no all-platforms zip)
        def pack_one(spec: Tuple[str, str]) -> Path:
            suffix, target_os = spec
            zip_name = f"{PRODUCT}-{ver}-{suffix}.zip"
            pack_root = stage_dir / suffix
            (pack_root / "agyprism" / "bin").mkdir(parents=True, exist_ok=True)
            (pack_root / "agyprism" / "references").mkdir(parents=True, exist_ok=True)
            stage_plugin_for_os(target_os, pack_root / "agyprism")
            shutil.copy2(ctx.root / "SKILL.md", pack_root / "agyprism" / "SKILL.md")
            for ref in sorted((ctx.root / "references").glob("*.md")):
                shutil.copy2(ref, pack_root / "agyprism" / "references" / ref.name)
            for b in sorted(bins_dir.glob(f"agyprism-{target_os}-*")):
                shutil.copy2(b, pack_root / "agyprism" / "bin" / b.name)
            zip_path = dest_dir / zip_name
            pack_zip(pack_root, zip_path)
            validate_platform_zip(zip_path, ver, target_os)
            return zip_path

        with timed_step("Package & verify 3 platform zips (darwin, windows, linux)"):
            with ThreadPoolExecutor(max_workers=len(PLATFORM_SPECS)) as pool:
                zip_paths = sorted(pool.map(pack_one, PLATFORM_SPECS), key=lambda p: p.name)
            for zp in zip_paths:
                print(f"   {zp.name} ({zp.stat().st_size / (1024 * 1024):.1f} MiB)")

        checksums: Dict[str, str] = {zp.name: sha256_file(zp) for zp in zip_paths}
        sums_lines = [f"{checksums[name]}  {name}" for name in sorted(checksums)]
        sums_path = dest_dir / "SHA256SUMS"
        sums_path.write_text("\n".join(sums_lines) + "\n", encoding="utf-8", newline="\n")
        print(sums_path.read_text(encoding="utf-8"), end="")

        return PackageResult(
            version=ver,
            out_dir=dest_dir,
            zip_paths=tuple(zip_paths),
            sums_path=sums_path,
            checksums=checksums,
        )
    finally:
        for p in list(cleanup_paths):
            move_to_trash(p)


def run_package_command(
    ctx: DevContext,
    *,
    version: str = "",
    out_dir: Optional[Path] = None,
    no_sign: bool = False,
    jobs: int = 0,
) -> int:
    res = build_packages(ctx, version=version or None, out_dir=out_dir, no_sign=no_sign, jobs=jobs)
    print(f"PACKAGE_OK: {res.out_dir} ({len(res.zip_paths)} platform zips + SHA256SUMS)")
    return 0
