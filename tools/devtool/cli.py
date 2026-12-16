"""Unified CLI parser and subcommand dispatcher for AgyPrism `dev.py`."""

from __future__ import annotations

import argparse
import sys
import time
import traceback
from pathlib import Path
from typing import Sequence

from devtool.config import ConfigError
from devtool.context import DevContext, DevError


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python dev.py",
        description="AgyPrism unified pure-Python developer, CI, packaging, and release CLI.",
    )
    parser.add_argument("--traceback", action="store_true", help="Print full Python traceback on error")
    sub = parser.add_subparsers(dest="command")

    sub.add_parser("doctor", help="Inspect required and optional local tools (zero-config)")

    p_check = sub.add_parser("check", help="Run unified static checks (repo, syntax, rulesets, version)")
    p_check.add_argument("--changed", action="store_true", help="Check only working-tree changes")
    p_check.add_argument("--staged", action="store_true", help="Check staged changes (pre-commit hook)")
    p_check.add_argument("--base", default="", help="Compare changed files against git revision")
    p_check.add_argument("--version", dest="version_only", action="store_true", help="Run release version gate only")
    p_check.add_argument("--notes-out", default="", help="Write extracted CHANGELOG.md release notes if present")
    p_check.add_argument("--only", action="append", default=[], help="Run specific check(s) only")
    p_check.add_argument("--require-node", action="store_true", help="Fail if node is missing for JS syntax check")

    p_test = sub.add_parser("test", help="Run Go vet/test, Node behavioral tests, and optional govulncheck")
    p_test.add_argument("--race", action="store_true", help="Run go test with -race")
    p_test.add_argument("--cross-vet", action="store_true", help="Run parallel go vet for linux/darwin/windows")
    p_test.add_argument("--require-node", action="store_true", help="Fail if node is missing")
    p_test.add_argument("--skip-go", action="store_true", help="Skip Go vet and tests")
    p_test.add_argument("--skip-node", action="store_true", help="Skip Node tests")
    p_test.add_argument("--vuln", action="store_true", help="Run govulncheck ./...")
    p_test.add_argument("-run", "--run", dest="run_pattern", default="", help="Pass -run <regex> to go test")
    p_test.add_argument("packages", nargs="*", help="Optional Go package patterns (default: ./...)")

    p_ci = sub.add_parser("ci", help="Run symmetric local/GitHub CI pipeline or classify a GitHub Actions run")
    p_ci.add_argument("--classify", action="store_true", help="Classify GitHub Actions run and write GITHUB_OUTPUT")
    p_ci.add_argument("--skip-check", action="store_true", help="Skip static checks and devtool unit tests")
    p_ci.add_argument("--race", action="store_true", help="Run go test with -race")
    p_ci.add_argument("--require-node", action="store_true", help="Require node for JS syntax and behavioral tests")
    p_ci.add_argument("--vuln", action="store_true", help="Always run govulncheck")

    p_pkg = sub.add_parser("package", help="Cross-build 6 Go binaries and pack 3 platform zips + SHA256SUMS")
    p_pkg.add_argument("--version", default="", help="Override version (default: assets.go)")
    p_pkg.add_argument("--out", default="", help="Output directory for the 3 platform zips and SHA256SUMS")
    p_pkg.add_argument("--no-sign", action="store_true", help="Skip Windows Authenticode signing even if configured")
    p_pkg.add_argument("--jobs", type=int, default=0, help="Parallel Go cross-build workers")

    p_rel = sub.add_parser("release", help="Verify release gates and publish GitHub Release vX.Y.Z")
    p_rel.add_argument("--dry-run", action="store_true", help="Rehearse release gates & packaging without publishing")
    p_rel.add_argument("--publish-only", action="store_true", help="Publish prebuilt assets from --assets-dir")
    p_rel.add_argument("--assets-dir", default="", help="Directory containing the 3 platform zips and SHA256SUMS")
    p_rel.add_argument("--archive", action="store_true", help="Archive published zips to target/release or DEVELOP_ARTIFACT_ROOT")
    p_rel.add_argument("--jobs", type=int, default=0, help="Parallel Go cross-build workers")

    sub.add_parser("test-tools", help="Run Python unit tests for tools/devtool")

    return parser


def _dispatch(ctx: DevContext, args: argparse.Namespace) -> int:
    cmd = args.command
    if cmd == "doctor":
        from devtool.commands.doctor import run_doctor_command

        return run_doctor_command(ctx)

    if cmd == "check":
        from devtool.commands.check import run_check_command

        return run_check_command(
            ctx,
            changed=args.changed,
            staged=args.staged,
            base=args.base,
            version_only=args.version_only,
            notes_out=Path(args.notes_out) if args.notes_out else None,
            only=args.only,
            require_node=args.require_node,
        )

    if cmd == "test":
        from devtool.commands.test import run_test_command

        return run_test_command(
            ctx,
            race=args.race,
            cross_vet=args.cross_vet,
            require_node=args.require_node,
            skip_go=args.skip_go,
            skip_node=args.skip_node,
            vuln=args.vuln,
            run_pattern=args.run_pattern,
            packages=args.packages,
        )

    if cmd == "ci":
        from devtool.commands.ci import run_ci_command

        return run_ci_command(
            ctx,
            classify=args.classify,
            skip_check=args.skip_check,
            race=args.race,
            require_node=args.require_node,
            vuln=args.vuln,
        )

    if cmd == "package":
        from devtool.commands.package import run_package_command

        return run_package_command(
            ctx,
            version=args.version,
            out_dir=Path(args.out) if args.out else None,
            no_sign=args.no_sign,
            jobs=args.jobs,
        )

    if cmd == "release":
        from devtool.commands.release import run_release_command

        return run_release_command(
            ctx,
            dry_run=args.dry_run,
            publish_only=args.publish_only,
            assets_dir=Path(args.assets_dir) if args.assets_dir else None,
            archive=args.archive,
            jobs=args.jobs,
        )

    if cmd == "test-tools":
        from devtool.commands.ci import run_devtool_tests

        return run_devtool_tests(ctx)

    return 2


def main(argv: Sequence[str], repo_root: Path) -> int:
    parser = _build_parser()
    if not argv or argv[0] in ("help", "-h", "--help"):
        parser.print_help()
        return 0
    args = parser.parse_args(argv)
    if not args.command:
        parser.print_help()
        return 2

    started = time.perf_counter()
    exit_code = 1
    try:
        ctx = DevContext(repo_root)
        exit_code = _dispatch(ctx, args)
    except (DevError, ConfigError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        if args.traceback:
            traceback.print_exc()
        exit_code = getattr(exc, "exit_code", 1)
    except KeyboardInterrupt:
        print("\nInterrupted.", file=sys.stderr)
        exit_code = 130
    except Exception as exc:
        print(f"INTERNAL ERROR: {exc}", file=sys.stderr)
        traceback.print_exc()
        exit_code = 1

    elapsed = time.perf_counter() - started
    print(f"[dev] {args.command} finished in {elapsed:.1f}s, exit {exit_code}")
    return exit_code
