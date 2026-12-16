"""Release version gate: assets.go SemVer, optional CHANGELOG.md, and origin tag ordering."""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Dict, List, Mapping, Optional, Tuple

from devtool.checks import CheckResult, RepoIndex
from devtool.context import ASSETS_VER_RE, SEMVER_RE, git, semver_key


def _extract_changelog_section(lines: List[str], pattern: re.Pattern[str]) -> Optional[List[str]]:
    headings = [i for i, line in enumerate(lines) if line.startswith("## ")]
    for pos, idx in enumerate(headings):
        if not pattern.match(lines[idx]):
            continue
        end = headings[pos + 1] if pos + 1 < len(headings) else len(lines)
        return lines[idx + 1 : end]
    return None


def parse_remote_vtags(ls_remote_output: str) -> Dict[str, str]:
    """Parse `git ls-remote --tags origin refs/tags/v*` into {tag_name: commit_sha}.

    Prefers peeled `^{}` commit SHAs for annotated tags so callers can compare
    directly with `HEAD` even inside shallow CI clones (`fetch-depth: 1`).
    """
    tags: Dict[str, str] = {}
    for line in ls_remote_output.splitlines():
        parts = line.split()
        if len(parts) < 2:
            continue
        sha, ref = parts[0], parts[1]
        if not ref.startswith("refs/tags/"):
            continue
        raw_tag = ref[len("refs/tags/") :]
        if raw_tag.endswith("^{}"):
            tags[raw_tag[:-3]] = sha
        else:
            tags.setdefault(raw_tag, sha)
    return tags


def validate_master_pr_source(environ: Mapping[str, str]) -> List[str]:
    """Enforce that PRs targeting `master` originate only from same-repo `dev`."""
    event = environ.get("GITHUB_EVENT_NAME", "").strip()
    base_ref = environ.get("GITHUB_BASE_REF", "").strip()
    if event != "pull_request" or base_ref != "master":
        return []
    violations: List[str] = []
    head_ref = environ.get("GITHUB_HEAD_REF", "").strip()
    if head_ref != "dev":
        violations.append(
            f"pull_request: PRs targeting `master` must originate from `dev` (got `{head_ref or '<unknown>'}`)"
        )
    repo = environ.get("GITHUB_REPOSITORY", "").strip()
    head_repo = environ.get("PR_HEAD_REPO", "").strip()
    if repo and head_repo and head_repo.lower() != repo.lower():
        violations.append(
            f"pull_request: PRs targeting `master` must originate from `{repo}`, not fork `{head_repo}`"
        )
    return violations


def run_version_check(
    index: RepoIndex,
    *,
    notes_out: Optional[Path] = None,
    check_origin_tags: bool = True,
    environ: Optional[Mapping[str, str]] = None,
) -> CheckResult:
    violations: List[str] = []
    env = os.environ if environ is None else environ
    violations.extend(validate_master_pr_source(env))

    assets_path = index.root / "assets.go"
    if not assets_path.is_file():
        return CheckResult("version", False, "VERSION_FAIL: assets.go not found")

    m = ASSETS_VER_RE.search(index.read_text(assets_path))
    if not m:
        return CheckResult("version", False, 'VERSION_FAIL: missing `var Version = "..."` in assets.go')

    version = m.group(1)
    if not SEMVER_RE.match(version):
        return CheckResult("version", False, f"VERSION_FAIL: '{version}' in assets.go is not valid SemVer (X.Y.Z)")

    # Optional CHANGELOG.md validation when present
    changelog_path = index.root / "CHANGELOG.md"
    notes: Optional[List[str]] = None
    if changelog_path.is_file():
        changelog_lines = index.read_text(changelog_path).splitlines()
        unreleased = _extract_changelog_section(changelog_lines, re.compile(r"^## \[Unreleased\]"))
        if unreleased is not None and any(line.strip() for line in unreleased):
            violations.append(
                f"CHANGELOG.md: entries remain under ## [Unreleased]; move them under ## [{version}]"
            )
        notes = _extract_changelog_section(changelog_lines, re.compile(rf"^## \[{re.escape(version)}\]"))
        if notes is None:
            violations.append(f"CHANGELOG.md: missing ## [{version}] section")
        elif not any(line.strip() for line in notes):
            violations.append(f"CHANGELOG.md: ## [{version}] section is empty")

    # Remote tag monotonicity & duplicate commit guard (shallow-clone safe)
    if check_origin_tags:
        proc = git(index.root, "ls-remote", "--tags", "origin", "refs/tags/v*", check=False)
        if proc.returncode != 0:
            violations.append("origin: cannot list tags (`git ls-remote` failed)")
        else:
            remote_tags = parse_remote_vtags(proc.stdout)
            tag = f"v{version}"
            if tag in remote_tags:
                violations.append(
                    f"origin: tag {tag} already exists; bump `var Version` in assets.go before merging to master"
                )
            valid_tags: List[Tuple[tuple, str, str]] = []
            for t_name, t_sha in remote_tags.items():
                if t_name.startswith("v") and SEMVER_RE.match(t_name[1:]):
                    valid_tags.append((semver_key(t_name[1:]), t_name, t_sha))
            if valid_tags:
                latest_key, latest_tag, latest_sha = max(valid_tags, key=lambda item: item[0])
                if semver_key(version) <= latest_key:
                    violations.append(
                        f"origin: version {version} must be strictly greater than latest tag {latest_tag}"
                    )
                head_proc = git(index.root, "rev-parse", "HEAD", check=False)
                head_sha = head_proc.stdout.strip() if head_proc.returncode == 0 else ""
                if head_sha and latest_sha and head_sha == latest_sha:
                    violations.append(
                        f"origin: HEAD ({head_sha[:12]}) is identical to latest tag {latest_tag}; no new commits to release"
                    )

    if violations:
        return CheckResult(
            "version",
            False,
            f"VERSION_FAIL: {version} is not ready to release ({len(violations)} violation(s))",
            violations,
        )

    if notes_out is not None and notes is not None:
        notes_out.parent.mkdir(parents=True, exist_ok=True)
        notes_out.write_text("\n".join(notes).strip() + "\n", encoding="utf-8", newline="\n")

    return CheckResult("version", True, f"VERSION_OK: {version}")
