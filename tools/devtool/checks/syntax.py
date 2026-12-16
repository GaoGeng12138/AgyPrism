"""Fast syntax & config checks: Python, JSON, GitHub ruleset/workflow alignment, and JS."""

from __future__ import annotations

import json
import re
import shutil
from pathlib import Path
from typing import List, Optional, Sequence, Set

from devtool.checks import CheckResult, RepoIndex
from devtool.context import run_cmd

_JS_CHECK_SCRIPT = r"""
const fs = require("fs");
const vm = require("vm");
const spec = JSON.parse(process.argv[1]);
const errors = [];

function check(label, code) {
  try {
    new vm.Script(code, { filename: label });
  } catch (err) {
    errors.push(label + ": " + err.message);
  }
}

for (const p of spec.hooks) {
  const src = fs.readFileSync(p, "utf8");
  check(p, "(function(ctx){\n\"use strict\";\n" + src + "\n})");
}
for (const p of spec.standalone) {
  check(p, fs.readFileSync(p, "utf8"));
}
if (spec.runtimeBundle.length > 0) {
  const combined = spec.runtimeBundle.map((p) => fs.readFileSync(p, "utf8")).join("\n");
  check("core/runtime/(combined)", combined);
}
if (errors.length > 0) {
  process.stderr.write(errors.join("\n") + "\n");
  process.exit(1);
}
"""

_JOB_KEY_RE = re.compile(r"^  ([A-Za-z0-9_-]+):\s*$")
_JOB_NAME_RE = re.compile(r"^    name:\s*(.+?)\s*$")


def _extract_workflow_contexts(ci_yml_text: str) -> Set[str]:
    """Extract static job IDs and explicit job names from .github/workflows/ci.yml."""
    contexts: Set[str] = set()
    in_jobs = False
    for line in ci_yml_text.splitlines():
        if line.startswith("jobs:"):
            in_jobs = True
            continue
        if in_jobs and line and not line[0].isspace():
            break
        if not in_jobs:
            continue
        m_key = _JOB_KEY_RE.match(line)
        if m_key:
            contexts.add(m_key.group(1))
            continue
        m_name = _JOB_NAME_RE.match(line)
        if m_name:
            val = m_name.group(1).strip().strip("'\"")
            if "${{" not in val:
                contexts.add(val)
    return contexts


def run_syntax_check(
    index: RepoIndex,
    *,
    require_node: bool = False,
    changed_files: Optional[Sequence[str]] = None,
) -> CheckResult:
    violations: List[str] = []

    # 1. Python syntax check (in-memory compile: zero __pycache__ artifacts)
    py_files: List[Path] = []
    if (index.root / "dev.py").is_file():
        py_files.append(index.root / "dev.py")
    py_files.extend(index.files_under("tools", suffixes=(".py",)))
    for py_path in py_files:
        rel = index.rel(py_path)
        try:
            compile(index.read_text(py_path), rel, "exec")
        except SyntaxError as exc:
            violations.append(f"{rel}:{exc.lineno or 1}  [python] {exc.msg}")

    # 2. JSON validity across tracked/untracked JSON files
    json_paths = [
        index.root / rel
        for rel in index.tracked_and_untracked()
        if rel.lower().endswith(".json") and (index.root / rel).is_file()
    ]
    for jp in json_paths:
        rel = index.rel(jp)
        try:
            json.loads(index.read_text(jp))
        except json.JSONDecodeError as exc:
            violations.append(f"{rel}:{exc.lineno}  [json] {exc.msg}")

    # 3. GitHub Rulesets <-> ci.yml required check context alignment
    ci_yml = index.root / ".github" / "workflows" / "ci.yml"
    rulesets_dir = index.root / ".github" / "rulesets"
    if ci_yml.is_file() and rulesets_dir.is_dir():
        known_contexts = _extract_workflow_contexts(index.read_text(ci_yml))
        for rs_path in sorted(rulesets_dir.glob("*.json")):
            rel = index.rel(rs_path)
            try:
                data = json.loads(index.read_text(rs_path))
            except json.JSONDecodeError:
                continue
            for rule in data.get("rules", []):
                if rule.get("type") != "required_status_checks":
                    continue
                for check in rule.get("parameters", {}).get("required_status_checks", []):
                    ctx_name = check.get("context", "")
                    if ctx_name and ctx_name not in known_contexts:
                        violations.append(
                            f"{rel}  [ruleset] required check {ctx_name!r} does not match any job in .github/workflows/ci.yml"
                        )

    # 4. JS syntax check (single Node invocation when available)
    need_js = changed_files is None or any(
        f.startswith(("core/", "tests/")) and f.endswith((".js", ".mjs")) for f in changed_files
    )
    js_checked = 0
    if need_js:
        node = shutil.which("node")
        if not node:
            if require_node:
                violations.append("node  [js] node is required (--require-node) to verify JS syntax")
        else:
            hooks = [index.rel(p) for p in index.files_under("core/themes", suffixes=(".js",)) if p.name == "hook.js"]
            runtime_all = index.files_under("core/runtime", suffixes=(".js",))
            standalone: List[str] = []
            runtime_bundle: List[str] = []
            for p in runtime_all:
                rel = index.rel(p)
                if p.name.endswith("-worker.js"):
                    standalone.append(rel)
                else:
                    runtime_bundle.append(rel)
            standalone.extend(index.rel(p) for p in index.files_under("core/studio", suffixes=(".js",)))
            standalone.extend(index.rel(p) for p in index.files_under("core/pane", suffixes=(".js",)))
            spec = {"hooks": hooks, "standalone": standalone, "runtimeBundle": runtime_bundle}
            js_checked = len(hooks) + len(standalone) + len(runtime_bundle)
            proc = run_cmd(
                [node, "-e", _JS_CHECK_SCRIPT, json.dumps(spec)],
                cwd=index.root,
                capture=True,
                check=False,
            )
            if proc.returncode != 0:
                for line in (proc.stderr or proc.stdout).splitlines():
                    if line.strip():
                        violations.append(f"{line.strip()}  [js]")

    ok = len(violations) == 0
    summary = (
        f"Syntax check passed ({len(py_files)} py, {len(json_paths)} json, {js_checked} js)."
        if ok
        else f"Syntax check FAILED: {len(violations)} violation(s)."
    )
    return CheckResult("syntax", ok, summary, violations)
