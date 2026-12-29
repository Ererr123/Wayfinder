# Wayfinder 8-Agent Engineering Team (Claude Code + Helium/Antigravity)

Adapted from Coco's `.claude/agents/` pipeline and tailored for **Wayfinder** — a real-time 3D astronomical observatory / planetarium.

| Agent | Role | Model | Edit Scope |
|---|---|---|---|
| `pm` | Scoped, shippable milestones & objective acceptance criteria | `sonnet` | `.claude/tickets/*.md`, `.claude/BACKLOG.md` |
| `architect` | Coordinate math, data formats, shader/module contracts, disjoint file ownership & verification plan | `opus` | `.claude/designs/*.md` |
| `astro-data` | Offline HYG catalog builder, ephemeris (planets/moons/comets), DSOs, meteor showers, satellites, unit tests | `sonnet` | `scripts/data/**`, `src/data/generated/**`, `src/js/astro/**`, `src/js/data/**` |
| `renderer` | Three.js/WebGL2 scene, GLSL shaders (sky, Milky Way, stars, corona, comets, DSOs, landscape), post-processing | `sonnet` | `src/js/render/**`, `src/js/shaders/**`, `src/js/scene/**`, `src/js/main.js` |
| `ui` | Minimalist observatory UI/UX, typography, search/command palette, time scrubber, inspector drawer | `sonnet` | `index.html`, `src/Wayfinder.html`, `src/css/**`, `src/js/ui/**` |
| `qa` | Writes & runs math accuracy tests + headless Playwright WebGL screenshot/FPS/console tests; inspects renders | `sonnet` | `tests/**` |
| `reviewer` | Read-only audit: astronomical correctness, coordinate handedness, perf/GPU leaks, XSS, AND anti-slop art direction | `opus` | Read-only |
| `release` | Verifies green QA + reviewer `APPROVE`, commits ONLY scoped files to `overnight/*` (no `Co-Authored-By`, never pushes) | `sonnet` | Git stage/commit on `overnight/*` only |

Plus **external second engineer (`antigravity` / Helium via `agy_bridge.py`)** for:
- Independent cross-model code & math reviews (`.claude/skills/antigravity/agy_bridge.py review`)
- Offloading well-scoped, mechanical, or standalone tasks (`task` -> inspect patch -> `bring` -> test -> `clean`) to conserve Claude usage during long overnight runs.

## Pipeline Workflow

```text
BACKLOG.md
    │
    ▼
   pm  ──►  architect  ──┬─► astro-data  ──┐
  (.claude/tickets/)     ├─► renderer    ──┼─► qa (math + Playwright + screenshots)
  (.claude/designs/)     └─► ui          ──┘          │
                                                      ▼
                                               reviewer (opus)
                                                      │
                              ┌── REQUEST CHANGES ────┘ (fix loop, max 3 rounds)
                              ▼
                  agy_bridge review (optional Helium pass on big milestones)
                              │
                              ▼
                 release (scoped commit on overnight/wayfinder-v2, update PROGRESS.md)
                              │
                              └──► next backlog item (continuous overnight loop)
```

## Overnight Execution Rules

- Work strictly on branch `overnight/wayfinder-v2` (never commit directly to `main`, never push).
- One cohesive vertical slice per cycle: ship -> verify -> visually inspect screenshot -> commit -> advance.
- Offload mechanical, data-script, test-authoring, and second-opinion review tasks to Helium via `.claude/skills/antigravity/agy_bridge.py` to stretch Claude usage across the whole night.
- Never silently drop quality to check off a box: if a visual check or math test fails, fix it before committing.
- Stop cleanly if `.claude/STOP` exists, after exhausting high-impact work, or when a blocker genuinely requires the user.
