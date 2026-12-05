# Findings

This review examined the Poetic framework repository (revision `9918545`, branch
`main`) across all thirteen checklist dimensions. Three dimensions (PERF, UX, OPS)
and part of a fourth (DATA) turned up no defects worth a numbered finding — each is
recorded below with its strengths and an explicit "no findings" note rather than
being silently omitted.

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 1 |
| Medium | 4 |
| Low | 9 |

## Architecture and design (ARCH)

**Strengths:** the parsing/rendering/orchestration layering is real and consistently
followed — `src/tools/poem-parser.js` and `src/tools/render-core.js` have no
filesystem dependency at all, and `src/browser/render.js:28-35` requires those same
modules directly rather than re-implementing them, so the browser-safe renderer
cannot drift from the Node-side one the way a parallel reimplementation could.
`test/browser-render.test.js`, `test/browser-render-aggregate.test.js`, and
`test/browser-render-errors.test.js` exercise that seam end-to-end through the real
entry point, not just each side in isolation. No circular dependencies were found;
`src/tools/needs-rebuild.js`'s manifest-based staleness logic is a well-isolated,
heavily-tested module (99.14% line coverage).

### F-ARCH-01 — `PoemParser` is a single ~1,600-line class with no internal sub-module boundaries · **Low**

**Evidence:** `src/tools/poem-parser.js`'s `PoemParser` class spans roughly lines
50–1649 (~40 methods) in a 1,652-line file — the largest, most complex single unit
in the codebase. Header, version, audio, postscript, and analysis parsing all live
as methods on one class, unlike `poem-markup.js`/`poem-metadata.js`/
`poem-variables.js`, which already exist as standalone sibling helpers.

**Impact:** any future `.poem` format addition touches this one class, with no
sub-module boundary to contain the blast radius of a change to, say, just
postscript parsing. The class is cohesive (everything is parsing-related) and
well-tested (94.91% line / 91.4% branch coverage), so this is a maintainability
concern, not a correctness risk today.

**Direction:** extract cohesive method clusters into standalone collaborator
modules the class delegates to, following the existing `poem-markup.js` pattern.
Addressed by R-10.

### F-ARCH-02 — `refCache`'s invalidation rule is explained only at its call sites, not at its declaration · **Low**

**Evidence:** `src/tools/poem-render.js`'s module-level `refCache` (a `Map` living
for the process's whole lifetime) is correctly cleared via `clearRefCache()` in
`src/tools/serve-static.js` and `src/tools/build-poems.js`, each with an explanatory
comment at the call site — but no comment at the cache's own declaration points
back to either.

**Impact:** a future caller that introduces a new long-lived process using this
cache has no signpost at the declaration telling it to call `clearRefCache()`,
which would silently reintroduce stale-`$ref` bugs.

**Direction:** add a short comment at the declaration cross-referencing the two
existing clearing call sites. Addressed by R-09.

### F-ARCH-03 — Config and secrets handling is split across two files with no stated seam · **Low**

**Evidence:** `src/tools/poetic-config.js` owns general site config, while
`src/tools/sync-blogger.js`'s `resolveConfig()` (line ~94) independently re-derives
its own Blogger-specific defaults and secret-resolution logic (env vars merged with
`.blogger-credentials.json`, file-permission check at lines 126-133).

**Impact:** not a bug today, but a third secret-bearing feature would have to
rediscover this split by reading both files rather than finding it documented in
either.

**Direction:** a one-line comment in each file noting the seam. Addressed by R-09.

## Code quality and maintainability (CODE)

**Strengths:** `npm run lint` passes with zero errors or warnings; the flat
`eslint.config.js` documents the rationale for every relaxed rule. Zero
TODO/FIXME/HACK markers across `src/` and `scripts/` — consistent with this
project's own policy of routing deferred work to GitHub issues rather than code
comments. Error handling is mostly deliberate: several bare `catch {}` blocks carry
explanatory comments (e.g. `src/tools/sync-blogger.js:143-145`).

### F-CODE-01 — `listAccessibleBlogs` swallows network/timeout errors as a false "zero blogs" result · **Medium**

**Evidence:** `src/tools/sync-blogger.js:462-476`'s `listAccessibleBlogs()` wraps
its `fetch` + `response.json()` call in `try { ... } catch { return { recognised:
true, blogs: [] }; }`, with no logging of the caught error — unlike the
differentiated 403/non-ok branches immediately above it at lines 468-469.

**Impact:** this helper exists only to sharpen a 403 failure diagnosis
(`explainBloggerFailure`). A genuine network/timeout failure during the diagnosis
probe itself produces output identical to "the account administers zero blogs,"
misleading an operator debugging a real Blogger sync failure.

**Direction:** log `err.message` before returning the fallback. Addressed by R-02.

## Security (SEC)

**Strengths:** a full `git log --all` search found no committed secrets anywhere in
history — only test fixtures with obviously-fake values
(`test/fixtures/blogger-credentials.json`: `fixture-client-id` etc.) and identifier
names. The Blogger OAuth helper binds its loopback server to `127.0.0.1` only
(`src/tools/blogger-auth.js:406`), uses PKCE (S256), and verifies the CSRF `state`
before acting on an authorization code (lines 368-374); the refresh token is
explicitly redacted wherever it would otherwise be echoed
(`blogger-auth.js:613`: `BLOGGER_REFRESH_TOKEN = <redacted>`). Outbound API calls
carry a per-request timeout and a single bounded retry
(`src/tools/sync-blogger.js:390-410`). `SECURITY.md` gives a concrete, usable
private-disclosure route and is candid about the single-maintainer limitation.
CodeQL and Gitleaks both run on every PR/push.

### F-SEC-01 — The poem-body raw-HTML trust boundary is implicit, never stated as a single security claim · **Low**

**Evidence:** `src/tools/poem-markup.js`'s `convertMarkup()` deliberately passes
raw `<`/`>` through unescaped in poem-body content, in contrast to
`src/tools/render-core.js`'s `renderTitleMarkup()`, whose own doc comment calls
itself a "Security keystone" that escapes `&`, `<`, `>` before any tag is emitted,
"Unlike the body renderer." `docs/POEM-SYNTAX.md` (around lines 427 and 1013)
documents raw HTML as an intended poem-body capability.

**Impact:** this is a reasonable design — poem authors are the trusted site
publisher in this framework's model, not an untrusted public submitter — so no code
change is warranted. But the trust boundary ("poem body executes as trusted
HTML/JS; the author is the site owner") is only inferable by cross-reading two
files' comments against each other; it is never stated as a single explicit
security claim a reader could check against.

**Direction:** add one explicit sentence to `docs/POEM-SYNTAX.md` or
`SECURITY.md` stating the trust boundary plainly. Addressed by R-06.

## Testing and quality assurance (TEST)

**Strengths:** `npm test` passed **890/894** (4 skipped — vim not installed in this
environment — 0 failed) in roughly 58 seconds. `npm run coverage` (c8) reports
**90.8% lines / 85.59% branches / 97.99% functions**, all exceeding the configured
gate (80/79/88). The two riskiest modules named by the checklist are both
thoroughly covered: `needs-rebuild.js` at 99.14% lines / 98.3% branches,
`poem-parser.js` at 94.91% lines / 91.4% branches. Extensive golden/round-trip
coverage exists for the `.poem` ↔ YAML converter, including idempotency checks
("is stable under a second round-trip"). The Blogger-facing tests
(`test/sync-blogger.test.js`, `test/blogger-auth.test.js`) mock `global.fetch`
entirely — no real network calls despite that code talking to a live API in
production.

### F-TEST-01 — A quadratic-slowdown regression guard is flaky under coverage instrumentation · **Medium**

**Evidence:** `test/poem-markup.test.js` (around lines 55-72), "convertMarkup
restores a large number of escapes without quadratic slowdown," asserts an absolute
wall-clock budget (`elapsed < 2000` ms via `Date.now()`), guarding a real past
regression (TD26071502). Under `npm run coverage` in this review, it failed:
`AssertionError: expected well under 2000ms, took 3179ms`; the identical test
passes under plain `npm test`.

**Impact:** flaky on any slower or more loaded runner (c8 instrumentation, a busy
CI box), and a real quadratic-slowdown regression becomes indistinguishable from
"the environment was slow."

**Direction:** replace the absolute budget with a scaling assertion (compare
elapsed time at N vs. 2N input size and assert the ratio stays sub-quadratic)
rather than a hard-coded ceiling. Addressed by R-03.

### F-TEST-02 — The test suite leaks a stray generated page into the tracked `public/` directory · **Low**

**Evidence:** `public/a-poem-with-everything/index.html` appears as untracked after
running `npm test` / `npm run coverage` (confirmed via `git status --short` before
and after a clean run), unlike the rest of the suite, which writes to
`test/fixtures`/`test/golden` or a temp directory.

**Impact:** noisy `git status` after every local test run, and a risk of
accidentally committing a generated artefact.

**Direction:** locate the writer (likely exercising `build-all-poems.js`'s or
`poem-render.js`'s page-render path) and redirect it to `os.tmpdir()` or a
test-scoped fixture directory. Addressed by R-08.

## Dependencies and supply chain (DEPS)

**Strengths:** the direct dependency set is small and each entry is justified
(`js-beautify`, `js-yaml`, `markdown-it`, `pug`, all actively maintained, current
major versions). Dependabot is configured for both npm and GitHub Actions on a
weekly schedule and is demonstrably not stale — only two PRs open (#354, #353),
both opened the day before this review, both green and merely awaiting the
required-review gate; recent Dependabot PRs merge within days of opening.
`npm run check:licenses` passes (77 production packages, all on the allow-list).
`package-lock.json` is committed and consistent (`lockfileVersion: 3`); `npm
outdated` shows nothing behind on a major version.

### F-DEPS-01 — `js-beautify`'s transitive `glob`/`minimatch` pull in two moderate `npm audit` advisories · **Medium**

**Evidence:** `npm audit --omit=dev` reports 4 moderate advisories (6 including
devDependencies) reachable via the production dependency `js-beautify@2.0.3`, which
pulls `glob@13.0.6` directly and `editorconfig@3.0.2 → minimatch@10.2.6`, both
inside the vulnerable ranges for GHSA-3g3m-2fjr-6pw4 (glob AbortSignal cancellation
bypass) and GHSA-g3hv-75wg-m249 (minimatch globparts DoS).

**Impact:** `js-beautify` is invoked only at build time
(`src/tools/build-poems.js:177`, `src/tools/build-all-poems.js:27`) against this
repository's own already-built, trusted HTML — not untrusted input over a network
boundary — so practical exploitability is low. `npm audit`'s own suggested fix
(downgrade to `1.14.9`) would be a breaking regression, not a real remedy.

**Direction:** track upstream `js-beautify`/`editorconfig` releases that bump their
own `glob`/`minimatch` majors past the vulnerable range. Addressed by R-04.

## Tooling and developer experience (TOOL)

**Strengths:** the clone-to-running path works exactly as README documents, with
zero deviation observed (`npm install` → `npm run build` → `npm run check:build` →
`npm start` → HTTP 200 on `localhost:8080` → `npm run stop`). `eslint.config.js` and
`.editorconfig` are both committed and unusually well-commented, including
per-glob override rationale (e.g. why trailing-whitespace trimming is disabled for
`.poem`/`.md` files).

### F-TOOL-01 — No `.nvmrc` despite `engine-strict` + `engines.node`, so version drift fails opaquely · **Low**

**Evidence:** `package.json` declares `"engines": { "node": ">=22" }` and `.npmrc`
sets `engine-strict=true`, but no `.nvmrc`/`.node-version` exists.
`scripts/setup-linux.sh` exists specifically to work around WSL/Linux picking up
the wrong Node via `nvm` — version drift is a known pain point, only half-solved.

**Impact:** a contributor without `nvm` pre-configured to a Node ≥22 default gets an
opaque `engine-strict` install failure with no single file naming the required
version.

**Direction:** add a `.nvmrc` containing `22`, and have `setup-linux.sh` read it via
`nvm use` with that explicit version. Addressed by R-07.

### F-TOOL-02 — `npm run stop:win` is untested, undocumented, and the only Windows-specific script · **Low**

**Evidence:** `package.json`'s `stop:win` script (a `netstat`/`taskkill` one-liner)
has no CI coverage and no explanatory comment or doc note.

**Impact:** silent bit-rot risk for Windows users relying on it.

**Direction:** a one-line comment or README note on its purpose, or remove it if
unused. Addressed by R-09.

## CI/CD and release engineering (CI)

**Strengths:** CI is demonstrably green in practice — `gh run list --limit 20`
shows an unbroken run of successes across recent Dependabot and scheduled jobs.
Workflow files are exceptionally well-documented with design-rationale comments
(e.g. `secret-scan.yml` explains choosing the raw Gitleaks binary over the
license-gated Action wrapper; `shellcheck.yml` explains its shebang-based script
discovery). The release process matches AGENTS.md exactly: `release.yml`'s
`changelog-check` gates on a matching `## [X.Y.Z]` heading only when `package.json`'s
version actually changes, and tagging is idempotent. `CHANGELOG.md` follows Keep a
Changelog format consistently.

### F-CI-01 — Shellcheck and secret-scan (Gitleaks) still aren't required status checks · **Low**

**Evidence:** neither `.github/workflows/shellcheck.yml` nor
`.github/workflows/secret-scan.yml` appears in `.github/required-checks.txt`, which
both workflows' own comments confirm is deliberate ("landing this job non-required
first lets the owner decide separately").

**Impact:** a shellcheck or Gitleaks regression is visible in the PR checks list but
does not block merge — a modest gap against the security posture `SECURITY.md`
otherwise describes, though explicitly staged rather than an oversight.

**Direction:** once each gate has a track record, the owner promotes both via a
ruleset change. Addressed by R-11 (owner decision).

## Performance and scalability (PERF)

**No findings.** The build pipeline is incremental and scales linearly: each poem
is processed independently with an mtime-based staleness check
(`src/tools/build-poems.js`), and the aggregate builders
(`src/tools/build-all-poems.js:415-453`, `determineAggregateBuildPlan`) use a
sidecar manifest to short-circuit re-parsing YAML when nothing has changed, backed
by a shared parse cache (`yamlCache`) so no poem's YAML is parsed more than once per
build. No quadratic loops were found in the build or render path.

## Usability and accessibility (UX)

**No findings.** `src/templates/poem-page.pug` declares `lang="en"`, uses semantic
`<nav>`/`<main>` landmarks, and a proper viewport meta tag.
`src/templates/_poem-content.pug` uses `aria-expanded`/`aria-controls`/
`aria-pressed` on every interactive toggle and an `.sr-only` label for the
postscript "see more" control. `npm run a11y` is a genuine axe-core check
(`src/tools/a11y-check.js`), wired into CI non-blockingly; run in this review's
environment (no Chrome available), it printed a clear diagnostic message and exited
0 — a designed, honest skip, not a silent false pass. Every sampled CLI tool has a
proper `--help`/`-h` and meaningful non-zero exit codes on failure.

## Documentation (DOC)

**Strengths:** `docs/RENDERER-BROWSER.md`'s documented signatures, defaults, and
error codes for `renderPoem`/`renderPoemPage` match `src/browser/render.js` and
`src/browser/render-errors.js` exactly. `docs/YAML-SCHEMA.md` matches real build
output field-for-field, including subtle details like directives being
un-de-duplicated while labels are de-duplicated. `docs/POEM-SYNTAX.md`,
`poem-syntax.ebnf`, and the framework's example `.poem` file are mutually
consistent, with the EBNF cross-referencing POEM-SYNTAX.md's prose by section
number. `docs/TECH-DEBT-REGISTER.md`'s documented frozen-archive format matches all
94 files actually in `tech-debt/`.

### F-DOC-01 — A top-of-file comment in `build-all-poems.js` uses historical "Changes vs." language · **Medium**

**Evidence:** `src/tools/build-all-poems.js:6-9`:

```
 * Changes vs. v0.1:
 *   - Renders poem fragments in-memory via poem-render (no longer reads <slug>.html files).
 *   - Adds <script src="poetic.js" defer> to all-poems.html (shared Audiomack loader).
 *   - Index links now point to <slug>/ (clean URL) instead of <slug>.html.
```

**Impact:** AGENTS.md's documentation principles (the shared Pullwright fragment)
explicitly bind all docs to as-built language — no "previously"/"now uses"/"no
longer" phrasing — because git log already records history and such comments drift
into misleading territory as the code evolves further. This is exactly that
pattern, and the comparison point ("v0.1") is unresolvable from anything in the
current codebase. Practical impact is limited (a dev-facing file comment, not a
published doc), but it is a direct violation of an explicit, binding project rule.

**Direction:** replace with a plain as-built description of current behaviour.
Addressed by R-05.

## Governance and project health (GOV)

**Strengths:** the dual-licensing split is coherent and well-explained — `LICENCE`
(MIT) covers the build pipeline/templates/tooling only, while `LICENCE-POEMS.md`
is explicit that poem content is a separate creative work (CC BY-NC-ND 4.0 by
default), and README's Quick Start tells a new user to fill in the placeholder
before publishing. `SECURITY.md` is substantive, not boilerplate, and candidly
discloses the single-maintainer/no-succession-plan structure (consistent with
AGENTS.md — this is known, disclosed project policy, not a hidden gap, and is not
re-reported here as a new finding). Open issue/PR hygiene is otherwise clean: only
two open PRs (routine Dependabot bumps), and open issues outside the pattern below
are small and actively triaged. Sampling two prior review cycles' README verdicts
shows recommendations genuinely do get acted on — e.g. the 2026-10-27 review's R-10
(enable secret-scanning) shipped as PR #308 the very next day.

### F-GOV-01 — The pipeline's void-corroboration guard cannot accept independently-corroborated completion · **High**

**Evidence:** every project-review cycle whose recommendation is later completed by
a channel that cannot textually cite a review item — a Dependabot PR being the
clearest case — produces a recurring batch of "repeated void-refusal" escalation
issues. Issues #340–#349 (opened 2026-11-20, all against
`reviews/project-review-2026-10-27`) are a current example: issue #340 shows the
guard refusing to close `review-2026-10-27-R-01` because "no pull request or commit
the guard can read ever references this item," even though the underlying work
(the `markdown-it` security bump via Dependabot PR #291, tracked by issue #297) was
independently verifiable as done. This is distinct from issue #281 (closed
2026-09-30 via PR #282), which fixed the different, narrower problem of
`03-recommendations.md` carrying no done-marker for human/agent PRs that *do* cite
a review item — that fix works (see `reviews/project-review-2026-10-27/03-
recommendations.md`'s `## R-10`, which resolved cleanly via its `Issue: #306` cross-
reference and PR #308) but does not help when the remediating change is generated
by a channel, like Dependabot, that has no mechanism to cite a review item at all.
The historical pattern (#314–#320 from the 2026-09-21 cycle) took 11 days of the
sole maintainer's attention to clear.

**Impact:** this is an unbounded, recurring cost on the pipeline's single
maintainer, every cycle a recommendation happens to overlap with an automated
fix — pure busywork re-litigating "is this actually done," which it already is.
This compounds the project's already-disclosed single-maintainer bottleneck with
avoidable repeated escalations. The fix lives in the Pullwright pipeline's own
verification logic, outside this repository's code — this finding is rated on the
harm the pattern causes to this project's maintenance capacity, not on whether the
fix is implementable here.

**Direction:** let the corroboration guard accept a closed tracking issue (filed by
a prior review, referenced in the recommendation's own `Issue: #NNN` column) whose
closing PR/commit independently satisfies the recommendation's *Intended end
state*, without requiring that closing PR to also cite the review-item ID string.
Addressed by R-01 (owner decision; external to this repository).

### F-GOV-02 — The issue template gives no pointer to the tech-debt filing convention · **Low**

**Evidence:** `.github/ISSUE_TEMPLATE/` contains only one generic `default.md`
(bug-or-feature catch-all); nothing in it mentions the `pw::type:tech-debt` label
or the dedup-search convention AGENTS.md documents.

**Impact:** minor — the convention is documented elsewhere (AGENTS.md), and
`SECURITY.md` already correctly redirects security reports to private advisories —
but the template itself doesn't point a contributor filing tech debt at the right
process.

**Direction:** add one line to `default.md`. Addressed by R-09.

## Observability and operations (OPS)

**No findings.** Logging throughout the build and sync tools is plain
`console.log`/`console.warn`/`console.error`, proportionate to a CLI build tool (no
secrets ever logged — the refresh token is explicitly redacted in
`blogger-auth.js:613`). `src/tools/sync-blogger.js`'s outbound HTTP calls to the
Blogger/OAuth APIs carry a 30-second per-request timeout and a single bounded retry
on 429/5xx or network rejection (`fetchWithRetry`, lines 390-422), correctly opting
a non-idempotent `createPost` out of the rejection-retry to avoid double-creating a
live post. `docs/BLOGGER.md`'s "Troubleshooting" section functions as the runbook
for publish failures, and `src/tools/sync-blogger.js`'s `explainBloggerFailure`
turns raw API errors into specific, actionable advice rather than passing through
Google's anonymous error text.

## Data handling and privacy (DATA)

**No findings.** The only sensitive data this project handles is the OAuth
credential set for Blogger sync (client ID/secret, refresh token), which is kept
out of the repository (`.gitignore` covers `.blogger-credentials.json` and its
temp-write variants) and never logged. `resolveConfig()` in
`src/tools/sync-blogger.js:126-133` warns if the credentials file is group/other
readable. Test fixtures containing credential-shaped data
(`test/fixtures/blogger-credentials.json`) hold obviously-fake placeholder values.
Poem authorship/date metadata is the only personal-ish data otherwise present and
is both intentionally public (it is the published content) and author-supplied.
