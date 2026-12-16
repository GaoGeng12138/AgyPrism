"""Unified local & GitHub CI driver (`python dev.py ci`) with pure-Python run classification."""

from __future__ import annotations

import fnmatch
import json
import os
import shutil
import unittest
from dataclasses import dataclass
from pathlib import Path
from typing import List, Mapping, Optional, Sequence, Tuple

from devtool.commands.check import run_check_command
from devtool.commands.test import run_test_command
from devtool.context import DevContext, git, run_cmd

DOCS_ONLY_PATTERNS: Tuple[str, ...] = (
    "*.md",
    "LICENSE",
    "references/*",
    "assets/*.png",
    "assets/*.jpg",
    "assets/*.jpeg",
    "assets/*.webp",
    "assets/*.gif",
    ".github/ISSUE_TEMPLATE/*",
    ".github/pull_request_template.md",
    ".github/CODEOWNERS",
)

PACKAGING_PATTERNS: Tuple[str, ...] = (
    "assets.go",
    "SKILL.md",
    "references/*",
    "assets/plugin/*",
    "cmd/agyprism/*",
    "internal/installer/*",
    "tools/devtool/commands/package.py",
    "tools/devtool/commands/release.py",
    "tools/devtool/checks/version.py",
    ".github/workflows/*",
)

VULN_PATTERNS: Tuple[str, ...] = ("go.mod", "go.sum")


def _matches_any(path: str, patterns: Sequence[str]) -> bool:
    norm = path.strip().replace("\\", "/")
    if not norm:
        return False
    return any(fnmatch.fnmatchcase(norm, pat) for pat in patterns)


def is_docs_only(files: Sequence[str]) -> bool:
    cleaned = [f.strip().replace("\\", "/") for f in files if f.strip()]
    if not cleaned:
        return False
    return all(_matches_any(f, DOCS_ONLY_PATTERNS) for f in cleaned)


def touches_packaging_paths(files: Sequence[str]) -> bool:
    return any(_matches_any(f, PACKAGING_PATTERNS) for f in files)


def touches_vuln_paths(files: Sequence[str]) -> bool:
    return any(_matches_any(f, VULN_PATTERNS) for f in files)


@dataclass(frozen=True)
class CiPlan:
    skip_lint: bool
    skip_tests: bool
    run_vuln: bool
    run_package: bool
    reason: str


def classify_run(
    *,
    event: str,
    ref: str,
    base_ref: str,
    draft: bool,
    verify_package: bool,
    tree_already_passed: bool,
    changed_files: Sequence[str],
) -> CiPlan:
    """Decide which CI steps run so PRs stay fast and master merges stay safe."""
    if event == "pull_request" and draft:
        return CiPlan(
            skip_lint=True,
            skip_tests=True,
            run_vuln=False,
            run_package=False,
            reason="Draft pull request; checks run once ready for review.",
        )

    is_master_push = event == "push" and ref == "refs/heads/master"
    is_dev_push = event == "push" and ref == "refs/heads/dev"
    is_master_pr = event == "pull_request" and base_ref == "master"

    if tree_already_passed:
        return CiPlan(
            skip_lint=True,
            skip_tests=True,
            run_vuln=False,
            run_package=is_master_pr,
            reason="Identical git tree already passed CI on push; reusing test result.",
        )

    docs_only = event == "pull_request" and not is_master_pr and is_docs_only(changed_files)
    if docs_only:
        return CiPlan(
            skip_lint=False,
            skip_tests=True,
            run_vuln=False,
            run_package=False,
            reason="Documentation-only pull request; running static checks without Go/Node build.",
        )

    run_package = (
        is_master_pr
        or (event == "workflow_dispatch" and verify_package)
        or (is_dev_push and touches_packaging_paths(changed_files))
    )
    run_vuln = (
        is_master_push
        or is_dev_push
        or is_master_pr
        or event == "workflow_dispatch"
        or touches_vuln_paths(changed_files)
    )
    reason = "Full verification."
    if run_package:
        reason = "Full verification + 3-platform package rehearsal."
    elif not run_vuln:
        reason = "Fast PR verification (skipping govulncheck; go.mod/go.sum unchanged)."

    return CiPlan(
        skip_lint=False,
        skip_tests=False,
        run_vuln=run_vuln,
        run_package=run_package,
        reason=reason,
    )


def _gh_api_json(endpoint: str) -> Optional[object]:
    if not shutil.which("gh"):
        return None
    proc = run_cmd(["gh", "api", endpoint], capture=True, check=False)
    if proc.returncode != 0 or not proc.stdout.strip():
        return None
    try:
        return json.loads(proc.stdout)
    except json.JSONDecodeError:
        return None


def _detect_tree_reuse(repo: str, event: str, sha: str, pr_head: str) -> bool:
    if not repo or not sha:
        return False
    candidate = ""
    if event == "pull_request":
        candidate = pr_head
    elif event == "push":
        commit_data = _gh_api_json(f"repos/{repo}/commits/{sha}")
        if isinstance(commit_data, dict):
            parents = commit_data.get("parents") or []
            if len(parents) >= 2 and isinstance(parents[1], dict):
                candidate = str(parents[1].get("sha") or "")
    if not candidate:
        return False

    cur_commit = _gh_api_json(f"repos/{repo}/git/commits/{sha}")
    cand_commit = _gh_api_json(f"repos/{repo}/git/commits/{candidate}")
    if not (isinstance(cur_commit, dict) and isinstance(cand_commit, dict)):
        return False
    cur_tree = (cur_commit.get("tree") or {}).get("sha")
    cand_tree = (cand_commit.get("tree") or {}).get("sha")
    if not cur_tree or cur_tree != cand_tree:
        return False

    runs = _gh_api_json(
        f"repos/{repo}/actions/workflows/ci.yml/runs?head_sha={candidate}&event=push&status=success"
    )
    if isinstance(runs, dict) and int(runs.get("total_count") or 0) > 0:
        return True
    return False


def _detect_changed_files(ctx: DevContext, repo: str, event: str, sha: str, pr_number: str) -> List[str]:
    if event == "pull_request":
        proc = git(ctx.root, "diff", "--name-only", "HEAD^1", "HEAD", check=False)
        if proc.returncode == 0 and proc.stdout.strip():
            return [line for line in proc.stdout.splitlines() if line.strip()]
        if repo and pr_number and shutil.which("gh"):
            gh_proc = run_cmd(
                ["gh", "api", "--paginate", f"repos/{repo}/pulls/{pr_number}/files", "--jq", ".[].filename"],
                capture=True,
                check=False,
            )
            if gh_proc.returncode == 0:
                return [line for line in gh_proc.stdout.splitlines() if line.strip()]
    elif event == "push":
        proc = git(ctx.root, "diff", "--name-only", "HEAD^1", "HEAD", check=False)
        if proc.returncode == 0 and proc.stdout.strip():
            return [line for line in proc.stdout.splitlines() if line.strip()]
        if repo and sha:
            commit_data = _gh_api_json(f"repos/{repo}/commits/{sha}")
            if isinstance(commit_data, dict):
                files = commit_data.get("files") or []
                return [str(f.get("filename")) for f in files if isinstance(f, dict) and f.get("filename")]
    return []


def run_classify_command(ctx: DevContext, *, environ: Optional[Mapping[str, str]] = None) -> int:
    env = os.environ if environ is None else environ
    event = env.get("GITHUB_EVENT_NAME", "").strip()
    ref = env.get("GITHUB_REF", "").strip()
    base_ref = env.get("GITHUB_BASE_REF", "").strip()
    sha = env.get("GITHUB_SHA", "").strip()
    repo = env.get("GITHUB_REPOSITORY", "").strip()
    draft = env.get("PR_DRAFT", "").strip().lower() == "true"
    pr_head = env.get("PR_HEAD", "").strip()
    pr_number = env.get("PR_NUMBER", "").strip()
    verify_package = env.get("VERIFY_PACKAGE", "").strip().lower() == "true"

    tree_reused = False
    changed: List[str] = []
    if not (event == "pull_request" and draft):
        tree_reused = _detect_tree_reuse(repo, event, sha, pr_head)
        if not tree_reused:
            changed = _detect_changed_files(ctx, repo, event, sha, pr_number)

    plan = classify_run(
        event=event,
        ref=ref,
        base_ref=base_ref,
        draft=draft,
        verify_package=verify_package,
        tree_already_passed=tree_reused,
        changed_files=changed,
    )

    print(f"[classify] {plan.reason}")
    print(
        f"[classify] skip_lint={str(plan.skip_lint).lower()} "
        f"skip_tests={str(plan.skip_tests).lower()} "
        f"run_vuln={str(plan.run_vuln).lower()} "
        f"run_package={str(plan.run_package).lower()}"
    )

    gh_output = env.get("GITHUB_OUTPUT", "").strip()
    if gh_output:
        lines = [
            f"skip_lint={str(plan.skip_lint).lower()}",
            f"skip_tests={str(plan.skip_tests).lower()}",
            f"run_vuln={str(plan.run_vuln).lower()}",
            f"run_package={str(plan.run_package).lower()}",
        ]
        with Path(gh_output).open("a", encoding="utf-8", newline="\n") as fh:
            fh.write("\n".join(lines) + "\n")
    return 0


def run_devtool_tests(ctx: DevContext) -> int:
    suite = unittest.defaultTestLoader.discover(
        start_dir=str(ctx.root / "tools" / "devtool" / "tests"),
        pattern="test_*.py",
    )
    runner = unittest.TextTestRunner(verbosity=2)
    result = runner.run(suite)
    return 0 if result.wasSuccessful() else 1


def run_ci_command(
    ctx: DevContext,
    *,
    classify: bool = False,
    skip_check: bool = False,
    race: bool = False,
    require_node: bool = False,
    vuln: bool = False,
) -> int:
    if classify:
        return run_classify_command(ctx)

    if not skip_check:
        rc = run_check_command(ctx, require_node=require_node)
        if rc != 0:
            print("CI_FAIL: check")
            return rc
        trc = run_devtool_tests(ctx)
        if trc != 0:
            print("CI_FAIL: test-tools")
            return trc

    effective_vuln = vuln or os.environ.get("AGYPRISM_RUN_VULN", "").strip().lower() == "true"
    test_rc = run_test_command(
        ctx,
        race=race,
        cross_vet=True,
        require_node=require_node,
        vuln=effective_vuln,
    )
    if test_rc != 0:
        print("CI_FAIL: test")
        return test_rc
    print("CI_OK")
    return 0
