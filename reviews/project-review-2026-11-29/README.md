# Project review — Poetic

**Date:** 2026-11-29 · **Reviewer:** the project-review skill · **Revision reviewed:** `9918545cd3ffe91db3cf555ccd578f59c2080064`

Poetic is a well-engineered, carefully maintained `.poem`-to-HTML build
framework: an incremental build pipeline with no algorithmic red flags, an
extensive and disciplined test suite that clears its own coverage gate, solid
security fundamentals for its actual threat model, and documentation that
checks out accurately against the code and grammar it describes. No Critical
findings and one High finding this cycle — and that High finding is a gap in
the external review pipeline's own verification logic, not in this
repository's code, that costs the project's sole maintainer recurring,
avoidable time; everything else is a short list of small, independently
fixable Medium and Low items.

## Contents

| Document | What it contains |
|---|---|
| [Summary](01-summary.md) | What the project is, its overall health, headline strengths/risks, and this review's scope and method. |
| [Findings](02-findings.md) | All 14 findings by dimension: 0 critical, 1 high, 4 medium, 9 low. |
| [Recommendations](03-recommendations.md) | 11 prioritised recommendations (R-01–R-11), each with its filed tracking issue. |
| [Improvement prompts](04-improvement-prompts.md) | One ready-to-use AI agent prompt per in-repository recommendation (9 prompts; R-01 and R-11 are owner-only decisions with no code prompt). |
| [Tech debt filed](https://github.com/Poetic-Poems/poetic/issues?q=label%3Apw%3A%3Atype%3Atech-debt+is%3Aissue+created%3A2026-11-29) | 11 new issues filed (#355–#365), one per recommendation above; no existing register item needed updating (all 94 frozen `tech-debt/` archive items were already `resolved`/`not-debt`). |
