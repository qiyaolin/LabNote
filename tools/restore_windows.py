"""Restore a verified LabNote working copy from an extracted desktop package."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath, PureWindowsPath
import shutil
import stat
import subprocess
import sys
import tempfile


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def reparse(path):
    # Do not follow junctions or symlinks, including dangling ones.
    try:
        info = path.lstat()
    except (FileNotFoundError, NotADirectoryError):
        return False
    return stat.S_ISLNK(info.st_mode) or bool(getattr(info, "st_file_attributes", 0) & 0x400)


def empty_or_absent(path):
    if reparse(path):
        return False
    if not path.exists():
        return True
    return path.is_dir() and not any(path.iterdir())


def previously_restored(path, revision):
    git_dir = path / ".git"
    marker = git_dir / "labnote-initial"
    if any(reparse(p) for p in (path, git_dir, marker)):
        return False
    return (marker.is_file() and marker.stat().st_size < 100 and
            marker.read_bytes().strip() == revision.encode("ascii"))


def verify_files(source, hashes):
    needed = {".git/HEAD", ".git/config", ".git/index", ".agents/skills/lab-note/SKILL.md",
              "README.md", "scripts/labnote.py", "Preview/dashboard/index.html"}
    if not needed.issubset(hashes):
        raise ValueError("Incomplete manifest. Extract the original ZIP to a new folder.")
    seen = set()
    for key, expected in hashes.items():
        p, w = PurePosixPath(key), PureWindowsPath(key)
        if (not p.parts or w.anchor or p.as_posix() != key or '\\' in key or ':' in key
                or ".." in p.parts or key.casefold() in seen or w.is_reserved()
                or any(s.endswith((' ', '.')) for s in p.parts)):
            raise ValueError(f"Unsafe archive name: {key}")
        seen.add(key.casefold())
        current = source
        for part in p.parts:
            current = current / part
            if reparse(current):
                raise ValueError(f"Unexpected link: {key}")
        if not current.is_file() or digest(current) != expected:
            raise ValueError(f"File missing or changed: {key}. Extract the original ZIP again.")


def check_git(folder, expected):
    exe = shutil.which("git")
    if not exe:
        return False
    env = {key: val for key, val in os.environ.items() if not key.upper().startswith("GIT_")}
    env.update(GIT_OPTIONAL_LOCKS="0", GIT_TERMINAL_PROMPT="0")
    def run(*args):
        return subprocess.check_output([exe, "-C", str(folder), *args], env=env).strip()
    if run("rev-parse", "HEAD").decode("ascii") != expected:
        raise ValueError("Unexpected Git revision.")
    run("fsck", "--full")
    if run("status", "--porcelain"):
        raise ValueError("Expected a clean working tree.")
    return True


def install(package, drive):
    source = package / "LabNote"
    manifest = json.loads((package / "checksums.json").read_text(encoding="utf-8"))
    hashes = manifest["files"]
    if not drive.is_dir():
        raise OSError("D: is not available. You can open the extracted LabNote folder directly.")
    if reparse(source):
        raise ValueError("The source folder is a link.")
    verify_files(source, hashes)
    # Check the default folder first. Never merge into a non-empty directory.
    destinations = (drive / "LabNote", drive / "LabNote-Git")
    for path in destinations:
        if previously_restored(path, manifest["commit"]):
            print(f"Existing installation found. No changes made: {path}")
            return path
    target = next((p for p in destinations if empty_or_absent(p)), None)
    if target is None:
        raise FileExistsError("Both destinations are in use. No files copied.")
    if target != destinations[0]:
        print(f"Keeping existing folder unchanged: {destinations[0]}")
    if (drive / ".git").exists():
        raise ValueError("The destination is inside another repository.")
    with tempfile.TemporaryDirectory(dir=drive, prefix="LabNote-restore-") as tmp:
        staged = Path(tmp) / "LabNote"
        for name in hashes:
            out = staged / name
            out.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source / name, out)
        verify_files(staged, hashes)
        verified = check_git(staged, manifest["commit"])
        if not empty_or_absent(target):
            raise FileExistsError(f"Destination changed during the copy: {target}")
        if target.exists():
            # Keep the user's original empty folder and its permissions.
            for item in sorted(staged.iterdir(), key=lambda p: p.name == ".git"):
                dst = target / item.name
                if os.path.lexists(dst):
                    raise FileExistsError(dst)
                item.rename(dst)
        else:
            staged.rename(target)
    verify_files(target, hashes)
    print(f"LabNote restored to {target}")
    print(f"Verified {len(hashes)} files. Git revision: {manifest['commit'][:12]}")
    if not verified:
        print("Git history included. Install Git for Windows to run Git commands.")
    print(f"Open this folder as a local project in Codex: {target}")
    return target


if __name__ == "__main__":
    try:
        if sys.platform != "win32":
            raise OSError("This installer is for Windows. Open the extracted LabNote folder directly.")
        install(Path(__file__).resolve().parents[2], Path("D:/"))
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        sys.exit(f"Installation not confirmed. {error}")
