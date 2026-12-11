#!/bin/bash
#
# sync-framework.sh — pull framework files from Poetic-Poems/poetic into this repo.
#
# The poetic framework owns the build tools, templates, editor integrations, and
# documentation.  This script fetches the requested ref from the upstream repo,
# checks out each framework-owned path at that ref, and updates .poetic-version.
#
# Paths listed in skip_paths inside .poetic-config.yaml are left untouched,
# allowing users to maintain local overrides of specific framework files. An
# entry that names a directory covers everything beneath it.
#
# This script syncs itself first. If scripts/sync-framework.sh changed upstream
# (e.g. a new path was added to FRAMEWORK_PATHS below), it re-execs the updated
# copy before syncing anything else, so the run picks up the current list
# instead of a stale one.
#
# Usage:
#   scripts/sync-framework.sh                  # sync using ref in .poetic-version
#   scripts/sync-framework.sh --ref v1.2.0     # sync from a specific tag
#   scripts/sync-framework.sh --ref main       # sync from latest main
#   scripts/sync-framework.sh --commit         # also commit the staged sync
#
# After running, review staged changes with `git diff --staged`, then commit
# (or pass --commit to have the script commit them with its suggested message).

set -euo pipefail

# The exclusions below are pathspec magic (":(exclude)path"), which an
# inherited GIT_LITERAL_PATHSPECS=1 would turn into literal paths that match
# nothing, so every checkout would fail. The script's own paths are plain, so
# the variable is not needed anywhere in it.
unset GIT_LITERAL_PATHSPECS

POETIC_URL="https://github.com/Poetic-Poems/poetic.git"
POETIC_REMOTE="poetic"
VERSION_FILE=".poetic-version"
SELF_PATH="scripts/sync-framework.sh"

DEFAULT_REF=$(grep '^ref=' "$VERSION_FILE" 2>/dev/null | cut -d= -f2 || echo main)
POETIC_REF="$DEFAULT_REF"
AUTO_COMMIT=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --ref) POETIC_REF="$2"; shift 2;;
    --commit) AUTO_COMMIT=true; shift;;
    *) echo "Unknown argument: $1" >&2; exit 1;;
  esac
done

cd "$(git rev-parse --show-toplevel)"

# The framework repository itself is the source of a sync, never its target:
# a run there would overwrite the branch's framework files with the upstream
# ref's. It is recognised by its origin, not by its files, because a
# collection made with "Use this template", by clone + rewire or by forking
# starts as a copy of the framework tree. The raw setting is read, not
# `git remote get-url`, which would apply any insteadOf rewrite.
ORIGIN_URL=$(git config --get remote.origin.url 2>/dev/null || true)
if printf '%s\n' "$ORIGIN_URL" \
    | grep -qiE '(^|[/:])Poetic-Poems/poetic(\.git)?/?$'; then
  echo "Error: this is a clone of the poetic framework repository (origin is $ORIGIN_URL);" >&2
  echo "run sync-framework.sh in a consumer repository instead." >&2
  exit 1
fi

# A collection that started as a copy of the framework tree also carries the
# tooling the FRAMEWORK_EXCLUDE tests cover, so those tests pass there and the
# removal below leaves them alone. This file stands for that tooling.
TOOLING_MARKER="lib/changelog-grammar.sh"  # sync-guard: ignore (consumers lack it by design)

if git remote get-url "$POETIC_REMOTE" &>/dev/null; then
  git remote set-url "$POETIC_REMOTE" "$POETIC_URL"
else
  git remote add "$POETIC_REMOTE" "$POETIC_URL"
fi

echo "Fetching from poetic..."
# In CI, actions/checkout injects the repo-scoped GITHUB_TOKEN as an HTTP
# extraheader on the base key `http.https://github.com/.extraheader`. That key
# also matches requests to OTHER github.com repos (like poetic, via prefix match)
# and gets rejected with a 401. Emptying that exact key for this one command
# resets the accumulated header list, so the fetch goes out unauthenticated
# (fine for a public repo). Works for single or multiple values, and is a no-op
# locally where the key isn't set.
git -c "http.https://github.com/.extraheader=" fetch "$POETIC_REMOTE" --tags --force --quiet

# Resolve ref: try remote branch first, then tag
if POETIC_COMMIT=$(git rev-parse "refs/remotes/$POETIC_REMOTE/$POETIC_REF" 2>/dev/null); then
  :
elif POETIC_COMMIT=$(git rev-parse "refs/tags/$POETIC_REF" 2>/dev/null); then
  :
else
  echo "Error: ref '$POETIC_REF' not found in $POETIC_URL" >&2
  exit 1
fi

# Paths the user has opted to manage locally (a YAML list under skip_paths
# in .poetic-config.yaml, e.g.:
#   skip_paths:
#     - public/poetic.css
SKIP_PATHS=()
if [ -f .poetic-config.yaml ]; then
  while IFS= read -r skip_path; do
    SKIP_PATHS+=("$skip_path")
  done < <(awk '
    /^skip_paths:/ { in_list=1; next }
    in_list && /^[[:space:]]*-[[:space:]]/ {
      sub(/^[[:space:]]*-[[:space:]]*/, "");
      gsub(/^["'"'"']|["'"'"']$/, "");
      print;
      next
    }
    in_list && /^[^[:space:]]/ { in_list=0 }
  ' .poetic-config.yaml)
fi

# A path is skipped when skip_paths lists it or any directory above it, so an
# entry such as `test` keeps everything under test/ as the consumer has it.
is_skipped() {
  local candidate="$1" skip_path
  if [ "${#SKIP_PATHS[@]}" -eq 0 ]; then
    return 1
  fi
  for skip_path in "${SKIP_PATHS[@]}"; do
    skip_path="${skip_path%/}"
    [ -n "$skip_path" ] || continue
    case "$candidate" in
      "$skip_path"|"$skip_path"/*) return 0;;
    esac
  done
  return 1
}

# Sync this script first. If it changed upstream (e.g. FRAMEWORK_PATHS below
# grew a new entry), re-exec the updated copy so the rest of the sync runs
# with the current list rather than a stale one. POETIC_RESYNCED guards
# against re-execing more than once per run.
if [ -z "${POETIC_RESYNCED:-}" ] && ! is_skipped "$SELF_PATH"; then
  SELF_TMP=$(mktemp)
  cp "$SELF_PATH" "$SELF_TMP"
  git checkout "$POETIC_COMMIT" -- "$SELF_PATH" 2>/dev/null || true
  SELF_CHANGED=false
  cmp -s "$SELF_TMP" "$SELF_PATH" || SELF_CHANGED=true
  rm -f "$SELF_TMP"
  if $SELF_CHANGED; then
    echo "sync-framework.sh changed upstream — re-running the updated version..."
    export POETIC_RESYNCED=1
    if $AUTO_COMMIT; then
      exec bash "$SELF_PATH" --ref "$POETIC_REF" --commit
    else
      exec bash "$SELF_PATH" --ref "$POETIC_REF"
    fi
  fi
fi

FRAMEWORK_PATHS=(
  .claude/skills
  .editorconfig
  .github/workflows/build-poems.yml
  .github/workflows/sync-blogger.yml
  .github/workflows/sync-framework.yml
  LICENCE
  docs
  editors
  eslint.config.js
  examples
  package.json
  package-lock.json
  poem-syntax.ebnf
  public/all-poems.js
  public/index.js
  public/poetic-footer.html
  public/poetic-logo.svg
  public/poetic.css
  public/poetic.js
  scripts/check-build-artifacts.sh
  scripts/check-licenses.js
  scripts/edit-poem
  scripts/new-poem
  scripts/remove-trailing-spaces.sh
  scripts/setup-linux.sh
  scripts/sync-framework.sh
  src/browser
  src/poems/poem/_example.poem
  src/poems/poem/_minimal.poem
  src/poems/poem/_params-example.poem
  src/poems/yaml/_example.yaml
  src/poems/yaml/_minimal.yaml
  src/poems/yaml/_params-example.yaml
  src/poems/yaml/_shared.yaml
  src/song-handlers.yaml
  src/templates
  src/tools
  test
)

# Files inside FRAMEWORK_PATHS directories that stay in the framework. They
# test tooling that only the framework repo carries (its pull-request
# changelog gate and release-time changelog assembly: lib/changelog-grammar.sh,
# scripts/assemble-changelog.sh, scripts/check-changelog-section.sh), so in a
# consumer they could only fail. They are never synced, and a copy an earlier
# sync left in a consumer is removed. Every entry must be a file, not a
# directory: the removal below deletes one file at a time.
# test/sync-framework.test.js checks that, and fails if a synced file reaches
# for a repository file the sync does not deliver, which is the cue to add the
# file that does so here (or to sync what it reaches for).
FRAMEWORK_EXCLUDE=(
  test/assemble-changelog.test.js
  test/changelog-grammar.test.js
  test/check-changelog-section.test.js
  test/helpers/changelog-shell.js
)
# The ${arr[@]+"${arr[@]}"} form below keeps an empty array from tripping
# `set -u` on bash older than 4.4 (macOS's /bin/bash is 3.2).
EXCLUDE_PATHSPECS=()
for path in ${FRAMEWORK_EXCLUDE[@]+"${FRAMEWORK_EXCLUDE[@]}"}; do
  EXCLUDE_PATHSPECS+=(":(exclude)$path")
done

echo "Syncing from poetic @ $POETIC_REF (${POETIC_COMMIT:0:8})..."
for path in "${FRAMEWORK_PATHS[@]}"; do
  if is_skipped "$path"; then
    echo "  skipped $path (local override)"
    continue
  fi
  if [ "$path" = "$SELF_PATH" ]; then
    echo "  synced  $path (self, synced first)"
    continue
  fi
  # If the working tree already matches the target commit for this path,
  # skip the checkout entirely rather than overwriting it with an identical
  # copy. `git checkout -- <path>` writes unconditionally, which would bump
  # every synced file's mtime on every run regardless of whether its content
  # actually changed — and consumer build scripts use mtimes to skip
  # regenerating output whose sources haven't changed (see docs/BUILD.md), so
  # a no-op sync would otherwise force a full rebuild downstream for nothing.
  # Comparing against the working tree (not just the previously-synced
  # commit) also means a path that has locally drifted from what's synced
  # still gets corrected here, exactly as an unconditional checkout would.
  # Check that the path exists upstream first: `git diff --quiet` reports "no
  # difference" for a path absent on both sides, which would otherwise mask
  # the (not in poetic) warning for a stale/typo'd FRAMEWORK_PATHS entry.
  if ! git rev-parse --verify --quiet "${POETIC_COMMIT}:${path}" >/dev/null; then
    echo "  skipped $path (not in poetic)"
    continue
  fi
  if git diff --quiet "$POETIC_COMMIT" -- "$path" ${EXCLUDE_PATHSPECS[@]+"${EXCLUDE_PATHSPECS[@]}"} 2>/dev/null; then
    echo "  unchanged $path"
    continue
  fi
  # The path exists upstream, so a failing checkout is a real error: let it
  # print and, under `set -e`, end the run before .poetic-version records a
  # commit whose files were never delivered.
  git checkout "$POETIC_COMMIT" -- "$path" ${EXCLUDE_PATHSPECS[@]+"${EXCLUDE_PATHSPECS[@]}"}
  echo "  synced  $path"
done

# Remove any framework-only file an earlier sync delivered before it was
# listed in FRAMEWORK_EXCLUDE. Only a path the consumer tracks is touched, so
# this is a silent no-op once the copy is gone. The file is framework-owned
# and not skipped, so local edits to it are discarded (`-f`), as the checkout
# above discards local edits to any other framework path. A repository that
# carries the tooling (TOOLING_MARKER) keeps the tests, which pass there.
HAS_TOOLING=false
if git ls-files --error-unmatch -- "$TOOLING_MARKER" >/dev/null 2>&1; then
  HAS_TOOLING=true
fi
for path in ${FRAMEWORK_EXCLUDE[@]+"${FRAMEWORK_EXCLUDE[@]}"}; do
  git ls-files --error-unmatch -- "$path" >/dev/null 2>&1 || continue
  if $HAS_TOOLING; then
    echo "  kept    $path (framework-only; this repo has $TOOLING_MARKER)"
    continue
  fi
  if is_skipped "$path"; then
    echo "  skipped $path (local override; framework-only)"
    continue
  fi
  git rm -f --quiet -- "$path"
  echo "  deleted $path (framework-only, not synced)"
done

current_channel=$(grep '^channel=' "$VERSION_FILE" 2>/dev/null | cut -d= -f2 || echo releases)
OLD_COMMIT=$(grep '^commit=' "$VERSION_FILE" 2>/dev/null | cut -d= -f2 || true)
printf 'channel=%s\nref=%s\ncommit=%s\n' "$current_channel" "$POETIC_REF" "$POETIC_COMMIT" > "$VERSION_FILE"
git add "$VERSION_FILE"

# Propagate upstream deletions. `git checkout <commit> -- <path>` overlays files
# but never removes ones deleted upstream, so a framework file the poetic repo
# has since deleted would otherwise live on in the consumer forever. When the
# previously synced commit (OLD_COMMIT) is available locally, stage removals for
# framework paths deleted between it and the target commit. This is deliberately
# conservative — it runs unattended in consumer CI: a path is removed only when
# it is (i) under FRAMEWORK_PATHS (the diff pathspec is restricted to that list),
# (ii) deleted upstream between the two synced commits (--diff-filter=D), and
# (iii) not in skip_paths. A file merely absent at the target commit is left
# alone, so consumer files living under shared framework directories are safe.
if [ -z "$OLD_COMMIT" ]; then
  echo "  (no previously synced commit recorded; skipping deletion of upstream-removed files)"
elif [ "$OLD_COMMIT" = "$POETIC_COMMIT" ]; then
  : # same commit — nothing was deleted between it and itself
elif ! git cat-file -e "${OLD_COMMIT}^{commit}" 2>/dev/null; then
  echo "  (previous commit ${OLD_COMMIT:0:8} not found upstream; skipping deletion of upstream-removed files)"
else
  while IFS= read -r deleted_path; do
    [ -n "$deleted_path" ] || continue
    if is_skipped "$deleted_path"; then
      echo "  skipped $deleted_path (local override; deleted upstream)"
      continue
    fi
    # Only remove paths the consumer actually tracks, so the echo is honest and
    # a path the consumer never synced is a silent no-op. The path is
    # framework-owned and not skipped, so local edits to it are discarded
    # (`-f`), as a checkout discards them on any other framework path; without
    # it, `git rm` refuses the file and `set -e` ends the run half-staged.
    if git ls-files --error-unmatch -- "$deleted_path" >/dev/null 2>&1; then
      git rm -f --quiet --ignore-unmatch -- "$deleted_path"
      echo "  deleted $deleted_path (removed upstream)"
    fi
  done < <(git diff --name-only --diff-filter=D "$OLD_COMMIT" "$POETIC_COMMIT" -- "${FRAMEWORK_PATHS[@]}" ${EXCLUDE_PATHSPECS[@]+"${EXCLUDE_PATHSPECS[@]}"} 2>/dev/null || true)
fi

# Build a commit body from the upstream commit messages between the previously
# synced commit and this one, restricted to framework-owned paths. Falls back
# to a note (rather than failing) if the previous commit isn't in the local
# object database — e.g. first-ever sync, or upstream history was rewritten.
COMMIT_BODY=""
if [ -n "$OLD_COMMIT" ] && [ "$OLD_COMMIT" != "$POETIC_COMMIT" ]; then
  if git cat-file -e "${OLD_COMMIT}^{commit}" 2>/dev/null; then
    RANGE_LOG=$(git log --oneline --no-decorate "${OLD_COMMIT}..${POETIC_COMMIT}" -- "${FRAMEWORK_PATHS[@]}" ${EXCLUDE_PATHSPECS[@]+"${EXCLUDE_PATHSPECS[@]}"} 2>/dev/null || true)
    if [ -n "$RANGE_LOG" ]; then
      RANGE_LOG_COUNT=$(printf '%s\n' "$RANGE_LOG" | wc -l)
      if [ "$RANGE_LOG_COUNT" -gt 25 ]; then
        COMMIT_BODY="$(printf '%s\n' "$RANGE_LOG" | head -25)
... ($((RANGE_LOG_COUNT - 25)) more commits)"
      else
        COMMIT_BODY="$RANGE_LOG"
      fi
    fi
  else
    COMMIT_BODY="(previous commit ${OLD_COMMIT:0:8} not found upstream; unable to summarize changes)"
  fi
fi

echo ""
COMMIT_SUBJECT="chore: sync framework from poetic $POETIC_REF"
if git diff --staged --quiet; then
  echo "Done. Already up to date — no changes to commit."
  exit 0
fi

if [ -n "$COMMIT_BODY" ]; then
  echo "Upstream changes in this sync:"
  echo "$COMMIT_BODY"
  echo ""
fi

if $AUTO_COMMIT; then
  if [ -n "$COMMIT_BODY" ]; then
    git commit -m "$COMMIT_SUBJECT" -m "$COMMIT_BODY"
  else
    git commit -m "$COMMIT_SUBJECT"
  fi
  echo "Done. Committed: $COMMIT_SUBJECT"
else
  echo "Done. Review staged changes with: git diff --staged"
  echo "Commit with: git commit -m '$COMMIT_SUBJECT'"
fi
