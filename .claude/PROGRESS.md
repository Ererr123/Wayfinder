# Wayfinder Overnight Progress Log

Branch: `overnight/wayfinder-v2` (never pushed; `main` untouched).

Each completed milestone commit is appended by `release` below.

---

## Baseline (2026-12-29, pre-run)
- Multi-agent team configured in `.claude/agents/` (`pm`, `architect`, `astro-data`, `renderer`, `ui`, `qa`, `reviewer`, `release`).
- Helium/Antigravity offload bridge configured in `.claude/skills/antigravity/`.
- Known baseline bugs audited and documented in `CLAUDE.md`.
- Ready for first overnight cycle (`M1`).

## Needs your attention
- **Rotate the Mapillary client token.** It was in `src/js/config.js`, which is on `origin/main` of a PUBLIC GitHub repo. Deleting the file on this branch does not revoke it; it stays readable in git history until you revoke it in the Mapillary dashboard.
- `.claude/agents/astro-data.md` contains the `architect` definition (`name: architect`), so there is no `astro-data` agent. This run uses a general-purpose agent for that role. Agent files were left unchanged.

## Run log
- Pre-existing uncommitted work on `main` (LMT time, precession, sky dome) was snapshotted unmodified as its own `wip:` commit before any changes.
