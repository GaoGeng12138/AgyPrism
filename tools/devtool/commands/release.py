"""GitHub Release gate & atomic draft-then-publish publisher (`python dev.py release`)."""

from __future__ import annotations

import json
import os
import re
import shutil
from pathlib import Path
from typing import Dict, List, Optional, Sequence

from devtool.checks import RepoIndex
from devtool.checks.version import run_version_check
from devtool.commands.package import PLATFORM_SPECS, build_packages, expected_zip_names
from devtool.context import (
    PRODUCT,
    DevContext,
    DevError,
    git,
    move_to_trash,
    retry,
    run_cmd,
    sha256_file,
    timed_step,
)

_GITHUB_REPO_RE = re.compile(r"github\.com[:/]([^/]+/[^/]+?)(?:\.git)?/?$")


def resolve_github_repo(ctx: DevContext) -> str:
    env_repo = os.environ.get("GITHUB_REPOSITORY", "").strip()
    if env_repo:
        return env_repo
    origin = git(ctx.root, "remote", "get-url", "origin").stdout.strip()
    m = _GITHUB_REPO_RE.search(origin)
    if not m:
        raise DevError(f"origin is not a GitHub repository: {origin}")
    return m.group(1)


def verify_release_assets(assets_dir: Path, version: str) -> List[Path]:
    """Verify the exact 3 platform zips and SHA256SUMS exist and match on disk."""
    if not assets_dir.is_dir():
        raise DevError(f"Assets directory does not exist: {assets_dir}")

    want_zips = expected_zip_names(version)
    sums_path = assets_dir / "SHA256SUMS"
    if not sums_path.is_file():
        raise DevError(f"Missing SHA256SUMS in {assets_dir}")

    recorded: Dict[str, str] = {}
    for line in sums_path.read_text(encoding="utf-8").splitlines():
        parts = line.strip().split()
        if len(parts) < 2:
            continue
        recorded[parts[-1].lstrip("*")] = parts[0].lower()

    if sorted(recorded.keys()) != want_zips:
        raise DevError(
            f"SHA256SUMS entries mismatch: got {sorted(recorded.keys())}, expected {want_zips}"
        )

    asset_paths: List[Path] = []
    for name in want_zips:
        zp = assets_dir / name
        if not zp.is_file():
            raise DevError(f"Missing expected release zip: {zp}")
        actual = sha256_file(zp)
        if actual != recorded[name]:
            raise DevError(f"SHA-256 mismatch for {name}: actual {actual}, recorded {recorded[name]}")
        asset_paths.append(zp)

    asset_paths.append(sums_path)
    return asset_paths


def _publish_assets(
    *,
    repo: str,
    tag: str,
    version: str,
    head: str,
    notes_file: Optional[Path],
    assets: Sequence[Path],
    dry_run: bool,
    blocked: List[str],
) -> int:
    is_prerelease = "-" in version
    create_cmd = [
        "gh",
        "release",
        "create",
        tag,
        *(str(a) for a in assets),
        "--repo",
        repo,
        "--draft",
        "--target",
        head,
        "--title",
        tag,
    ]
    if notes_file is not None and notes_file.is_file():
        create_cmd.extend(["--notes-file", str(notes_file)])
    else:
        create_cmd.append("--generate-notes")
    if is_prerelease:
        create_cmd.append("--prerelease")

    edit_cmd = [
        "gh",
        "release",
        "edit",
        tag,
        "--repo",
        repo,
        "--draft=false",
        "--latest=false" if is_prerelease else "--latest",
    ]

    if dry_run:
        names = ", ".join(a.name for a in assets)
        print("Dry run: would execute:")
        print(f"  gh release create {tag} [{names}] --repo {repo} --draft --target {head}")
        print(f"  {' '.join(edit_cmd)}")
        if blocked:
            print(f"DRY_RUN_BLOCKED: a real release would stop at {len(blocked)} gate(s) above.")
            return 1
        print(f"DRY_RUN_OK: {tag} is ready to release.")
        return 0

    existing = run_cmd(["gh", "release", "view", tag, "--repo", repo], capture=True, check=False)
    if existing.returncode == 0:
        raise DevError(f"GitHub Release {tag} already exists; refusing to overwrite.")

    with timed_step(f"Publish GitHub Release {tag}"):
        if not retry(3, 3.0, lambda: run_cmd(create_cmd)):
            raise DevError(f"Failed to create draft GitHub Release {tag}.")
        if not retry(3, 3.0, lambda: run_cmd(edit_cmd)):
            raise DevError(f"Failed to publish draft GitHub Release {tag}.")

    print(f"RELEASE_OK: https://github.com/{repo}/releases/tag/{tag}")
    return 0


def _archive_packages(ctx: DevContext, assets_dir: Path, version: str) -> Path:
    archive_dir = ctx.archive_dir(version)
    if archive_dir.exists():
        raise DevError(f"Archive directory already exists: {archive_dir}")

    sums_lines = (assets_dir / "SHA256SUMS").read_text(encoding="utf-8").splitlines()
    stage = archive_dir.parent / f".staging-{version}-{os.getpid()}"
    move_to_trash(stage)
    try:
        for suffix, _ in PLATFORM_SPECS:
            zip_name = f"{PRODUCT}-{version}-{suffix}.zip"
            slot = stage / suffix
            slot.mkdir(parents=True, exist_ok=True)
            shutil.copy2(assets_dir / zip_name, slot / zip_name)
            matched = [line for line in sums_lines if line.endswith(f"  {zip_name}")]
            (slot / "SHA256SUMS").write_text("\n".join(matched) + "\n", encoding="utf-8", newline="\n")
        archive_dir.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(stage), str(archive_dir))
    except Exception:
        move_to_trash(stage)
        raise
    return archive_dir


def run_release_command(
    ctx: DevContext,
    *,
    dry_run: bool = False,
    publish_only: bool = False,
    assets_dir: Optional[Path] = None,
    archive: bool = False,
    jobs: int = 0,
) -> int:
    version = ctx.version
    tag = f"v{version}"
    blocked: List[str] = []

    def stop_gate(msg: str) -> None:
        if not dry_run:
            raise DevError(msg)
        print(f"BLOCKED: {msg}")
        blocked.append(msg)

    has_gh = shutil.which("gh") is not None
    if not has_gh:
        stop_gate("GitHub CLI (`gh`) is required to publish releases.")

    repo = resolve_github_repo(ctx)
    head = git(ctx.root, "rev-parse", "HEAD").stdout.strip()

    if not publish_only:
        branch = git(ctx.root, "rev-parse", "--abbrev-ref", "HEAD").stdout.strip()
        if branch != "master":
            stop_gate(f"Release from `master` branch (current: {branch}).")
        dirty = git(ctx.root, "status", "--porcelain", "--untracked-files=all").stdout.strip()
        if dirty:
            stop_gate(f"Working tree is not clean:\n{dirty}")
        fetch = git(ctx.root, "fetch", "--quiet", "origin", "master", check=False)
        if fetch.returncode != 0:
            stop_gate("Could not fetch origin/master.")
        else:
            origin_master = git(ctx.root, "rev-parse", "origin/master", check=False).stdout.strip()
            if origin_master and head != origin_master:
                stop_gate(f"HEAD ({head[:12]}) is not aligned with origin/master ({origin_master[:12]}).")

    notes_path = ctx.dev_dir("tmp") / f"release-notes-{version}.md"
    move_to_trash(notes_path)
    ver_result = run_version_check(RepoIndex(ctx.root), notes_out=notes_path)
    for v in ver_result.violations:
        print(f"  {v}")
    if not ver_result.ok:
        stop_gate(f"Version {version} is not ready to release; bump assets.go on dev and merge to master first.")

    effective_notes = notes_path if notes_path.is_file() else None

    if publish_only:
        if assets_dir is None:
            raise DevError("--publish-only requires --assets-dir <dir>.")
        asset_paths = verify_release_assets(assets_dir.resolve(), version)
        return _publish_assets(
            repo=repo,
            tag=tag,
            version=version,
            head=head,
            notes_file=effective_notes,
            assets=asset_paths,
            dry_run=dry_run,
            blocked=blocked,
        )

    in_master_ci = (
        os.environ.get("GITHUB_ACTIONS") == "true"
        and os.environ.get("GITHUB_REF") == "refs/heads/master"
    )
    if not in_master_ci and has_gh:
        proc = run_cmd(
            [
                "gh",
                "run",
                "list",
                "--repo",
                repo,
                "--workflow",
                "ci.yml",
                "--commit",
                head,
                "--event",
                "push",
                "--json",
                "status,conclusion,url",
            ],
            capture=True,
            check=False,
        )
        if proc.returncode != 0:
            stop_gate("Could not query CI runs for HEAD (`gh auth status`?).")
        else:
            runs = json.loads(proc.stdout or "[]")
            if not runs:
                stop_gate(f"No passing CI push run found for {head[:12]}.")
            elif runs[0].get("status") != "completed" or runs[0].get("conclusion") != "success":
                stop_gate(
                    f"CI for {head[:12]} is {runs[0].get('status')}/{runs[0].get('conclusion')}: {runs[0].get('url')}"
                )

    pkg = build_packages(ctx, version=version, out_dir=assets_dir, no_sign=dry_run, jobs=jobs)
    asset_paths = verify_release_assets(pkg.out_dir, version)
    rc = _publish_assets(
        repo=repo,
        tag=tag,
        version=version,
        head=head,
        notes_file=effective_notes,
        assets=asset_paths,
        dry_run=dry_run,
        blocked=blocked,
    )
    if rc == 0 and not dry_run and archive:
        archived = _archive_packages(ctx, pkg.out_dir, version)
        move_to_trash(pkg.out_dir)
        print(f"   archived to {archived}")
    return rc
