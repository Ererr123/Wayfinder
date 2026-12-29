"""
Claude Code + Google Antigravity (Helium) working together for Wayfinder.

Antigravity's CLI (agy, Gemini/Helium models) reviews Claude's changes or handles well-scoped
offloaded tasks inside a throwaway local git clone (never in your working folder).

    python agy_bridge.py review --brief BRIEF.md [--since REF] [--model SLUG] [--effort LEVEL] [--no-tests]
    python agy_bridge.py task   --brief BRIEF.md --name NAME [--model SLUG] [--effort LEVEL]
    python agy_bridge.py bring  --name NAME            ## apply finished task patch (uncommitted)
    python agy_bridge.py clean  [--name NAME]          ## remove task clone (all agy-* clones if omitted)

Set AGY_MODEL (e.g. a Helium slug from `agy models`) to pick a default model without passing --model.
Results go to .claude/agy/ (git-ignored): JSON review findings and task patches.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(subprocess.run(
    ["git", "rev-parse", "--show-toplevel"],
    capture_output=True, text=True, cwd=Path(__file__).parent
).stdout.strip() or Path(__file__).resolve().parents[3])
OUT = ROOT / ".claude" / "agy"

## Narrow allowlist of read-only inspection, syntax, build, and test commands for Wayfinder.
ALLOW = [
    "command(git diff)",
    "command(git log)",
    "command(git show)",
    "command(git status)",
    "command(git ls-files)",
    "command(git grep)",
    "command(git blame)",
    "command(python -m unittest)",
    "command(python -m py_compile)",
    "command(node --check)",
    "command(node --test)",
    "command(npm run build)",
    "command(npm test)",
]
TIMEOUT_MIN = 25

REVIEW_SCHEMA = {
    "type": "object",
    "properties": {
        "verdict": {"type": "string", "enum": ["approve", "needs-attention"]},
        "findings": {"type": "array", "items": {"type": "object", "properties": {
            "file": {"type": "string"}, "line": {"type": "integer"},
            "severity": {"type": "string", "enum": ["critical", "important", "minor"]},
            "summary": {"type": "string"}, "how_it_fails": {"type": "string"},
            "confidence": {"type": "string", "enum": ["confirmed", "suspected"]},
            "fix": {"type": "string"}},
            "required": ["file", "severity", "summary", "how_it_fails", "confidence"]}},
        "checked_and_fine": {"type": "array", "items": {"type": "string"}},
        "tests": {"type": "string"},
    },
    "required": ["verdict", "findings", "checked_and_fine"],
}

REVIEW_RULES = """
You are reviewing, not editing. This folder is a throwaway copy of Wayfinder made for you; change no files.
Inspect changes with `git status` and `git diff HEAD` (read any untracked files whole).
The change under review is everything since {since}: see it with `git diff {since}`.
You may run allowed tests/checks if the brief says how.

Report only real problems: astronomical math bugs (parsecs vs ly, coordinate handedness, precession, refraction,
orbital solvers), WebGL/shader bugs or per-frame allocations, security/XSS holes, broken builds/tests, or obvious
vibe-coded/slop UI regressions (neon borders, clutter, fake stats). Give concrete inputs or steps that fail.
Mark `confirmed` only if you ran it or traced it fully; otherwise `suspected`. List what you tried to break and
found solid in `checked_and_fine`. If nothing serious is wrong, return verdict `approve`.
"""

TASK_RULES = """
This folder is a throwaway copy of Wayfinder on its own branch, made for this task.
Do only the requested task cleanly and minimally, run the tests named in the brief, and leave changes uncommitted.
Do not touch anything outside this folder, do not embed API keys, and do not add placeholder/slop UI or fake data.
In your final message: list changed files, test results, and anything you were unsure about.
"""


def agy_exe() -> str:
    found = shutil.which("agy") or str(Path.home() / ".gemini" / "bin" / "agy.exe")
    if not Path(found).exists():
        sys.exit("agy not found: install Antigravity's CLI and sign in (agy login).")
    return found


def git(*args, cwd=ROOT, check=True, text=True, input=None) -> subprocess.CompletedProcess:
    r = subprocess.run(
        ["git", *args], cwd=cwd, capture_output=True, text=text, input=input,
        **({"encoding": "utf-8", "errors": "replace"} if text else {})
    )
    if check and r.returncode:
        sys.exit(f"git {' '.join(args)} failed: {(r.stderr or '').strip()}")
    return r


def ensure_git_repo() -> None:
    r = subprocess.run(["git", "rev-parse", "--show-toplevel"], cwd=ROOT, capture_output=True, text=True)
    if r.returncode:
        sys.exit(f"Wayfinder at {ROOT} is not a git repo. Run inside a valid git checkout.")


def snapshot_into(copy: Path) -> None:
    """Copy uncommitted tracked + untracked (non-ignored) work into the throwaway clone."""
    diff = git("diff", "HEAD", "--binary", text=False).stdout
    if diff.strip():
        git("apply", "--whitespace=nowarn", "-", cwd=copy, text=False, input=diff)
    names = git("ls-files", "--others", "--exclude-standard", "-z").stdout.split("\0")
    for name in filter(None, names):
        src, dst = ROOT / name, copy / name
        if src.is_file():
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)


def make_copy(prefix: str, branch: str | None = None) -> Path:
    """Standalone local clone of HEAD with uncommitted work snapped on top; remote removed."""
    copy = Path(tempfile.gettempdir()) / prefix if branch else Path(tempfile.mkdtemp(prefix=prefix))
    if copy.exists():
        remove_copy(copy)
    git("clone", "-q", "--no-checkout", str(ROOT), str(copy), cwd=copy.parent)
    git("remote", "remove", "origin", cwd=copy)
    git("checkout", "-q", "--detach", git("rev-parse", "HEAD").stdout.strip(), cwd=copy)
    if branch:
        git("checkout", "-q", "-b", branch, cwd=copy)
    snapshot_into(copy)
    return copy


def remove_copy(copy: Path) -> None:
    def unlock(func, path, _):   ## Git marks object files read-only on Windows
        Path(path).chmod(0o666)
        func(path)
    shutil.rmtree(copy, onexc=unlock)


def state(copy: Path) -> str:
    return git("status", "--porcelain=v1", "-uall", cwd=copy).stdout + git("diff", "HEAD", cwd=copy).stdout


def run_agy(copy: Path, prompt: str, schema: dict | None, model: str | None, effort: str | None) -> dict:
    default_model = "gemini-helium-high" if schema else "gemini-helium-medium"
    chosen_model = model or os.environ.get("AGY_MODEL") or default_model
    cmd = [
        agy_exe(), "-p", prompt,
        "--mode", "auto",
        "--sandbox",
        "--output-format", "json",
        "--settings", json.dumps({"permissions": {"allow": ALLOW}}),
        "--print-timeout", f"{TIMEOUT_MIN}m",
    ]
    if schema:
        schema_file = copy / ".git" / "agy-review-schema.json"
        schema_file.write_text(json.dumps(schema), encoding="utf-8")
        cmd += ["--json-schema", str(schema_file)]
    if chosen_model:
        cmd += ["--model", chosen_model]
    if effort:
        cmd += ["--effort", effort]
    started = time.time()
    try:
        r = subprocess.run(
            cmd, cwd=copy, capture_output=True, text=True,
            encoding="utf-8", errors="replace",
            stdin=subprocess.DEVNULL, timeout=(TIMEOUT_MIN + 5) * 60
        )
    except subprocess.TimeoutExpired:
        return {"status": "ERROR", "error": f"agy took over {TIMEOUT_MIN + 5} minutes"}
    try:
        out = json.loads(r.stdout)
    except ValueError:
        out = {"status": "ERROR", "error": (r.stdout or r.stderr or "")[-2000:]}
    denied = [l for l in (r.stderr or "").splitlines() if "auto-denied" in l or "permission" in l.lower()]
    out["denied"] = denied[:10]
    out["seconds"] = round(time.time() - started)
    if chosen_model:
        out["model_requested"] = chosen_model
    return out


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9-]+", "-", name.lower()).strip("-")[:40] or "task"


def review(a) -> int:
    ensure_git_repo()
    brief = Path(a.brief).read_text(encoding="utf-8")
    copy = make_copy("agy-wf-review-")
    try:
        before = state(copy)
        rules = REVIEW_RULES.replace("{since}", a.since or "HEAD")
        if a.no_tests:
            rules += "\nDon't run the tests: read only."
        out = run_agy(copy, brief + "\n\n" + rules, REVIEW_SCHEMA, a.model, a.effort)
        out["changed_its_copy"] = state(copy) != before
    finally:
        remove_copy(copy)
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / f"review-{time.strftime('%Y%m%d-%H%M%S')}.json"
    path.write_text(json.dumps(out, indent=2), encoding="utf-8")
    result = out.get("structured_output") or {}
    print(f"agy review: {out.get('status')} in {out.get('seconds')} s; full result: {path}")
    if out.get("error"):
        print("error:", out["error"])
    if out.get("changed_its_copy"):
        print("note: agy changed files in its copy despite read-only brief (your folder is untouched)")
    if out.get("denied"):
        print("denied:", *out["denied"], sep="\n  ")
    print(f"verdict: {result.get('verdict', '?')}  tests: {result.get('tests', '-')}")
    for f in result.get("findings", []):
        print(f"- [{f.get('severity')}/{f.get('confidence')}] {f.get('file')}:{f.get('line', '?')} {f.get('summary')}")
        print(f"    fails: {f.get('how_it_fails')}")
        if f.get("fix"):
            print(f"    fix: {f.get('fix')}")
    for c in result.get("checked_and_fine", []):
        print(f"  ok: {c}")
    if not result and out.get("response"):
        print(out["response"][:4000])
    return 0 if out.get("status") == "SUCCESS" else 1


def task(a) -> int:
    ensure_git_repo()
    name = slug(a.name)
    branch, copy = f"agy/{name}", Path(tempfile.gettempdir()) / f"agy-wf-task-{name}"
    if copy.exists():
        sys.exit(f"{copy} exists: finish it with `bring` or `clean --name {name}` first.")
    copy = make_copy(copy.name, branch)
    git("add", "-A", cwd=copy)
    git("-c", "user.name=agy-bridge", "-c", "user.email=agy-bridge@localhost",
        "commit", "-q", "--allow-empty", "-m", "snapshot: working folder at task start", cwd=copy)
    out = run_agy(copy, Path(a.brief).read_text(encoding="utf-8") + "\n\n" + TASK_RULES, None, a.model, a.effort)
    git("add", "-A", cwd=copy)
    patch = git("diff", "--cached", "HEAD", "--binary", cwd=copy).stdout
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / f"task-{name}.patch").write_text(patch, encoding="utf-8")
    (OUT / f"task-{name}.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
    stat = git("diff", "--cached", "HEAD", "--stat", cwd=copy).stdout
    print(f"agy task '{name}': {out.get('status')} in {out.get('seconds')} s")
    print(f"copy: {copy} (branch {branch}); patch: {OUT / f'task-{name}.patch'}")
    if out.get("denied"):
        print("denied:", *out["denied"], sep="\n  ")
    print(stat or "(no changes)")
    print((out.get("response") or out.get("error") or "")[:4000])
    return 0 if out.get("status") == "SUCCESS" else 1


def bring(a) -> int:
    ensure_git_repo()
    patch = OUT / f"task-{slug(a.name)}.patch"
    if not patch.exists() or not patch.read_text(encoding="utf-8").strip():
        sys.exit(f"no patch at {patch}")
    check = git("apply", "--check", "--whitespace=nowarn", str(patch), check=False)
    if check.returncode:
        sys.exit(f"the patch doesn't apply cleanly to your folder now:\n{check.stderr}")
    git("apply", "--whitespace=nowarn", str(patch))
    print(f"applied {patch.name} to {ROOT} (uncommitted). Run `clean --name {a.name}` after verifying.")
    return 0


def clean(a) -> int:
    pattern = f"agy-wf-task-{slug(a.name)}" if a.name else "agy-wf-*"
    for path in Path(tempfile.gettempdir()).glob(pattern):
        if path.is_dir() and (path / ".git").exists():
            remove_copy(path)
            print(f"removed {path}")
    return 0


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description=__doc__.strip().splitlines()[0])
    sub = p.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("review")
    r.add_argument("--brief", required=True)
    r.add_argument("--since")
    r.add_argument("--model")
    r.add_argument("--effort", choices=["low", "medium", "high"])
    r.add_argument("--no-tests", action="store_true")
    t = sub.add_parser("task")
    t.add_argument("--brief", required=True)
    t.add_argument("--name", required=True)
    t.add_argument("--model")
    t.add_argument("--effort", choices=["low", "medium", "high"])
    b = sub.add_parser("bring")
    b.add_argument("--name", required=True)
    c = sub.add_parser("clean")
    c.add_argument("--name")
    a = p.parse_args()
    return {"review": review, "task": task, "bring": bring, "clean": clean}[a.cmd](a)


if __name__ == "__main__":
    raise SystemExit(main())
