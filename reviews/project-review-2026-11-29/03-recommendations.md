# Recommendations

Ordered by severity first, then by effort at equal severity (quick wins before
long campaigns). Every `Critical` and `High` finding is covered below; there is
exactly one `High` finding (F-GOV-01) and no `Critical` findings this cycle.

| ID | Recommendation | Severity | Effort | Addresses | Issue |
|---|---|---|---|---|---|
| R-01 | Let the void-corroboration guard accept independently-corroborated completion | High | Medium | F-GOV-01 | #355 |
| R-02 | Harden `listAccessibleBlogs` failure diagnosis | Medium | Small | F-CODE-01 | #356 |
| R-03 | De-flake the `convertMarkup` quadratic-slowdown regression test | Medium | Small | F-TEST-01 | #357 |
| R-04 | Track `js-beautify`'s transitive `glob`/`minimatch` advisories | Medium | Small | F-DEPS-01 | #358 |
| R-05 | Remove historical "Changes vs. v0.1" comment in `build-all-poems.js` | Medium | Small | F-DOC-01 | #359 |
| R-06 | Document the poem-body raw-HTML trust boundary explicitly | Low | Small | F-SEC-01 | #360 |
| R-07 | Pin the Node version via `.nvmrc` | Low | Small | F-TOOL-01 | #361 |
| R-08 | Fix the stray `public/` artefact leaked by the test suite | Low | Small | F-TEST-02 | #362 |
| R-09 | Small polish bundle (`refCache` comment, config/secrets seam note, `stop:win` doc note, issue-template pointer) | Low | Small | F-ARCH-02, F-ARCH-03, F-TOOL-02, F-GOV-02 | #363 |
| R-10 | Extract `PoemParser` method clusters into collaborator modules | Low | Medium | F-ARCH-01 | #364 |
| R-11 | Promote shellcheck and secret-scan to required status checks | Low | Small | F-CI-01 | #365 |

## R-01 — Let the void-corroboration guard accept independently-corroborated completion

**Severity:** High · **Effort:** Medium · **Addresses:** F-GOV-01 · **Issue:** #355

**Current state:** every review cycle whose recommendation happens to be completed
by a channel that cannot textually cite a review item ID — Dependabot above all —
produces a recurring batch of "repeated void-refusal" escalation issues
(#340-#349 is the current example), each costing the sole maintainer days of
attention to clear even though the underlying work is genuinely done.

## Default: let the guard accept a closed tracking issue's independently-verified closing PR as sufficient corroboration, without requiring that PR to also cite the review-item ID string

Owner decision: yes

**Intended end state:** a recommendation whose tracking issue (filed with the
`Issue: #NNN` / `Review: <report_dir> R-<NN>` cross-reference this pipeline's own
convention already produces) is closed by a PR/commit that independently satisfies
the recommendation's stated end state is accepted as corroborated, even when that
closing PR never mentions the review-item ID itself.

**Approach:** this is a change to the Pullwright pipeline's own verification logic
(the "void corroboration" guard), not to this repository's code — hence the owner
decision marker. No action is available to take within this repository beyond
what has already been filed (issue #355); it is surfaced here because the
recurring cost lands on this project's maintenance capacity.

## R-02 — Harden `listAccessibleBlogs` failure diagnosis

**Severity:** Medium · **Effort:** Small · **Addresses:** F-CODE-01 · **Issue:** #356

**Current state:** `src/tools/sync-blogger.js:462-476`'s `listAccessibleBlogs()`
swallows any `fetch`/`.json()` failure into the same `{ recognised: true, blogs: []
}` result as a genuine "account administers zero blogs," with no logging.

**Intended end state:** a network/timeout failure during the diagnosis probe is
distinguishable from a real zero-blogs result, at minimum via a logged
`err.message`.

**Approach:** add a `console.warn`/log statement in the `catch` block before
returning the fallback object. No change to the function's return shape is
required, so callers (`diagnoseBloggerFailure`) need no changes.

## R-03 — De-flake the `convertMarkup` quadratic-slowdown regression test

**Severity:** Medium · **Effort:** Small · **Addresses:** F-TEST-01 · **Issue:** #357

**Current state:** `test/poem-markup.test.js` asserts an absolute `elapsed < 2000`
ms wall-clock budget, which fails under `npm run coverage`'s instrumentation
overhead (observed: 3179ms) while passing under plain `npm test`.

**Intended end state:** the regression guard catches a real O(N²) reintroduction
without being sensitive to runner load or instrumentation overhead.

**Approach:** measure elapsed time at two input sizes (N and 2N) and assert the
ratio stays sub-quadratic (e.g. well under 4×), rather than a fixed millisecond
ceiling. Keep the existing large-N case as a smoke test if useful, but make the
pass/fail condition relative, not absolute.

## R-04 — Track `js-beautify`'s transitive `glob`/`minimatch` advisories

**Severity:** Medium · **Effort:** Small · **Addresses:** F-DEPS-01 · **Issue:** #358

**Current state:** `npm audit --omit=dev` reports 4 moderate advisories reachable
via `js-beautify@2.0.3`'s transitive `glob`/`minimatch` dependencies, used only at
build time against this repository's own trusted, already-built HTML.

**Intended end state:** the advisories are tracked and will be picked up
automatically once `js-beautify`/`editorconfig` release versions that bump past the
vulnerable `glob`/`minimatch` ranges — no urgent action is needed given the
build-time-only, trusted-input usage.

**Approach:** no immediate code change; the filed issue (#358) is the tracking
mechanism. Revisit if `npm audit` upgrades the severity or a reachable attack path
emerges (e.g. if `js-beautify` is ever pointed at untrusted input).

## R-05 — Remove historical "Changes vs. v0.1" comment in `build-all-poems.js`

**Severity:** Medium · **Effort:** Small · **Addresses:** F-DOC-01 · **Issue:** #359

**Current state:** `src/tools/build-all-poems.js:6-9` describes its own behaviour
in terms of what changed relative to an unresolvable "v0.1" baseline, violating
AGENTS.md's as-built documentation principle.

**Intended end state:** the comment states current behaviour plainly, with no
"changes vs."/"no longer"/"now" framing.

**Approach:** replace the three bullet points with a single as-built description,
e.g. "Renders poem fragments in-memory via poem-render; all-poems.html loads
poetic.js for the shared Audiomack loader; index links use clean `<slug>/` URLs."

## R-06 — Document the poem-body raw-HTML trust boundary explicitly

**Severity:** Low · **Effort:** Small · **Addresses:** F-SEC-01 · **Issue:** #360

**Current state:** poem-body content is deliberately rendered as raw, unescaped
HTML (unlike titles, which are escape-first), but the trust boundary behind that
choice — the poem author is the trusted site publisher, not an untrusted
contributor — is only inferable by cross-reading `render-core.js`'s and
`poem-markup.js`'s comments against each other.

**Intended end state:** `docs/POEM-SYNTAX.md` or `SECURITY.md` states the trust
boundary as a single explicit sentence.

**Approach:** add one sentence near the existing raw-HTML documentation in
`docs/POEM-SYNTAX.md` (around line 427): a `.poem` file's body renders as trusted
HTML/JS verbatim; the author is assumed to be the site's own publisher.

## R-07 — Pin the Node version via `.nvmrc`

**Severity:** Low · **Effort:** Small · **Addresses:** F-TOOL-01 · **Issue:** #361

**Current state:** `package.json` requires Node ≥22 with `engine-strict` on, but no
file names a single version for `nvm`/`fnm`/CI to read.

**Intended end state:** `.nvmrc` (or `.node-version`) exists at the repo root, and
`scripts/setup-linux.sh` uses it explicitly rather than relying on whichever
version `nvm` already defaults to.

**Approach:** add `.nvmrc` containing `22`; update `scripts/setup-linux.sh` to `nvm
use "$(cat .nvmrc)"` (or equivalent) instead of an ambient `nvm use`/default.

## R-08 — Fix the stray `public/` artefact leaked by the test suite

**Severity:** Low · **Effort:** Small · **Addresses:** F-TEST-02 · **Issue:** #362

**Current state:** `npm test`/`npm run coverage` leaves
`public/a-poem-with-everything/index.html` untracked in the working tree
afterward.

**Intended end state:** the test suite's working tree is unchanged by a run
(`git status --short` empty before and after).

**Approach:** find the test writing through the real `build-all-poems.js`/
`poem-render.js` page-render path into `public/` and redirect its output to
`os.tmpdir()` or a `test/fixtures`-style sandbox, matching the rest of the suite's
convention.

## R-09 — Small polish bundle

**Severity:** Low · **Effort:** Small · **Addresses:** F-ARCH-02, F-ARCH-03,
F-TOOL-02, F-GOV-02 · **Issue:** #363

**Current state:** four small, independent documentation/comment gaps, each a
one-line addition with no behaviour change:
1. `refCache`'s invalidation rule is explained only at its call sites, not at its
   declaration.
2. Config/secrets handling is split across `poetic-config.js` and
   `sync-blogger.js`'s `resolveConfig()` with no comment noting the seam.
3. `npm run stop:win` is undocumented and untested from any CI job.
4. `.github/ISSUE_TEMPLATE/default.md` has no pointer to the tech-debt filing
   convention.

**Intended end state:** each of the four gaps above carries a one-line comment/doc
addition at the relevant location.

**Approach:** bundled because all four are trivial, independent, same-risk-profile
documentation additions — doing them as one small PR avoids four separate
one-line-diff review cycles for no added benefit from splitting them.

## R-10 — Extract `PoemParser` method clusters into collaborator modules

**Severity:** Low · **Effort:** Medium · **Addresses:** F-ARCH-01 · **Issue:** #364

**Current state:** `src/tools/poem-parser.js`'s `PoemParser` class is ~1,600 lines
and ~40 methods, covering header, version, audio, postscript, and analysis parsing
all as methods on one class.

**Intended end state:** cohesive method clusters (e.g. audio-param parsing,
postscript/analysis parsing) live in standalone modules the class delegates to,
mirroring the existing `poem-markup.js`/`poem-metadata.js`/`poem-variables.js`
pattern — with no change in parsing behaviour (verified by the existing round-trip
test suite staying green).

**Approach:** pick one cohesive cluster at a time (start with the smallest, e.g.
audio-param parsing) and extract it as its own module with its own focused tests,
repeating per cluster across follow-on PRs rather than one large rewrite — this
keeps each PR small and independently reviewable per AGENTS.md's branch-workflow
guidance.

## R-11 — Promote shellcheck and secret-scan to required status checks

**Severity:** Low · **Effort:** Small · **Addresses:** F-CI-01 · **Issue:** #365

**Current state:** `shellcheck.yml` and `secret-scan.yml` both run on every PR but
neither is in `.github/required-checks.txt` / the branch-protection ruleset, by
documented deliberate choice pending a track record.

## Default: add both to the ruleset and `.github/required-checks.txt` once each has run cleanly for a reasonable period

Owner decision: yes

**Intended end state:** a shellcheck or Gitleaks failure blocks merge like the
other required checks.

**Approach:** a ruleset change is an owner-only act (AGENTS.md: "no credential in
CI can write the ruleset") — the filed issue (#365) is the tracking mechanism for
the owner to action when ready; no repository code change is needed beyond
updating `.github/required-checks.txt` to match once the ruleset changes.
