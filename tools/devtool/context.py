"""Shared repo context, Go env helpers, safe OS Trash deletion, and subprocess utilities."""

from __future__ import annotations

import contextlib
import ctypes
import hashlib
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.parse
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Dict, Iterator, Mapping, Optional, Sequence

from devtool.config import DevConfig, load_config

PRODUCT = "AgyPrism"
SLUG = "agy-prism"
MODULE = "github.com/GaoGeng12138/AgyPrism"
ASSETS_VER_RE = re.compile(r'^var Version = "([^"]+)"$', re.MULTILINE)
SEMVER_RE = re.compile(r"^([0-9]+)\.([0-9]+)\.([0-9]+)(?:-([0-9A-Za-z.-]+))?$")


class DevError(RuntimeError):
    """Expected user/environment/command failure reported cleanly without traceback."""

    def __init__(self, message: str, exit_code: int = 1) -> None:
        super().__init__(message)
        self.exit_code = exit_code


@dataclass(frozen=True)
class CheckoutInfo:
    root: Path
    main_root: Path
    git_dir: Path
    name: str
    is_worktree: bool


def same_path(a: Path, b: Path) -> bool:
    sa, sb = os.path.normpath(str(a)), os.path.normpath(str(b))
    if sys.platform == "win32":
        return sa.lower() == sb.lower()
    return sa == sb


def resolve_user_path(base: Path, raw: str) -> Path:
    expanded = os.path.expanduser(raw)
    candidate = Path(expanded)
    if candidate.is_absolute():
        return candidate.resolve()
    return (base / candidate).resolve()


def detect_checkout(root: Path) -> CheckoutInfo:
    checkout_root = root.resolve()
    dot_git = checkout_root / ".git"
    if dot_git.is_file():
        for line in dot_git.read_text(encoding="utf-8").splitlines():
            if line.startswith("gitdir:"):
                raw_gitdir = line[len("gitdir:") :].strip()
                git_dir = resolve_user_path(checkout_root, raw_gitdir)
                common_file = git_dir / "commondir"
                if common_file.is_file():
                    common_dir = resolve_user_path(
                        git_dir, common_file.read_text(encoding="utf-8").strip()
                    )
                    return CheckoutInfo(
                        root=checkout_root,
                        main_root=common_dir.parent,
                        git_dir=git_dir,
                        name=f"wt-{git_dir.name}",
                        is_worktree=True,
                    )
    return CheckoutInfo(
        root=checkout_root,
        main_root=checkout_root,
        git_dir=dot_git if dot_git.is_dir() else checkout_root / ".dev",
        name="main",
        is_worktree=False,
    )


def semver_key(version: str) -> tuple:
    cleaned = version[1:] if version.startswith("v") else version
    m = SEMVER_RE.match(cleaned)
    if not m:
        raise DevError(f"Invalid SemVer version: {version!r}")
    major, minor, patch = int(m.group(1)), int(m.group(2)), int(m.group(3))
    pre = m.group(4)
    if pre is None:
        return (major, minor, patch, 1, ())
    parts = tuple((0, int(p)) if p.isdigit() else (1, p) for p in pre.split("."))
    return (major, minor, patch, 0, parts)


def read_project_version(root: Path) -> str:
    assets_go = root / "assets.go"
    if not assets_go.is_file():
        raise DevError(f"assets.go not found: {assets_go}")
    match = ASSETS_VER_RE.search(assets_go.read_text(encoding="utf-8"))
    if not match:
        raise DevError('Could not read `var Version = "..."` from assets.go.')
    return match.group(1)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


@contextlib.contextmanager
def timed_step(name: str) -> Iterator[None]:
    print(f">> {name}...", flush=True)
    started = time.perf_counter()
    try:
        yield
    finally:
        elapsed = time.perf_counter() - started
        print(f"   {name} done in {elapsed:.1f}s", flush=True)


def run_cmd(
    args: Sequence[str],
    *,
    cwd: Optional[Path] = None,
    env: Optional[Mapping[str, str]] = None,
    check: bool = True,
    capture: bool = False,
    input_text: Optional[str] = None,
) -> subprocess.CompletedProcess[str]:
    str_args = [str(a) for a in args]
    proc = subprocess.run(
        str_args,
        cwd=str(cwd) if cwd else None,
        env=dict(env) if env is not None else None,
        input=input_text,
        text=True,
        encoding="utf-8",
        errors="replace",
        stdout=subprocess.PIPE if capture else None,
        stderr=subprocess.PIPE if capture else None,
        check=False,
    )
    if check and proc.returncode != 0:
        detail = ""
        if capture:
            detail = (proc.stderr or proc.stdout or "").strip()
        msg = f"Command failed ({proc.returncode}): {' '.join(str_args)}"
        if detail:
            msg = f"{msg}\n{detail}"
        raise DevError(msg, exit_code=proc.returncode or 1)
    return proc


def git(root: Path, *args: str, check: bool = True) -> subprocess.CompletedProcess[str]:
    return run_cmd(["git", "-C", str(root), *args], check=check, capture=True)


def validate_trash_target(path: Path) -> Path:
    raw = str(path).strip()
    if raw in ("", ".", ".."):
        raise DevError(f"Refusing to trash empty or relative dot path: {raw!r}")
    abs_p = Path(os.path.abspath(raw))
    if abs_p.parent == abs_p:
        raise DevError(f"Refusing to trash filesystem root: {abs_p}")
    home = Path.home().resolve()
    if same_path(abs_p, home):
        raise DevError(f"Refusing to trash home directory: {abs_p}")
    if home.parent != home and same_path(abs_p, home.parent):
        raise DevError(f"Refusing to trash users directory: {abs_p}")
    tmp_root = Path(tempfile.gettempdir()).resolve()
    if same_path(abs_p, tmp_root):
        raise DevError(f"Refusing to trash system temp directory: {abs_p}")
    return abs_p


def move_to_trash(path: Optional[Path]) -> None:
    """Move an existing file or directory to the OS Recycle Bin / Trash (never permanent delete)."""
    if path is None:
        return
    abs_p = validate_trash_target(path)
    if not os.path.lexists(abs_p):
        return

    if sys.platform == "win32":
        from ctypes import wintypes

        class SHFILEOPSTRUCTW(ctypes.Structure):
            _fields_ = [
                ("hwnd", wintypes.HWND),
                ("wFunc", wintypes.UINT),
                ("pFrom", ctypes.POINTER(ctypes.c_wchar)),
                ("pTo", ctypes.POINTER(ctypes.c_wchar)),
                ("fFlags", wintypes.WORD),
                ("fAnyOperationsAborted", wintypes.BOOL),
                ("hNameMappings", wintypes.LPVOID),
                ("lpszProgressTitle", wintypes.LPCWSTR),
            ]

        cleaned = str(abs_p).removeprefix("\\\\?\\")
        buf = ctypes.create_unicode_buffer(cleaned + "\0")
        op = SHFILEOPSTRUCTW()
        op.wFunc = 0x0003  # FO_DELETE
        op.pFrom = ctypes.cast(buf, ctypes.POINTER(ctypes.c_wchar))
        op.fFlags = 0x0040 | 0x0010 | 0x0400 | 0x0004  # ALLOWUNDO | NOCONFIRMATION | NOERRORUI | SILENT
        sh_file_op = ctypes.windll.shell32.SHFileOperationW
        sh_file_op.argtypes = [ctypes.POINTER(SHFILEOPSTRUCTW)]
        sh_file_op.restype = ctypes.c_int
        res = sh_file_op(ctypes.byref(op))
        if res != 0 or op.fAnyOperationsAborted:
            raise DevError(f"SHFileOperationW move to Recycle Bin failed for {abs_p} (code {res:#x})")
        return

    if sys.platform == "darwin":
        if Path("/usr/bin/trash").is_file():
            run_cmd(["/usr/bin/trash", str(abs_p)])
            return
        run_cmd(
            [
                "/usr/bin/osascript",
                "-e",
                "on run a",
                "-e",
                'tell application "Finder" to delete POSIX file (item 1 of a)',
                "-e",
                "end run",
                str(abs_p),
            ]
        )
        return

    if shutil.which("gio"):
        res = run_cmd(["gio", "trash", str(abs_p)], capture=True, check=False)
        if res.returncode == 0 or not os.path.lexists(abs_p):
            return
    if shutil.which("trash-put"):
        res = run_cmd(["trash-put", str(abs_p)], capture=True, check=False)
        if res.returncode == 0 or not os.path.lexists(abs_p):
            return

    # Pure-Python FreeDesktop.org Trash v1.0 fallback for headless Linux / CI.
    data_home = Path(os.environ.get("XDG_DATA_HOME") or (Path.home() / ".local" / "share"))
    files_dir = data_home / "Trash" / "files"
    info_dir = data_home / "Trash" / "info"
    files_dir.mkdir(parents=True, exist_ok=True)
    info_dir.mkdir(parents=True, exist_ok=True)
    encoded = "/".join(urllib.parse.quote(part, safe="") for part in str(abs_p).split("/"))
    stamp = datetime.now().strftime("%Y-%m-%dT%H:%M:%S")
    for idx in range(10000):
        name = abs_p.name if idx == 0 else f"{abs_p.name}.{idx}"
        info_path = info_dir / f"{name}.trashinfo"
        try:
            fd = os.open(str(info_path), os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        except FileExistsError:
            continue
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(f"[Trash Info]\nPath={encoded}\nDeletionDate={stamp}\n")
        shutil.move(str(abs_p), str(files_dir / name))
        return
    raise DevError(f"Exhausted trash filename slots for {abs_p}")


def retry(max_attempts: int, delay_sec: float, fn) -> bool:
    for attempt in range(1, max_attempts + 1):
        try:
            fn()
            return True
        except Exception:
            if attempt >= max_attempts:
                return False
            print(f"[dev] attempt {attempt}/{max_attempts} failed; retrying in {delay_sec}s...", file=sys.stderr)
            time.sleep(delay_sec)
    return False


class DevContext:
    """Shared context passed to every devtool command."""

    def __init__(self, repo_root: Path, config: Optional[DevConfig] = None) -> None:
        self.checkout = detect_checkout(repo_root)
        self.root = self.checkout.root
        self.main_root = self.checkout.main_root
        self.config = (
            config
            if config is not None
            else load_config(self.root, self.main_root)
        )

    @property
    def version(self) -> str:
        return read_project_version(self.root)

    def dev_dir(self, *parts: str, create: bool = True) -> Path:
        path = self.root / ".dev"
        for part in parts:
            path = path / part
        if create:
            path.mkdir(parents=True, exist_ok=True)
        return path

    def staging_dir(self, tag: str) -> Path:
        if self.config.cache_root and not self.config.in_ci:
            cache_root = resolve_user_path(self.main_root, self.config.cache_root)
            return cache_root / "workspaces" / SLUG / "staging" / self.checkout.name / tag
        return (self.root / "target" / "staging" / tag).resolve()

    def archive_dir(self, version: str) -> Path:
        if self.config.artifact_root and not self.config.in_ci:
            artifact_root = resolve_user_path(self.main_root, self.config.artifact_root)
            return artifact_root / SLUG / version
        return (self.root / "target" / "release" / version).resolve()

    def go_env(self, *, extra: Optional[Mapping[str, str]] = None) -> Dict[str, str]:
        """Build Go subprocess environment without overriding CI caches or forcing host paths."""
        env = os.environ.copy()
        if self.config.go_mod_cache:
            env["GOMODCACHE"] = str(resolve_user_path(self.main_root, self.config.go_mod_cache))
        elif self.config.cache_root and not self.config.in_ci and not env.get("GOMODCACHE"):
            cache_root = resolve_user_path(self.main_root, self.config.cache_root)
            env["GOMODCACHE"] = str(cache_root / "shared" / "go-mod")

        if self.config.go_build_cache:
            env["GOCACHE"] = str(resolve_user_path(self.main_root, self.config.go_build_cache))
        elif self.config.cache_root and not self.config.in_ci and not env.get("GOCACHE"):
            cache_root = resolve_user_path(self.main_root, self.config.cache_root)
            env["GOCACHE"] = str(cache_root / "shared" / "go-build")

        if not self.config.in_ci and not env.get("GOTMPDIR"):
            go_tmp = self.dev_dir("tmp", "go", create=True)
            env["GOTMPDIR"] = str(go_tmp)

        if extra:
            env.update(extra)
        return env

    def default_jobs(self, cli_jobs: int = 0) -> int:
        if cli_jobs > 0:
            return cli_jobs
        if self.config.jobs > 0:
            return self.config.jobs
        return os.cpu_count() or 4
