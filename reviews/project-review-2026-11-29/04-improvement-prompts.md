# Improvement prompts

One prompt per recommendation, in priority order (R-01 is listed in
`03-recommendations.md` but is an owner/external-pipeline decision — no prompt
is given for it, since there is no in-repository implementation task). R-11 is
likewise an owner-only ruleset change with no code prompt. Every other
recommendation has a self-contained prompt below, ordered as in
`03-recommendations.md`. There are no ordering dependencies between these
prompts — each may be run independently in any order, or in parallel.

## Prompt for R-02 — Harden `listAccessibleBlogs` failure diagnosis

**Bundles:** R-02 only · **Run after:** no prerequisites

```text
You are working in the "Poetic" repository, a Node.js framework that converts
.poem plain-text files to YAML then HTML, with an optional sync to a Blogger
blog via OAuth. The relevant file is src/tools/sync-blogger.js.

The problem: listAccessibleBlogs() (around lines 462-476) calls the Blogger
API to list the blogs an OAuth-authorised account can administer, used only to
sharpen a 403-failure diagnosis in explainBloggerFailure(). Its try/catch
block around the fetch + response.json() call is:

    } catch {
      return { recognised: true, blogs: [] };
    }

This returns the exact same shape whether the account genuinely administers
zero blogs or the probe itself failed (network error, DNS failure, timeout,
malformed JSON) — unlike the differentiated 403/non-ok branches immediately
above it in the same function, which do distinguish their cases.

The goal: make a probe failure distinguishable from a genuine zero-blogs
result. At minimum, log the caught error's message (e.g. via console.warn)
before returning the fallback, so an operator debugging a 403 sees that the
diagnosis probe itself failed, not that the account has no blogs. Do not
change the function's return shape ({ recognised, blogs }) — callers
(diagnoseBloggerFailure, explainBloggerFailure) depend on it as-is.

Constraints: this function must never throw (its own doc comment states "it
never throws: a diagnosis that itself blows up would replace the real error
with a worse one") — keep that guarantee. Do not change any other function's
behaviour. Follow the existing code style (the file uses plain console.*
logging elsewhere, no logging framework).

Verification: run `npm test` and confirm test/sync-blogger.test.js and
test/blogger-auth.test.js still pass. If you add a log line, consider adding
or extending a test in test/sync-blogger.test.js that forces listAccessibleBlogs
to hit the catch branch (mock a rejecting fetch) and asserts the log line
fires. Run `npm run lint` and confirm it stays clean.

Work cost-consciously. This is a small, well-specified, mechanical change —
suitable for a low-cost model tier. Verify the diff is minimal (a few lines)
before declaring done.

Deliverable: a small diff to src/tools/sync-blogger.js (plus an optional test
addition), with a one-paragraph summary of the change. Reference this
project's issue #356 in your commit/PR if you open one.
```

## Prompt for R-03 — De-flake the `convertMarkup` quadratic-slowdown regression test

**Bundles:** R-03 only · **Run after:** no prerequisites

```text
You are working in the "Poetic" repository, a Node.js framework for building
.poem plain-text files into HTML. The relevant file is
test/poem-markup.test.js, specifically the test named "convertMarkup restores
a large number of escapes without quadratic slowdown" (around lines 55-72).

The problem: this test guards against a real past regression (an O(N^2)
escape-restoration algorithm in src/tools/poem-markup.js's convertMarkup())
by asserting an absolute wall-clock budget:

    const elapsed = Date.now() - start;
    assert.ok(elapsed < 2000, `expected well under 2000ms, took ${elapsed}ms`);

Under c8 coverage instrumentation this test is flaky — it measurably failed
in one run (3179ms) while passing cleanly under plain `npm test`. An absolute
millisecond ceiling cannot distinguish "the environment/instrumentation was
slow" from "a real quadratic regression was reintroduced."

The goal: replace the fixed-ceiling assertion with a scaling check that is
insensitive to absolute runner speed. Measure convertMarkup's elapsed time
against two input sizes, N and 2N (choose N large enough that timing noise is
small relative to the measurement, e.g. the same large input the current test
already builds, and a doubled version of it), and assert the time ratio
between them stays sub-quadratic — e.g. under 4x (linear would be ~2x;
quadratic would be ~4x) with some tolerance margin (e.g. assert ratio < 3.5 or
similar — tune so the test is not itself flaky on a fast box, but would still
catch a genuine O(N^2) reintroduction).

Constraints: keep testing the same code path (convertMarkup's escape
restoration) and the same kind of adversarial input that originally
triggered TD26071502 (check that tech-debt item, if still present in
tech-debt/, or the existing test's input construction, for what shape of
input matters). Do not weaken the test into not testing anything meaningful
— a sub-quadratic-ratio assertion is stricter in spirit than the current
absolute-ceiling one, not looser.

Verification: run the new test multiple times locally (`node --test
test/poem-markup.test.js` a few times in a row) to confirm it is stable, then
run it under `npm run coverage` to confirm it passes under instrumentation
too. Run the full `npm test` suite to confirm nothing else broke.

Work cost-consciously. This requires one careful design decision (choosing
the ratio threshold and tolerance) best done at a mid-cost model tier; the
surrounding test-file edits are mechanical.

Deliverable: an updated test/poem-markup.test.js with a diff explanation of
the new assertion's logic. Reference this project's issue #357 in your
commit/PR if you open one.
```

## Prompt for R-04 — Track `js-beautify`'s transitive `glob`/`minimatch` advisories

**Bundles:** R-04 only · **Run after:** no prerequisites

```text
You are working in the "Poetic" repository, a Node.js framework for building
.poem plain-text files into HTML. `npm audit --omit=dev` reports moderate
advisories (GHSA-3g3m-2fjr-6pw4, GHSA-g3hv-75wg-m249) reachable via the
production dependency js-beautify@2.0.3's transitive glob/minimatch
dependencies. js-beautify is used only at build time
(src/tools/build-poems.js, src/tools/build-all-poems.js) to pretty-print this
repository's own already-built, trusted HTML output.

The goal: confirm whether a newer js-beautify (or its editorconfig
dependency) release resolves the transitive advisory without a breaking API
change, and if so, upgrade; if not, leave a clear record that this was
checked and is still pending upstream.

Approach: run `npm view js-beautify versions --json` and `npm view
editorconfig versions --json` to see what's released since 2.0.3/3.0.2. If a
newer compatible version exists whose own dependency tree no longer pulls a
vulnerable glob/minimatch range (verify with `npm ls glob minimatch` after a
trial `npm install js-beautify@<version>` in a scratch checkout — do not
leave this installed in the real working tree unless it's the actual fix),
bump package.json/package-lock.json to it and re-run `npm audit` to confirm
the advisory clears. If no such version exists yet, do not force a downgrade
(npm audit's own suggested `--force` fix downgrades to 1.14.9, which is a
breaking regression) — leave the dependency as-is.

Constraints: do not change js-beautify's major version in a way that could
alter its HTML-formatting output (compare `npm run build`'s output html
files before/after your change — they should format identically, since
output stability matters for the aggregate/all-poems build paths). Run the
full `npm test` suite after any dependency bump.

Verification: `npm audit --omit=dev` output, before and after, showing
whether the advisory count changed; `npm test` passing; a diff of one
representative generated public/*/index.html file before and after to
confirm formatting is unchanged (revert the build artefact afterward, keep
only the package.json/package-lock.json change if you made one).

Work cost-consciously. This is mechanical dependency research — suitable for
a low-cost tier — unless a major-version bump is found necessary, in which
case verify the output-formatting comparison carefully at a mid-cost tier
before committing to it.

Deliverable: either a dependency bump PR with before/after audit output, or
(if no fix is available yet) a short note confirming the check was done and
nothing changed, for the record in issue #358.
```

## Prompt for R-05 — Remove historical "Changes vs. v0.1" comment in `build-all-poems.js`

**Bundles:** R-05 only · **Run after:** no prerequisites

```text
You are working in the "Poetic" repository, a Node.js framework for building
.poem plain-text files into HTML. This repository has an explicit,
project-wide documentation rule (in AGENTS.md, under "Documentation
principles"): all docs — including code comments — must be as-built, never
using "previously"/"used to be"/"now uses"/"no longer"-style historical
language, because git log already records history and such comments drift
into misleading territory as the code evolves further.

The problem: src/tools/build-all-poems.js, lines 6-9, currently reads:

    * Changes vs. v0.1:
    *   - Renders poem fragments in-memory via poem-render (no longer reads <slug>.html files).
    *   - Adds <script src="poetic.js" defer> to all-poems.html (shared Audiomack loader).
    *   - Index links now point to <slug>/ (clean URL) instead of <slug>.html.

This violates that rule directly: it's framed entirely around a comparison to
an unresolvable "v0.1" baseline rather than describing current behaviour.

The goal: replace those four lines with a plain, as-built description of what
the module currently does — read the rest of the file's top-of-file doc
comment (the lines immediately above and below this block) for context on
what else is already documented there, and write a replacement that fits the
same voice, stating current behaviour only (e.g. that poem fragments render
in-memory via poem-render, that all-poems.html loads poetic.js for the shared
Audiomack loader, and that index links use clean <slug>/ URLs) with no
"vs."/"now"/"no longer" framing.

Constraints: do not change any code, only the comment. Do not remove
information — every fact in the current comment should still be present,
just restated in the present tense as a plain description.

Verification: `npm run lint` (eslint doesn't check comments, but confirms you
haven't broken anything syntactically); `npm run check` (trailing-whitespace
check) should still pass on the edited file.

Work cost-consciously. This is a trivial, mechanical rewording — suitable for
a low-cost model tier.

Deliverable: a one-file diff to src/tools/build-all-poems.js. Reference this
project's issue #359 in your commit/PR if you open one.
```

## Prompt for R-06 — Document the poem-body raw-HTML trust boundary explicitly

**Bundles:** R-06 only · **Run after:** no prerequisites

```text
You are working in the "Poetic" repository, a Node.js framework for building
.poem plain-text files into HTML. Poem body content is deliberately rendered
as raw, unescaped HTML (src/tools/poem-markup.js's convertMarkup() never
escapes "<" or ">"), unlike poem titles, which src/tools/render-core.js's
renderTitleMarkup() escapes first — that function's own doc comment calls
itself a "Security keystone" and explicitly contrasts itself with "the body
renderer." docs/POEM-SYNTAX.md already documents raw HTML as an intended
poem-body capability (see around line 427 and line 1013 for existing
mentions).

The problem: the trust boundary behind this design — poem authors are the
trusted site publisher in this framework's model (equivalent to a
theme/template author), not an untrusted public contributor, so body content
executing as live HTML/JS is intentional, not a bug — is only inferable by
reading two separate files' comments against each other. It is never stated
as a single, explicit security claim a reader could check against.

The goal: add one clear, explicit statement of this trust boundary to
docs/POEM-SYNTAX.md (near its existing raw-HTML documentation around line
427) or to SECURITY.md (wherever that document's existing structure best
fits a statement about the project's security model) — your choice of
location, pick whichever fits the surrounding document's structure better
after reading both files. State plainly: a .poem file's body content renders
as trusted HTML/JS, verbatim; the poem author is assumed to be the site's own
publisher, not an untrusted contributor, so no sanitization is applied to
body markup.

Constraints: this is a documentation-only change — no code changes. Match
the existing document's tone and heading structure; do not restructure
either file beyond adding this one statement in a sensible place.

Verification: `npm run check` (trailing-whitespace check) should still pass
on the edited file. Re-read the edited section once done to confirm it
reads clearly in context.

Work cost-consciously. This is a short, well-specified documentation
addition — suitable for a low-cost model tier.

Deliverable: a one- or two-file diff (whichever doc you chose, possibly
both if a short cross-reference helps). Reference this project's issue #360
in your commit/PR if you open one.
```

## Prompt for R-07 — Pin the Node version via `.nvmrc`

**Bundles:** R-07 only · **Run after:** no prerequisites

```text
You are working in the "Poetic" repository, a Node.js framework for building
.poem plain-text files into HTML. package.json declares `"engines": {"node":
">=22"}` and .npmrc sets `engine-strict=true`, but no file names a single
canonical Node version for contributors or tooling to read. scripts/
setup-linux.sh exists specifically to work around WSL/Linux environments
picking up the wrong Node version via nvm, implying this is a known
friction point.

The goal: add a .nvmrc file at the repository root containing a specific
Node version satisfying ">=22" (use the current Node 22.x LTS version number
— check what's current, or use "22" if nvm accepts a bare major version in
this project's convention), and update scripts/setup-linux.sh to read and
use that version explicitly (e.g. `nvm use "$(cat .nvmrc)"` or `nvm install
--no-progress $(cat .nvmrc) 2>/dev/null; nvm use $(cat .nvmrc)`) rather than
relying on nvm's ambient default.

Constraints: read scripts/setup-linux.sh fully first to understand its
current nvm-invocation pattern before changing it, so your edit fits its
existing structure and error handling rather than introducing a new style.
Do not change what the script does beyond pinning the version it selects.

Verification: after your change, run `./scripts/setup-linux.sh npm run
build` (or whatever command the script wraps, per its existing usage in
AGENTS.md) in an environment with nvm installed, and confirm it selects the
version from .nvmrc rather than erroring or silently using a different one.
If you cannot test this live (no nvm available in your environment), at
minimum confirm the script's logic is correct by inspection and that
`cat .nvmrc` returns the expected value.

Work cost-consciously. This is a small, mechanical change — suitable for a
low-cost model tier.

Deliverable: a new .nvmrc file plus a small diff to scripts/setup-linux.sh.
Reference this project's issue #361 in your commit/PR if you open one.
```

## Prompt for R-08 — Fix the stray `public/` artefact leaked by the test suite

**Bundles:** R-08 only · **Run after:** no prerequisites

```text
You are working in the "Poetic" repository, a Node.js framework for building
.poem plain-text files into HTML. Running `npm test` or `npm run coverage`
leaves public/a-poem-with-everything/index.html as an untracked file in the
working tree afterward — confirmed by running `git status --short` before
and after a clean test run. Most of the test suite correctly writes to
test/fixtures, test/golden, or a temp directory instead of the real, tracked
public/ directory; one test does not.

The goal: find which test is responsible (grep the test/ directory for
references to "a-poem-with-everything" and for any test that calls
buildAllPoems(), the build-poems.js / build-all-poems.js exports, or
poem-render.js's page-render path without overriding its publicDir/poemsDir
option to a temp location), and redirect that test's output to a temporary
directory (os.tmpdir() with a unique subdirectory, cleaned up after the
test) or a fixture sandbox consistent with the rest of the suite's
convention, instead of the real public/ directory.

Constraints: do not change the test's actual assertions or what it verifies
— only where it writes its output. If the test relies on real poem fixtures
under src/poems/ that are specific to "a-poem-with-everything", keep using
those same fixtures as input; only the *output* directory should move.

Verification: run `git status --short` before and after `npm test` (and
again after `npm run coverage`) and confirm it is identical in both cases —
no new untracked or modified files under public/. Run the full test suite
to confirm nothing else broke.

Work cost-consciously. This requires locating the responsible test, which
may take a few minutes of searching — otherwise mechanical. Suitable for a
low-to-mid-cost model tier.

Deliverable: a diff to the responsible test file, plus confirmation (paste
the before/after `git status --short` output) that the leak is fixed.
Reference this project's issue #362 in your commit/PR if you open one.
```

## Prompt for R-09 — Small polish bundle

**Bundles:** F-ARCH-02, F-ARCH-03, F-TOOL-02, F-GOV-02 (bundled: each is an
independent one-line comment/doc addition with no behaviour change and the
same low risk profile; bundling avoids four separate one-line-diff review
cycles) · **Run after:** no prerequisites

```text
You are working in the "Poetic" repository, a Node.js framework for building
.poem plain-text files into HTML. Make four small, independent documentation
additions (no behaviour changes) in a single PR:

1. src/tools/poem-render.js declares a module-level `refCache` (a Map that
   lives for the process's whole lifetime). It is correctly cleared via
   clearRefCache() in src/tools/serve-static.js and src/tools/build-poems.js,
   each with its own explanatory comment at the call site, but refCache's own
   declaration has no comment pointing back to either. Add a short comment at
   refCache's declaration noting that it must be cleared via clearRefCache()
   by any long-lived process (cross-reference the two existing call sites by
   file name).

2. src/tools/poetic-config.js owns general .poetic-config.yaml parsing, while
   src/tools/sync-blogger.js's resolveConfig() (around line 94) independently
   derives its own Blogger-specific defaults and secret-resolution logic
   (merging env vars with .blogger-credentials.json). Add a one-line comment
   in one of the two files (whichever reads more naturally — likely at the
   top of resolveConfig()) noting that config/secrets handling is
   deliberately split this way, so a future secret-bearing feature knows to
   look in both places.

3. package.json's `stop:win` script (a netstat/taskkill one-liner for
   Windows) has no comment or doc note explaining its purpose or that it has
   no CI coverage. Add a one-line comment near it in package.json (as a
   sibling key is not possible in JSON — instead, add a note to README.md's
   relevant section, or wherever npm scripts are documented, if such a
   section exists; check README.md first) stating its purpose and that it is
   untested.

4. .github/ISSUE_TEMPLATE/default.md has no pointer to this repository's
   tech-debt filing convention (the pw::type:tech-debt label plus the
   dedup-search process AGENTS.md documents under "Tech debt"). Add one line
   to default.md pointing a contributor filing tech debt at that convention
   (e.g. "Filing tech debt instead? See AGENTS.md's 'Tech debt' section for
   the pw::type:tech-debt labelling convention.").

Constraints: these are documentation/comment-only changes — no behavioural
code changes anywhere. Keep each addition to roughly one line; do not expand
any of these into a larger rewrite of the surrounding file.

Verification: `npm run lint` and `npm run check` (trailing-whitespace) should
both still pass. Re-read each of the four edited locations in context to
confirm they read naturally.

Work cost-consciously. All four items are mechanical, well-specified
one-line additions — this whole task suits a low-cost model tier.

Deliverable: a single PR bundling all four changes, each described in the PR
body. Reference this project's issue #363 in your commit/PR if you open one.
```

## Prompt for R-10 — Extract `PoemParser` method clusters into collaborator modules

**Bundles:** R-10 only · **Run after:** no prerequisites

```text
You are working in the "Poetic" repository, a Node.js framework for building
.poem plain-text files into HTML. src/tools/poem-parser.js's PoemParser
class spans roughly lines 50-1649 (~40 methods) and is the single largest,
most complex unit in the codebase. It already has sibling standalone helper
modules for related concerns — src/tools/poem-markup.js, poem-metadata.js,
and poem-variables.js — but header/version/audio/postscript/analysis parsing
all still live as methods directly on the PoemParser class itself.

The goal: extract one cohesive method cluster at a time into its own
standalone module, which PoemParser delegates to, following the existing
poem-markup.js/poem-metadata.js/poem-variables.js pattern (read one of those
modules first to understand the established style: likely a module exporting
pure functions or a small class, imported and called from PoemParser's
methods). Start with the smallest, most self-contained cluster you can
identify by reading the class fully first — audio-parameter parsing is a
reasonable first candidate per this review's findings, but verify that
judgment yourself by reading the class's method list and grouping by what
each method's inputs/outputs depend on.

Do this as a single, narrowly-scoped extraction (one cluster, one PR) — do
not attempt to break up the entire class in one pass. State in your PR
description which cluster you extracted and why you picked it, and leave the
remaining clusters as later, separate follow-on work (file a tech-debt issue
or note in your PR body if you identify a natural next cluster, so the work
doesn't need rediscovering).

Constraints: this must be a pure refactor — no change to parsing behaviour.
The existing round-trip test suite (test/yaml-to-poem-roundtrip.test.js and
others) is your correctness oracle: it must pass identically before and
after, including its idempotency assertions ("is stable under a second
round-trip"). Do not change the `.poem` format, the YAML output shape, or
any public API (convertPoemToYaml, parsePoemFile, etc. in
src/tools/poem-to-yaml.js and src/tools/poem-parser.js's own exports).

Verification: run the full `npm test` suite before starting (baseline) and
after your change, and confirm the pass/fail counts are identical. Run `npm
run coverage` and confirm coverage percentages for poem-parser.js and your
new module together are not meaningfully lower than poem-parser.js's current
94.91%/91.4% line/branch coverage. Run `npm run lint`.

Work cost-consciously. Identifying the right cluster boundary and verifying
behavioural equivalence requires careful judgment — do the extraction and
its verification at a mid-to-high-cost model tier; reserve a high-capability
tier specifically for reviewing the diff's behavioural equivalence before
calling it done, since a parsing-logic refactor is exactly the kind of
change where a subtle behavioural change could slip through a fast but
shallow review.

Deliverable: a PR extracting one method cluster into a new standalone
module, with before/after test-pass counts and coverage numbers in the PR
description, and a note on which cluster to tackle next. Reference this
project's issue #364 in your commit/PR if you open one.
```
