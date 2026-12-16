"""High-value unit tests for AgyPrism's pure-Python devtool."""

from __future__ import annotations

import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from devtool.checks import RepoIndex
from devtool.checks.repo import run_repo_check
from devtool.checks.syntax import _extract_workflow_contexts
from devtool.checks.version import parse_remote_vtags, run_version_check, validate_master_pr_source
from devtool.commands.ci import classify_run, is_docs_only, touches_packaging_paths
from devtool.commands.package import expected_zip_names, pack_zip, validate_platform_zip
from devtool.commands.release import verify_release_assets
from devtool.config import ConfigError, load_config, parse_dotenv
from devtool.context import DevError, semver_key, sha256_file, validate_trash_target


def _init_git_repo(root: Path) -> None:
    subprocess.run(["git", "init", "-q"], cwd=str(root), check=True)
    subprocess.run(["git", "config", "user.email", "ci@example.com"], cwd=str(root), check=True)
    subprocess.run(["git", "config", "user.name", "CI"], cwd=str(root), check=True)


class ConfigTests(unittest.TestCase):
    def test_zero_config_and_env_precedence(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            main = Path(tmp) / "main"
            wt = Path(tmp) / "wt"
            main.mkdir()
            wt.mkdir()
            (main / ".env").write_text("AGYPRISM_JOBS=4\nDEVELOP_CACHE_ROOT=cache-main\n", encoding="utf-8")
            (wt / ".env").write_text("AGYPRISM_JOBS=6\n", encoding="utf-8")

            cfg = load_config(wt, main, environ={"DEVELOP_CACHE_ROOT": "cache-env", "GITHUB_ACTIONS": "true"})
            self.assertEqual(cfg.jobs, 6)
            self.assertEqual(cfg.cache_root, "cache-env")
            self.assertTrue(cfg.in_ci)
            self.assertFalse(cfg.windows_signing_enabled)

    def test_parse_dotenv_rejects_malformed(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            bad = Path(tmp) / ".env"
            bad.write_text("NOT A KEY VALUE\n", encoding="utf-8")
            with self.assertRaises(ConfigError):
                parse_dotenv(bad)


class SafetyTests(unittest.TestCase):
    def test_validate_trash_target_blocks_critical_roots(self) -> None:
        with self.assertRaises(DevError):
            validate_trash_target(Path(""))
        with self.assertRaises(DevError):
            validate_trash_target(Path.home())
        with self.assertRaises(DevError):
            validate_trash_target(Path(tempfile.gettempdir()))
        anchor = Path(Path.home().resolve().anchor)
        with self.assertRaises(DevError):
            validate_trash_target(anchor)


class ClassifyTests(unittest.TestCase):
    def test_draft_pr_skips_everything(self) -> None:
        plan = classify_run(
            event="pull_request",
            ref="refs/pull/1/merge",
            base_ref="dev",
            draft=True,
            verify_package=False,
            tree_already_passed=False,
            changed_files=["cmd/agyprism/main.go"],
        )
        self.assertTrue(plan.skip_lint)
        self.assertTrue(plan.skip_tests)
        self.assertFalse(plan.run_package)

    def test_docs_only_pr_to_dev_skips_go_and_node(self) -> None:
        self.assertTrue(is_docs_only(["README.md", "references/customization.md", "assets/studio.png"]))
        self.assertFalse(is_docs_only(["README.md", "assets.go"]))
        plan = classify_run(
            event="pull_request",
            ref="refs/pull/2/merge",
            base_ref="dev",
            draft=False,
            verify_package=False,
            tree_already_passed=False,
            changed_files=["README.md", "references/troubleshooting.md"],
        )
        self.assertFalse(plan.skip_lint)
        self.assertTrue(plan.skip_tests)
        self.assertFalse(plan.run_vuln)
        self.assertFalse(plan.run_package)

    def test_feature_pr_to_dev_is_fast_and_only_runs_vuln_when_deps_change(self) -> None:
        plan_code = classify_run(
            event="pull_request",
            ref="refs/pull/3/merge",
            base_ref="dev",
            draft=False,
            verify_package=False,
            tree_already_passed=False,
            changed_files=["internal/bundle/palette.go"],
        )
        self.assertFalse(plan_code.skip_tests)
        self.assertFalse(plan_code.run_vuln)
        self.assertFalse(plan_code.run_package)

        plan_deps = classify_run(
            event="pull_request",
            ref="refs/pull/4/merge",
            base_ref="dev",
            draft=False,
            verify_package=False,
            tree_already_passed=False,
            changed_files=["go.mod", "go.sum"],
        )
        self.assertTrue(plan_deps.run_vuln)
        self.assertFalse(plan_deps.run_package)

    def test_dev_push_and_master_pr_and_master_push(self) -> None:
        self.assertTrue(touches_packaging_paths(["tools/devtool/commands/package.py"]))
        self.assertFalse(touches_packaging_paths(["core/themes/washi/palette.json"]))

        dev_pkg = classify_run(
            event="push",
            ref="refs/heads/dev",
            base_ref="",
            draft=False,
            verify_package=False,
            tree_already_passed=False,
            changed_files=["assets.go"],
        )
        self.assertTrue(dev_pkg.run_package)
        self.assertTrue(dev_pkg.run_vuln)

        master_pr_reused = classify_run(
            event="pull_request",
            ref="refs/pull/9/merge",
            base_ref="master",
            draft=False,
            verify_package=False,
            tree_already_passed=True,
            changed_files=["assets.go"],
        )
        self.assertTrue(master_pr_reused.skip_tests)
        self.assertTrue(master_pr_reused.run_package)

        master_push_reused = classify_run(
            event="push",
            ref="refs/heads/master",
            base_ref="",
            draft=False,
            verify_package=False,
            tree_already_passed=True,
            changed_files=[],
        )
        self.assertTrue(master_push_reused.skip_tests)
        self.assertFalse(master_push_reused.run_package)


class VersionAndPackageTests(unittest.TestCase):
    def test_semver_ordering_and_peeled_tag_parsing(self) -> None:
        self.assertLess(semver_key("0.4.0-beta.1"), semver_key("0.4.0"))
        self.assertLess(semver_key("0.3.2"), semver_key("0.4.0-beta.1"))

        raw = (
            "1111111111111111111111111111111111111111\trefs/tags/v0.3.2\n"
            "2222222222222222222222222222222222222222\trefs/tags/v0.3.2^{}\n"
            "3333333333333333333333333333333333333333\trefs/tags/v0.3.1\n"
        )
        parsed = parse_remote_vtags(raw)
        self.assertEqual(parsed["v0.3.2"], "2222222222222222222222222222222222222222")
        self.assertEqual(parsed["v0.3.1"], "3333333333333333333333333333333333333333")

    def test_master_pr_source_branch_gate(self) -> None:
        self.assertEqual(
            validate_master_pr_source(
                {
                    "GITHUB_EVENT_NAME": "pull_request",
                    "GITHUB_BASE_REF": "master",
                    "GITHUB_HEAD_REF": "dev",
                    "GITHUB_REPOSITORY": "GaoGeng12138/AgyPrism",
                    "PR_HEAD_REPO": "GaoGeng12138/AgyPrism",
                }
            ),
            [],
        )
        wrong_branch = validate_master_pr_source(
            {
                "GITHUB_EVENT_NAME": "pull_request",
                "GITHUB_BASE_REF": "master",
                "GITHUB_HEAD_REF": "feat/shortcut",
                "GITHUB_REPOSITORY": "GaoGeng12138/AgyPrism",
                "PR_HEAD_REPO": "GaoGeng12138/AgyPrism",
            }
        )
        self.assertEqual(len(wrong_branch), 1)
        self.assertIn("must originate from `dev`", wrong_branch[0])

        fork_pr = validate_master_pr_source(
            {
                "GITHUB_EVENT_NAME": "pull_request",
                "GITHUB_BASE_REF": "master",
                "GITHUB_HEAD_REF": "dev",
                "GITHUB_REPOSITORY": "GaoGeng12138/AgyPrism",
                "PR_HEAD_REPO": "other/AgyPrism",
            }
        )
        self.assertEqual(len(fork_pr), 1)
        self.assertIn("not fork", fork_pr[0])

        # PRs targeting dev are unrestricted by the master source gate.
        self.assertEqual(
            validate_master_pr_source(
                {
                    "GITHUB_EVENT_NAME": "pull_request",
                    "GITHUB_BASE_REF": "dev",
                    "GITHUB_HEAD_REF": "feat/anything",
                    "GITHUB_REPOSITORY": "GaoGeng12138/AgyPrism",
                    "PR_HEAD_REPO": "other/AgyPrism",
                }
            ),
            [],
        )

    def test_expected_zips_have_only_three_platforms_no_all_platforms(self) -> None:
        names = expected_zip_names("0.4.0")
        self.assertEqual(
            names,
            [
                "AgyPrism-0.4.0-darwin-universal.zip",
                "AgyPrism-0.4.0-linux-universal.zip",
                "AgyPrism-0.4.0-windows-universal.zip",
            ],
        )
        self.assertFalse(any("all-platforms" in n for n in names))

    def test_zip_validation_and_release_asset_checksum_verification(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            out_dir = tmp_path / "assets"
            out_dir.mkdir()
            version = "0.4.0"
            sums_lines = []
            for suffix, target_os in (
                ("darwin-universal", "darwin"),
                ("linux-universal", "linux"),
                ("windows-universal", "windows"),
            ):
                stage = tmp_path / f"stage-{target_os}"
                base = stage / "agyprism"
                (base / "bin").mkdir(parents=True)
                (base / "references").mkdir(parents=True)
                (base / "skills" / "agyprism" / "references").mkdir(parents=True)
                (base / "plugin.json").write_text(json.dumps({"name": "agyprism", "version": version}), encoding="utf-8")
                (base / "SKILL.md").write_text("# AgyPrism\n", encoding="utf-8")
                (base / "references" / "troubleshooting.md").write_text("# Ref\n", encoding="utf-8")
                (base / "skills" / "agyprism" / "references" / "troubleshooting.md").write_text("# Ref\n", encoding="utf-8")
                ext = ".exe" if target_os == "windows" else ""
                (base / "bin" / f"agyprism-{target_os}-amd64{ext}").write_bytes(b"bin-amd64")
                (base / "bin" / f"agyprism-{target_os}-arm64{ext}").write_bytes(b"bin-arm64")

                zp = out_dir / f"AgyPrism-{version}-{suffix}.zip"
                pack_zip(stage, zp)
                validate_platform_zip(zp, version, target_os)
                sums_lines.append(f"{sha256_file(zp)}  {zp.name}")

            (out_dir / "SHA256SUMS").write_text("\n".join(sorted(sums_lines)) + "\n", encoding="utf-8")
            assets = verify_release_assets(out_dir, version)
            self.assertEqual(len(assets), 4)

            # Tampering one zip must fail SHA-256 verification
            (out_dir / f"AgyPrism-{version}-linux-universal.zip").write_bytes(b"tampered")
            with self.assertRaises(DevError):
                verify_release_assets(out_dir, version)

    def test_repo_hygiene_and_workflow_context_extraction(self) -> None:
        contexts = _extract_workflow_contexts(
            "name: CI\njobs:\n  ci:\n    runs-on: ubuntu-24.04\n  version:\n    name: version\n"
        )
        self.assertEqual(contexts, {"ci", "version"})

        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            _init_git_repo(repo)
            (repo / "assets.go").write_text('package agyprism\nvar Version = "0.4.0"\n', encoding="utf-8")
            bad_path = "/" + "Users" + "/" + "realperson99" + "/secret"
            (repo / "README.md").write_text(f"Path: {bad_path}\n", encoding="utf-8")
            subprocess.run(["git", "add", "assets.go", "README.md"], cwd=str(repo), check=True)

            idx = RepoIndex(repo)
            res = run_repo_check(idx)
            self.assertFalse(res.ok)
            self.assertTrue(any("personal-path" in v for v in res.violations))

            ver = run_version_check(idx, check_origin_tags=False)
            self.assertTrue(ver.ok)


if __name__ == "__main__":
    unittest.main()
