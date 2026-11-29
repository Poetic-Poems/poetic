# Summary

## What this project is

Poetic is a Node.js framework (not a poem collection) for authoring poems in a
plain-text `.poem` format and building them into a static HTML site. The pipeline
is `.poem` → YAML (`src/tools/poem-to-yaml.js`) → HTML via Pug templates
(`src/templates/`), with aggregate `index.html`/`all-poems.html` generation, a
local dev server, and an optional sync to a Blogger blog via OAuth
(`src/tools/sync-blogger.js`, `src/tools/blogger-auth.js`). A separate,
filesystem-free browser-safe renderer (`src/browser/render.js`) exposes the same
rendering logic for live-preview use cases outside Node.

The audience is poem authors who want a plain-text authoring workflow and a
GitHub Pages or Blogger publishing target; "consumer" repositories pull this
framework's own files in via `scripts/sync-framework.sh` and track a
`.poetic-version` pin. The codebase is modest (~89 JS files under `src/tools/`,
~2,980 lines across the half-dozen largest build/sync scripts alone) and mature:
version 6.5.0, an active CHANGELOG back through many releases, a large frozen
tech-debt archive (94 resolved items under `tech-debt/`), and — unusually for a
project this size — a fully worked-out multi-agent development process
documented in `AGENTS.md`, under a single human maintainer operating with
disclosed self-review.

## Overall assessment

This is a well-engineered, carefully maintained codebase. The build pipeline is
genuinely incremental (mtime- and manifest-based staleness checks, a shared YAML
parse cache) and shows no algorithmic red flags. The test suite is extensive and
disciplined — 890 passing tests, coverage well above the project's own configured
gate, real round-trip/idempotency testing of the riskiest logic (the `.poem`
parser and converter), and no real network calls in the tests that touch a live
third-party API. Security posture is solid for the project's actual threat model:
no secrets anywhere in git history, a correctly scoped OAuth flow, CodeQL and
Gitleaks both running on every PR, and thoughtful, specific failure diagnostics in
the Blogger sync path. Documentation is unusually accurate — every cross-check
between a doc and the code or grammar it describes (the browser-renderer API, the
YAML schema, the `.poem` EBNF grammar, the tech-debt archive format) matched
exactly.

The one finding rated above Medium (F-GOV-01) is not a defect in this
repository's code at all: it is a structural gap in the external Pullwright
pipeline's own completion-verification logic, which cannot accept a
recommendation as done when the remediating change — most often an automated
Dependabot PR — has no way to textually cite the review item it satisfies. This
produces a real, recurring cost on the project's single maintainer every time it
triggers, but the fix is outside this repository's own change surface. Everything
else found is Medium or Low: a handful of small, independent code and
documentation gaps, none blocking, all with concrete, bounded fixes.

## Headline strengths

- The build pipeline is incremental and scales linearly with poem count, with a
  shared YAML parse cache and sidecar manifest avoiding repeated work on an
  unchanged build.
- The browser-safe renderer is not a parallel reimplementation that could drift —
  it requires the same parsing/rendering modules the Node-side build uses, and
  that seam is exercised end-to-end by dedicated tests, not just unit-tested in
  isolation on each side.
- Test coverage (90.8%/85.59%/97.99% lines/branches/functions) clears the
  project's own configured gate, with the two riskiest modules (the `.poem`
  parser and the rebuild-staleness logic) both above 90% line coverage and
  genuine round-trip/idempotency tests on the parser/converter pair.
- Security fundamentals are strong for the actual threat model: zero secrets in
  full git history, a loopback-only OAuth flow with CSRF state verification and
  PKCE, and dual CodeQL/Gitleaks gates on every PR.
- Accessibility is a real, ongoing concern here, not an afterthought — semantic
  landmarks, ARIA attributes on every interactive toggle, and a genuine axe-core
  CI check with an honest, non-blocking skip when no Chrome binary is present.
- Documentation is accurate: every cross-check between a doc and the code/grammar
  it describes matched, with one narrow exception (F-DOC-01).

## Headline risks

- A structural gap in the external review pipeline's own verification logic
  produces a recurring, unbounded cost on the sole maintainer's time whenever a
  recommendation is completed by a channel (chiefly Dependabot) that cannot
  textually cite the review item it satisfies [F-GOV-01].
- A quadratic-slowdown regression test uses an absolute wall-clock budget and is
  measurably flaky under coverage instrumentation, undermining trust in exactly
  the guard meant to catch a real performance regression [F-TEST-01].
- A moderate-severity transitive dependency advisory (via `js-beautify`'s `glob`/
  `minimatch`) sits in the production dependency graph, though with low practical
  exploitability given its build-time-only, trusted-input usage [F-DEPS-01].
- A failure-diagnosis helper in the Blogger sync path silently conflates a
  network/timeout failure with a genuine "zero blogs" result, degrading exactly
  the diagnostic quality the surrounding code otherwise invests heavily in
  [F-CODE-01].
- One file comment violates this project's own explicit, binding as-built
  documentation rule, with low practical impact but direct policy non-compliance
  [F-DOC-01].

## Scope and method

This review was exhaustive over `src/tools/` (~89 files), `src/templates/`,
`src/browser/`, `scripts/`, and `.github/workflows/`, and representative-sampled
over `src/poems/` (the framework's own example/test poems), `tech-debt/` (94 frozen
archive items, sampled rather than read in full), and prior `reviews/` folders
(two sampled for the governance-dimension sanity check). All checklist dimensions
were covered; PERF, UX, OPS, and DATA turned up no findings and are recorded as
such explicitly in `02-findings.md` rather than omitted.

Automated checks run: `npm run lint` (eslint, clean), `npm test` (Node's built-in
runner, 890/894 passing), `npm run coverage` (c8, gate passed), `npm run
check:licenses` (passed), `npm audit` (full and production-only, surfaced
F-DEPS-01), `npm run a11y` (ran correctly, reported a clean, honest skip — no
Chrome binary was available in this review environment, which the check itself
detects and reports non-fatally), a full build (`npm run build`, succeeded, output
reverted afterward), and `gh` queries against issue/PR/workflow-run history. `npm
run a11y`'s actual axe-core assertions against rendered HTML could not be
exercised in this environment for lack of a Chrome/Chromium binary; this is a
limitation of the review environment, not a defect in the check, which is designed
to report exactly this condition and exit cleanly.

Four subagents each covered a disjoint subset of the thirteen checklist
dimensions in parallel (ARCH/CODE/TEST; SEC/DEPS; TOOL/CI/GOV; DOC), with the lead
agent covering PERF/UX/OPS/DATA directly and performing consolidation,
cross-dimension deduplication of tech-debt filings, and final write-up.
