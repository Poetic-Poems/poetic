# Shell scripts reference

This document covers the shell scripts in `scripts/`.  All scripts are
framework-owned and synced from upstream poetic — do not hand-edit them if
you want changes to survive the next sync.  For local overrides, add the path
to `skip_paths` in `.poetic-config.yaml`.

---

## `scripts/edit-poem`

Open a `.poem` file in vi by name, and automatically rebuild if the file is
saved with changes.

### Usage

```bash
scripts/edit-poem [PATTERN]
```

`PATTERN` is matched case-insensitively against `.poem` file paths under
`src/poems/`.  Shell-style anchors are supported within the pattern:

| Pattern form | Matches |
|---|---|
| `PATTERN` | any path containing PATTERN as a substring |
| `^PATTERN` | paths starting with PATTERN |
| `PATTERN$` | paths ending with PATTERN (before `.poem`) |
| `^PATTERN$` | exact basename match |

### Examples

```bash
scripts/edit-poem shepherd      # open the poem whose path contains "shepherd"
scripts/edit-poem ^my-poem$     # open my-poem.poem exactly
scripts/edit-poem ^at           # open any poem whose filename starts with "at"
```

### Exit codes

| Code | Meaning |
|---|---|
| `0` | Poem opened (build triggered automatically if the file was modified) |
| `255` | No poems matched PATTERN |
| `N > 1` | N poems matched (ambiguous); titles listed to stderr; no file opened |

### Notes

- Rebuilding is triggered by comparing the md5 checksum of the file before and
  after editing.  If you exit vi without saving, no rebuild occurs.
- The editor is always `vi`.  To use a different editor, call it directly and
  run `npm run build` manually.

---

## `scripts/new-poem`

Scaffold a new `.poem` file, open it in `$EDITOR` (default `vi`), and build.

### Usage

```bash
scripts/new-poem TITLE
```

`TITLE` becomes the poem's title line. It is also kebab-cased into the
filename, created at `src/poems/poem/<slug>.poem`, dated today. The author
line is omitted, so it falls back to `${author}` from `.shared.poem` (see
[`docs/POEM-SYNTAX.md`](POEM-SYNTAX.md)).

### Examples

```bash
scripts/new-poem The Journey Home     # creates src/poems/poem/the-journey-home.poem
scripts/new-poem "Kintsugi"           # creates src/poems/poem/kintsugi.poem
```

### Exit codes

| Code | Meaning |
|---|---|
| `0` | Poem created, opened, and built |
| `1` | `TITLE` missing, empty after slugifying, or a file with that slug already exists |

### Notes

- The generated file has one `{Stanza 1}` segment with a placeholder line —
  replace it, save, and quit the editor to trigger the build.
- The editor is `$EDITOR` if set, otherwise `vi`. The build always runs after
  the editor exits (unlike `edit-poem`, which only rebuilds if the file
  changed) since a newly scaffolded poem has never been built.

---

## `scripts/setup-linux.sh`

Wrapper that activates nvm before running a command.

### The problem it solves

On Windows Subsystem for Linux (WSL), the system `PATH` typically includes the
Windows `node` and `npm` binaries before any Linux-installed ones.  Invoking
`npm run build` directly can therefore call the Windows versions, which fail
silently on Linux-style paths.  This wrapper loads nvm so the correct Linux
Node.js is active, then exec's the rest of the command line.

On macOS or native Linux without nvm, the script is a transparent pass-through
— nvm is only loaded if `~/.nvm/nvm.sh` exists.

### Usage

```bash
./scripts/setup-linux.sh npm run build
./scripts/setup-linux.sh npm run build:all
./scripts/setup-linux.sh <any command>
```

### Notes

- The script uses `exec`, so it replaces the current shell process — there is
  no overhead from an extra shell layer.
- When present, the checkout's root `.nvmrc` selects the Node version, even
  when the wrapper is run from another working directory. The framework pins
  Node 22; a consumer can set its own `.nvmrc`. Run `nvm install` from the
  checkout root to install the pinned version if it is not installed yet.
  Consumers without a pin retain the `nvm use node` behavior (newest installed
  version).

---

## `scripts/sync-framework.sh`

Pull framework files from the upstream `Poetic-Poems/poetic` repository into
this repo.

The poetic framework owns the build tools, templates, editor integrations, and
documentation.  Running this script fetches the requested ref, checks out each
framework-owned path at that ref, and updates `.poetic-version`.

### Usage

```bash
scripts/sync-framework.sh                  # sync using ref in .poetic-version
scripts/sync-framework.sh --ref v1.2.0     # sync from a specific tag
scripts/sync-framework.sh --ref main       # sync from latest main
scripts/sync-framework.sh --commit         # also commit the staged sync
```

### Arguments

| Flag | Description |
|---|---|
| `--ref <ref>` | Git ref (tag or branch) to sync from.  Overrides `.poetic-version`. |
| `--commit` | Commit the staged sync automatically, using the script's suggested message. |

### Workflow

1. Refuses to run in a clone of the poetic repository itself (one whose
   `origin` is `Poetic-Poems/poetic`), which is the source of a sync, never
   its target. A collection made from the template, by clone + rewire or by
   forking has its own `origin`, so it syncs normally.
2. Adds (or updates) a `poetic` git remote pointing at the upstream repo.
3. Fetches all tags and branches from `poetic` (unauthenticated, so CI auth
   headers do not interfere with the public repo fetch).
4. Resolves the requested ref — first as a remote branch, then as a tag.
5. Syncs `scripts/sync-framework.sh` itself first. If it changed upstream (e.g.
   a new framework path was added to it), re-runs the updated copy before
   syncing anything else, so the rest of this run already has the current
   path list.
6. Checks out each remaining framework-owned path at the resolved commit,
   unless the working tree already matches that commit for the path (a
   content comparison, not just "same ref as last time") — reported as
   `unchanged <path>` rather than `synced <path>`. This avoids bumping a
   file's modification time when nothing in it actually changed, which
   would otherwise cause the build scripts' incremental-rebuild checks (see
   `docs/BUILD.md`) to treat every output as stale after every sync.
   Paths listed in `skip_paths` in `.poetic-config.yaml` are left alone.
7. Never delivers the files listed in `FRAMEWORK_EXCLUDE`: the tests of
   tooling that only the framework carries (its changelog gate and changelog
   assembly), which could only fail in this repo. If an earlier sync left a
   copy of one here, the sync stages its deletion (discarding any local edits
   to it) and reports it as `deleted <path> (framework-only, not synced)`,
   unless `skip_paths` covers it. A repo that started as a copy of the
   framework tree also has the tooling those tests cover
   (`lib/changelog-grammar.sh` and its scripts), so the tests pass there and
   the sync keeps them, reporting `kept <path>`.
8. Updates and stages `.poetic-version` with the synced channel, ref, and full
   commit hash.
9. Stages the deletion of any framework file that upstream deleted between
   the previously synced commit and this one, unless `skip_paths` covers it,
   discarding any local edits to it. A file that is merely absent upstream is
   left alone, so files of this repo's own that live in framework directories
   are safe.
10. Builds a summary of upstream commit messages between the previously
    synced commit (read from `.poetic-version` before it was overwritten) and
    this one, restricted to framework-owned paths. If that previous commit
    isn't in the local object database (first-ever sync, or upstream history was
    rewritten), the summary falls back to a note saying so instead of
    failing. Commits that touch only `FRAMEWORK_EXCLUDE` files are left out.
11. If `--commit` was passed and there are staged changes, commits them —
    using the summary as the commit body, when there is one.

### After syncing

Without `--commit`:

```bash
git diff --staged                        # review what changed
git commit -m "chore: sync framework from poetic <ref>"
```

With `--commit`, this happens automatically once the sync completes, and the
commit body records which upstream commits were pulled in. Either way, the
summary is printed to the terminal so you can see it before deciding.

`package.json` and `package-lock.json` are framework-owned paths, so a sync
overwrites them wholesale. If this repo has custom `package.json` edits (extra
dependencies, scripts, etc.), review the staged diff carefully before
committing — the sync does not merge your edits, it replaces the files.

### Skipping paths

To keep a local override of a framework file, add it to `.poetic-config.yaml`:

```yaml
skip_paths:
  - public/poetic.css
  - public/poetic-logo.svg
```

An entry covers the path it names and, if that is a directory, everything
beneath it: `test` keeps the whole of `test/` as this repo has it. An entry
for a single file inside a framework directory (for example
`src/tools/dead.js`) keeps that file from being deleted, whether because
upstream deleted it or because it is listed in `FRAMEWORK_EXCLUDE`, but not
from being overwritten when the sync checks out its directory.

### Generated `public/*.js` artefacts

Some framework-owned source files are also copied verbatim into `public/` at
build time (e.g. `src/tools/date-utils.js` → `public/date-utils.js`, via
`copyDateUtilsAsset()` in `build-all-poems.js`). Syncing the framework updates
the source but not a consumer's already-committed copy of the generated
artefact — that copy goes stale until the consumer runs `npm run build`
again. Run a build after syncing if this repo tracks any such artefact.

### Notes on CI authentication

GitHub Actions injects a repo-scoped `GITHUB_TOKEN` as an HTTP extra-header
that matches all `github.com` requests by prefix.  The script clears this
header for the one fetch command that targets the public poetic repo, so the
request goes out unauthenticated.  This is a no-op locally where the key is
not set.

---

## `scripts/remove-trailing-spaces.sh`

Remove trailing whitespace from all git-tracked files in the repository, or
(with `--check`) verify there is none without modifying anything.

### Usage

```bash
bash scripts/remove-trailing-spaces.sh          # fix in place
bash scripts/remove-trailing-spaces.sh --check  # report only; exit 1 if any found
npm run check                                   # same as --check
```

### Behaviour

- Iterates over all files tracked by git (`git ls-files`).
- Skips files that do not exist on disk (e.g. deleted but still tracked).
- **Skips `.poem` files** — trailing double-spaces in `.poem` files are
  meaningful (they signal a forced line break in the `.poem` syntax).
- **Canonicalizes `.md` files instead of stripping them** — Markdown treats a
  line ending in exactly two spaces as a hard line break, so a single trailing
  space is removed, two are left alone, and three or more are collapsed down
  to exactly two. Whitespace-only lines are always fully emptied.
- **Skips binary files** (detected via `grep -I`), so images and other
  non-text assets are never rewritten.
- Without `--check`, modifies files in place and prints a summary of what
  changed.
- With `--check`, prints each offending file and exits with status 1 if any
  are found — nothing is written to disk. This is the mode run in CI
  (`npm run check`, wired into `.github/workflows/build-poems.yml`).

### Output

```
Removing trailing spaces from tracked files...

✓ Modified: src/tools/build-poems.js
✓ Modified: docs/BUILD.md

----------------------------------------
Processed: 42 files
Modified:  2 files
----------------------------------------
Note: Changes have been made. Review with 'git diff' before committing.
```

### Notes

- Run `npm run check` (or the script with `--check`) before committing to
  catch trailing whitespace without risking an unreviewed rewrite.
- Run the script without `--check` to fix any violations it finds.
- Changes are written to the working tree only — you still need to `git add`
  and `git commit` them.

---

## `scripts/check-build-artifacts.sh`

Verifies that `npm run build` produced the expected generated files under
`public/`: `index.html`, `all-poems.html`, and `poetic.css`.

### Usage

```bash
npm run build
npm run check:build    # or: bash scripts/check-build-artifacts.sh
```

### Behaviour

- Checks for the presence of each required file; does not build anything
  itself, so it must run after `npm run build`.
- Prints ✓/✗ per file and exits with status 1 if any are missing.
- This is the check run in CI (`npm run check:build`, wired into
  `.github/workflows/build-poems.yml`) as a build smoke test — it catches a
  silently broken build pipeline (e.g. a template change that throws before
  writing output) before it reaches Pages.
