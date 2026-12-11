'use strict';

// End-to-end tests for scripts/sync-framework.sh.
//
// The script hardcodes the upstream URL (https://github.com/Poetic-Poems/poetic.git)
// and always resets the `poetic` remote to it, so we can't just point a remote at a
// local fixture. Instead each test builds a throwaway "upstream" git repo and a
// "consumer" git repo, then sets `url.<upstream-path>.insteadOf <github-url>` in the
// consumer's config. Git rewrites the fetch URL to the local path, so the whole run
// is hermetic — no network, no dependence on the real poetic repo.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const { REPO_ROOT } = require('../src/tools/repo-root');

const SCRIPT_SRC = path.join(REPO_ROOT, 'scripts', 'sync-framework.sh');
const POETIC_URL = 'https://github.com/Poetic-Poems/poetic.git';

// Isolate git from the developer's global/system config (identity, gpg signing,
// hook paths, existing insteadOf rules) so runs are deterministic everywhere.
const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_AUTHOR_NAME: 'Poetic Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Poetic Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
  GIT_TERMINAL_PROMPT: '0',
};

function gitSkipReason() {
  try {
    execFileSync('git', ['--version'], { encoding: 'utf8' });
    return undefined;
  } catch {
    return 'git is not installed';
  }
}

const SKIP = gitSkipReason();

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, env: GIT_ENV, encoding: 'utf8' }).trim();
}

function write(root, rel, content) {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}

function initRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-b', 'main');
  git(dir, 'config', 'commit.gpgsign', 'false');
  git(dir, 'config', 'tag.gpgsign', 'false');
}

function commitAll(dir, message) {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
}

// A fresh temp workspace, cleaned up when the test finishes.
function tmpBase(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-framework-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return base;
}

// A minimal upstream (single commit) carrying a few framework-owned paths.
function makeUpstream(base) {
  const dir = path.join(base, 'upstream');
  initRepo(dir);
  write(dir, 'docs/GUIDE.md', 'upstream guide v1\n');
  write(dir, 'package.json', '{"name":"upstream"}\n');
  write(dir, 'package-lock.json', '{"name":"upstream","lockfileVersion":3}\n');
  write(dir, 'src/tools/tool.js', '// upstream tool v1\n');
  const commit = commitAll(dir, 'chore: upstream v1');
  return { dir, commit };
}

// A consumer repo wired to fetch from `upstreamDir` in place of GitHub.
function makeConsumer(base, upstreamDir, opts = {}) {
  const {
    versionCommit = '',
    localPackage = '{"name":"consumer-local"}\n',
    config = null,
  } = opts;
  const dir = path.join(base, 'consumer');
  initRepo(dir);
  // The consumer starts with a pristine copy of the script under test.
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.copyFileSync(SCRIPT_SRC, path.join(dir, 'scripts', 'sync-framework.sh'));
  fs.chmodSync(path.join(dir, 'scripts', 'sync-framework.sh'), 0o755);
  write(dir, 'docs/GUIDE.md', 'local guide\n');
  write(dir, 'package.json', localPackage);
  write(dir, '.poetic-version', `channel=releases\nref=main\ncommit=${versionCommit}\n`);
  if (config !== null) write(dir, '.poetic-config.yaml', config);
  commitAll(dir, 'chore: initial consumer');
  // Redirect the hardcoded GitHub URL to the local upstream repo.
  git(dir, 'config', `url.${upstreamDir}.insteadOf`, POETIC_URL);
  return { dir };
}

function runSync(consumerDir, args = []) {
  return spawnSync(
    'bash',
    [path.join(consumerDir, 'scripts', 'sync-framework.sh'), ...args],
    { cwd: consumerDir, env: GIT_ENV, encoding: 'utf8' }
  );
}

function readFile(dir, rel) {
  return fs.readFileSync(path.join(dir, rel), 'utf8');
}

test('syncs framework paths and records the ref/commit (default ref from .poetic-version)', { skip: SKIP }, (t) => {
  const base = tmpBase(t);
  const { dir: up, commit } = makeUpstream(base);
  const { dir: cons } = makeConsumer(base, up);

  // No --ref: the script should fall back to ref=main from .poetic-version.
  const res = runSync(cons, []);
  assert.strictEqual(res.status, 0, res.stderr);

  assert.strictEqual(readFile(cons, 'docs/GUIDE.md'), 'upstream guide v1\n');
  assert.strictEqual(readFile(cons, 'src/tools/tool.js'), '// upstream tool v1\n');

  // package-lock.json must sync alongside package.json; otherwise a dependency
  // bump upstream leaves the consumer's lockfile stale and `npm ci` fails.
  assert.strictEqual(
    readFile(cons, 'package-lock.json'),
    '{"name":"upstream","lockfileVersion":3}\n'
  );

  const ver = readFile(cons, '.poetic-version');
  assert.match(ver, /^channel=releases$/m, 'channel should be preserved');
  assert.match(ver, /^ref=main$/m);
  assert.match(ver, new RegExp(`^commit=${commit}$`, 'm'));

  // The sync stages changes rather than committing when --commit is absent.
  const staged = git(cons, 'diff', '--staged', '--name-only');
  assert.ok(staged.includes('docs/GUIDE.md'), staged);
  assert.ok(staged.includes('.poetic-version'), staged);
  assert.strictEqual(git(cons, 'log', '-1', '--format=%s'), 'chore: initial consumer',
    'no new commit should be created without --commit');
});

test('honours skip_paths and the awk parser boundary/quote-stripping', { skip: SKIP }, (t) => {
  const base = tmpBase(t);
  const { dir: up } = makeUpstream(base);
  // package.json is a quoted skip entry; docs sits under a *different* top-level
  // key and must NOT be treated as skipped (parser stops at the un-indented key).
  const config = 'skip_paths:\n  - "package.json"\nother_section:\n  - docs\n';
  const { dir: cons } = makeConsumer(base, up, { config });

  const res = runSync(cons, ['--ref', 'main']);
  assert.strictEqual(res.status, 0, res.stderr);

  // Skipped: the local override survives untouched.
  assert.strictEqual(readFile(cons, 'package.json'), '{"name":"consumer-local"}\n');
  assert.ok(res.stdout.includes('skipped package.json (local override)'), res.stdout);

  // Not skipped: docs was under a different key, so it still syncs.
  assert.strictEqual(readFile(cons, 'docs/GUIDE.md'), 'upstream guide v1\n');
});

test('--commit creates a commit with the expected subject', { skip: SKIP }, (t) => {
  const base = tmpBase(t);
  const { dir: up } = makeUpstream(base);
  const { dir: cons } = makeConsumer(base, up);
  const before = git(cons, 'rev-parse', 'HEAD');

  const res = runSync(cons, ['--ref', 'main', '--commit']);
  assert.strictEqual(res.status, 0, res.stderr);

  const after = git(cons, 'rev-parse', 'HEAD');
  assert.notStrictEqual(after, before, 'a new commit should exist');
  assert.strictEqual(git(cons, 'log', '-1', '--format=%s'),
    'chore: sync framework from poetic main');
});

test('--commit body summarises upstream commits since the last synced commit', { skip: SKIP }, (t) => {
  const base = tmpBase(t);
  const up = path.join(base, 'upstream');
  initRepo(up);
  write(up, 'docs/GUIDE.md', 'upstream guide v1\n');
  write(up, 'package.json', '{"name":"upstream"}\n');
  const c1 = commitAll(up, 'chore: upstream v1');
  write(up, 'docs/GUIDE.md', 'upstream guide v2\n');
  const c2 = commitAll(up, 'feat: improve the guide');

  // Consumer last synced c1; the sync should summarise c1..c2.
  const { dir: cons } = makeConsumer(base, up, { versionCommit: c1 });
  const res = runSync(cons, ['--ref', 'main', '--commit']);
  assert.strictEqual(res.status, 0, res.stderr);

  assert.ok(res.stdout.includes('Upstream changes in this sync:'), res.stdout);
  const body = git(cons, 'log', '-1', '--format=%b');
  assert.ok(body.includes('feat: improve the guide'), `commit body was:\n${body}`);
  assert.match(readFile(cons, '.poetic-version'), new RegExp(`^commit=${c2}$`, 'm'));
});

test('deletes framework files removed upstream between the synced commits', { skip: SKIP }, (t) => {
  const base = tmpBase(t);
  const up = path.join(base, 'upstream');
  initRepo(up);
  write(up, 'docs/GUIDE.md', 'upstream guide v1\n');
  write(up, 'package.json', '{"name":"upstream"}\n');
  write(up, 'src/tools/tool.js', '// upstream tool v1\n');
  write(up, 'src/tools/dead.js', '// dead migration tool\n');
  const c1 = commitAll(up, 'chore: upstream v1');
  // Upstream deletes the dead tool in the next commit.
  fs.rmSync(path.join(up, 'src/tools/dead.js'));
  const c2 = commitAll(up, 'chore: remove dead tool');

  // Consumer last synced c1 and carries the (now-removed) dead tool.
  const dir = path.join(base, 'consumer');
  initRepo(dir);
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.copyFileSync(SCRIPT_SRC, path.join(dir, 'scripts', 'sync-framework.sh'));
  fs.chmodSync(path.join(dir, 'scripts', 'sync-framework.sh'), 0o755);
  write(dir, 'docs/GUIDE.md', 'local guide\n');
  write(dir, 'package.json', '{"name":"consumer-local"}\n');
  write(dir, 'src/tools/tool.js', '// consumer tool\n');
  write(dir, 'src/tools/dead.js', '// dead migration tool\n');
  write(dir, '.poetic-version', `channel=releases\nref=main\ncommit=${c1}\n`);
  commitAll(dir, 'chore: initial consumer');
  git(dir, 'config', `url.${up}.insteadOf`, POETIC_URL);

  const res = runSync(dir, ['--ref', 'main']);
  assert.strictEqual(res.status, 0, res.stderr);

  // The upstream-removed tool is announced and staged for deletion downstream.
  assert.ok(res.stdout.includes('deleted src/tools/dead.js'), res.stdout);
  const staged = git(dir, 'diff', '--staged', '--name-status');
  assert.match(staged, /^D\s+src\/tools\/dead\.js$/m, staged);
  assert.ok(
    !fs.existsSync(path.join(dir, 'src/tools/dead.js')),
    'the deleted file should be gone from the working tree'
  );

  // A surviving framework file is synced (overlaid), not deleted.
  assert.strictEqual(readFile(dir, 'src/tools/tool.js'), '// upstream tool v1\n');
  assert.match(readFile(dir, '.poetic-version'), new RegExp(`^commit=${c2}$`, 'm'));
});

test('deletes an upstream-removed file that has uncommitted local edits', { skip: SKIP }, (t) => {
  const base = tmpBase(t);
  const up = path.join(base, 'upstream');
  initRepo(up);
  write(up, 'src/tools/tool.js', '// upstream tool v1\n');
  write(up, 'src/tools/dead.js', '// dead migration tool\n');
  const c1 = commitAll(up, 'chore: upstream v1');
  fs.rmSync(path.join(up, 'src/tools/dead.js'));
  const c2 = commitAll(up, 'chore: remove dead tool');

  const { dir: cons } = makeConsumer(base, up, { versionCommit: c1 });
  write(cons, 'src/tools/tool.js', '// upstream tool v1\n');
  write(cons, 'src/tools/dead.js', '// dead migration tool\n');
  commitAll(cons, 'chore: sync framework from poetic main');
  // An uncommitted edit to the framework-owned file upstream has deleted.
  write(cons, 'src/tools/dead.js', '// patched locally\n');

  const res = runSync(cons, ['--ref', 'main']);
  assert.strictEqual(res.status, 0, res.stderr);
  assert.ok(res.stdout.includes('deleted src/tools/dead.js (removed upstream)'), res.stdout);
  assert.ok(!fs.existsSync(path.join(cons, 'src/tools/dead.js')));
  const staged = git(cons, 'diff', '--staged', '--name-status');
  assert.match(staged, /^D\s+src\/tools\/dead\.js$/m, staged);
  assert.match(readFile(cons, '.poetic-version'), new RegExp(`^commit=${c2}$`, 'm'));
});

test('does not delete an upstream-removed file that is in skip_paths', { skip: SKIP }, (t) => {
  const base = tmpBase(t);
  const up = path.join(base, 'upstream');
  initRepo(up);
  write(up, 'src/tools/tool.js', '// upstream tool v1\n');
  write(up, 'src/tools/dead.js', '// dead migration tool\n');
  const c1 = commitAll(up, 'chore: upstream v1');
  fs.rmSync(path.join(up, 'src/tools/dead.js'));
  commitAll(up, 'chore: remove dead tool');

  const dir = path.join(base, 'consumer');
  initRepo(dir);
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.copyFileSync(SCRIPT_SRC, path.join(dir, 'scripts', 'sync-framework.sh'));
  fs.chmodSync(path.join(dir, 'scripts', 'sync-framework.sh'), 0o755);
  write(dir, 'src/tools/tool.js', '// consumer tool\n');
  write(dir, 'src/tools/dead.js', '// locally-maintained fork of the tool\n');
  // The consumer opts to manage the exact deleted path locally.
  write(dir, '.poetic-config.yaml', 'skip_paths:\n  - src/tools/dead.js\n');
  write(dir, '.poetic-version', `channel=releases\nref=main\ncommit=${c1}\n`);
  commitAll(dir, 'chore: initial consumer');
  git(dir, 'config', `url.${up}.insteadOf`, POETIC_URL);

  const res = runSync(dir, ['--ref', 'main']);
  assert.strictEqual(res.status, 0, res.stderr);

  // The skipped path is announced as kept and survives untouched, unstaged.
  assert.ok(res.stdout.includes('skipped src/tools/dead.js (local override; deleted upstream)'), res.stdout);
  assert.strictEqual(readFile(dir, 'src/tools/dead.js'), '// locally-maintained fork of the tool\n');
  const staged = git(dir, 'diff', '--staged', '--name-status');
  assert.doesNotMatch(staged, /src\/tools\/dead\.js/, staged);
});

test('first sync (no recorded commit) skips deletion and says so', { skip: SKIP }, (t) => {
  const base = tmpBase(t);
  const { dir: up } = makeUpstream(base);
  const { dir: cons } = makeConsumer(base, up); // versionCommit defaults to ''

  const res = runSync(cons, ['--ref', 'main']);
  assert.strictEqual(res.status, 0, res.stderr);
  assert.ok(
    res.stdout.includes('no previously synced commit recorded; skipping deletion'),
    res.stdout
  );
});

test('--ref <tag> checks out the tagged commit, not the branch head', { skip: SKIP }, (t) => {
  const base = tmpBase(t);
  const up = path.join(base, 'upstream');
  initRepo(up);
  write(up, 'docs/GUIDE.md', 'tagged guide\n');
  const tagged = commitAll(up, 'chore: v1');
  git(up, 'tag', 'v1.0.0');
  // Advance main past the tag so the two are distinguishable.
  write(up, 'docs/GUIDE.md', 'newer main guide\n');
  commitAll(up, 'chore: v2');

  const { dir: cons } = makeConsumer(base, up);
  const res = runSync(cons, ['--ref', 'v1.0.0']);
  assert.strictEqual(res.status, 0, res.stderr);

  assert.strictEqual(readFile(cons, 'docs/GUIDE.md'), 'tagged guide\n');
  const ver = readFile(cons, '.poetic-version');
  assert.match(ver, /^ref=v1\.0\.0$/m);
  assert.match(ver, new RegExp(`^commit=${tagged}$`, 'm'));
});

test('re-execs itself when the upstream script differs', { skip: SKIP }, (t) => {
  const base = tmpBase(t);
  const up = path.join(base, 'upstream');
  initRepo(up);
  write(up, 'docs/GUIDE.md', 'upstream guide\n');
  // Upstream carries a modified copy of the script, so the consumer's self-sync
  // detects a change and re-execs the updated version.
  write(up, 'scripts/sync-framework.sh', fs.readFileSync(SCRIPT_SRC, 'utf8') + '\n# upstream marker\n');
  commitAll(up, 'chore: upstream with modified script');

  const { dir: cons } = makeConsumer(base, up);
  const res = runSync(cons, ['--ref', 'main']);
  assert.strictEqual(res.status, 0, res.stderr);

  assert.ok(res.stdout.includes('changed upstream'), res.stdout);
  // The re-exec left the upstream version in place and still completed the sync.
  assert.ok(readFile(cons, 'scripts/sync-framework.sh').includes('# upstream marker'));
  assert.strictEqual(readFile(cons, 'docs/GUIDE.md'), 'upstream guide\n');
});

test('leaves an already-synced, unchanged path untouched (no checkout, no mtime bump)', { skip: SKIP }, (t) => {
  const base = tmpBase(t);
  const up = path.join(base, 'upstream');
  initRepo(up);
  write(up, 'docs/GUIDE.md', 'same content\n');
  write(up, 'package.json', '{"name":"upstream"}\n');
  write(up, 'src/tools/tool.js', 'same content\n');
  commitAll(up, 'chore: upstream v1');

  const dir = path.join(base, 'consumer');
  initRepo(dir);
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.copyFileSync(SCRIPT_SRC, path.join(dir, 'scripts', 'sync-framework.sh'));
  fs.chmodSync(path.join(dir, 'scripts', 'sync-framework.sh'), 0o755);
  // The consumer's copy of src/tools/tool.js is already byte-identical to
  // what upstream would sync — a real-world "nothing to do here" sync, the
  // same situation a scheduled auto_sync run hits most of the time.
  write(dir, 'docs/GUIDE.md', 'local guide\n');
  write(dir, 'package.json', '{"name":"consumer-local"}\n');
  write(dir, 'src/tools/tool.js', 'same content\n');
  write(dir, '.poetic-version', 'channel=releases\nref=main\ncommit=\n');
  commitAll(dir, 'chore: initial consumer');
  git(dir, 'config', `url.${up}.insteadOf`, POETIC_URL);

  // Backdate the already-identical file so a spurious checkout (which would
  // rewrite it with identical content, but a fresh mtime) is detectable.
  const toolPath = path.join(dir, 'src/tools/tool.js');
  const past = new Date('2020-01-01T00:00:00Z');
  fs.utimesSync(toolPath, past, past);
  const mtimeBefore = fs.statSync(toolPath).mtimeMs;

  const res = runSync(dir, ['--ref', 'main']);
  assert.strictEqual(res.status, 0, res.stderr);

  // src/tools is a directory entry in FRAMEWORK_PATHS, so the "unchanged"
  // report (and the checkout it would otherwise trigger) applies to the
  // whole directory, not the individual file within it.
  assert.ok(res.stdout.includes('unchanged src/tools'), res.stdout);
  assert.strictEqual(
    fs.statSync(toolPath).mtimeMs, mtimeBefore,
    'an unchanged path should not be checked out again (mtime should be preserved)'
  );
  // A genuinely different path still syncs normally.
  assert.strictEqual(readFile(dir, 'docs/GUIDE.md'), 'same content\n');
});

test('never syncs a framework-only test, and removes a copy an earlier sync left behind', { skip: SKIP }, (t) => {
  const base = tmpBase(t);
  const up = path.join(base, 'upstream');
  initRepo(up);
  write(up, 'test/shared.test.js', '// a test consumers run\n');
  write(up, 'test/assemble-changelog.test.js', '// framework-only\n');
  write(up, 'test/changelog-grammar.test.js', '// framework-only\n');
  write(up, 'test/helpers/changelog-shell.js', '// framework-only\n');
  const c1 = commitAll(up, 'chore: upstream v1');
  write(up, 'test/assemble-changelog.test.js', '// framework-only, revised\n');
  commitAll(up, 'test: revise a framework-only test');
  write(up, 'test/shared.test.js', '// a test consumers run, revised\n');
  const c3 = commitAll(up, 'test: revise a shared test');

  // The consumer last synced c1 with a script that still copied the whole
  // test/ directory, so it carries the framework-only tests.
  const { dir: cons } = makeConsumer(base, up, { versionCommit: c1 });
  write(cons, 'test/shared.test.js', '// a test consumers run\n');
  write(cons, 'test/changelog-grammar.test.js', '// framework-only\n');
  write(cons, 'test/helpers/changelog-shell.js', '// framework-only\n');
  commitAll(cons, 'chore: sync framework from poetic main');

  const res = runSync(cons, ['--ref', 'main', '--commit']);
  assert.strictEqual(res.status, 0, res.stderr);

  // The shared test still syncs; the framework-only ones never arrive.
  assert.strictEqual(readFile(cons, 'test/shared.test.js'), '// a test consumers run, revised\n');
  assert.ok(!fs.existsSync(path.join(cons, 'test/assemble-changelog.test.js')),
    'a framework-only test must not be synced');

  // The copies the earlier sync left behind are removed in the same commit.
  for (const rel of ['test/changelog-grammar.test.js', 'test/helpers/changelog-shell.js']) {
    assert.ok(res.stdout.includes(`deleted ${rel} (framework-only, not synced)`), res.stdout);
    assert.ok(!fs.existsSync(path.join(cons, rel)), `${rel} should be gone`);
  }
  const changed = git(cons, 'show', '--name-status', '--format=', 'HEAD');
  assert.match(changed, /^D\s+test\/changelog-grammar\.test\.js$/m, changed);

  // A commit touching only framework-only paths is not summarised as a change.
  const body = git(cons, 'log', '-1', '--format=%b');
  assert.ok(body.includes('test: revise a shared test'), body);
  assert.ok(!body.includes('test: revise a framework-only test'), body);
  assert.match(readFile(cons, '.poetic-version'), new RegExp(`^commit=${c3}$`, 'm'));
});

// An upstream whose test/ holds one shared test and the framework-only files,
// and a consumer that last synced it with a script that still copied them all.
function makeLegacyConsumer(base, opts = {}) {
  const { config = null } = opts;
  const up = path.join(base, 'upstream');
  initRepo(up);
  write(up, 'test/shared.test.js', '// a test consumers run\n');
  write(up, 'test/changelog-grammar.test.js', '// framework-only\n');
  write(up, 'test/helpers/changelog-shell.js', '// framework-only\n');
  const c1 = commitAll(up, 'chore: upstream v1');
  const { dir: cons } = makeConsumer(base, up, { versionCommit: c1, config });
  write(cons, 'test/shared.test.js', '// a test consumers run\n');
  write(cons, 'test/changelog-grammar.test.js', '// framework-only\n');
  write(cons, 'test/helpers/changelog-shell.js', '// framework-only\n');
  commitAll(cons, 'chore: sync framework from poetic main');
  return { up, cons, c1 };
}

test('reports test/ unchanged when it differs from upstream only in framework-only files', { skip: SKIP }, (t) => {
  const base = tmpBase(t);
  const up = path.join(base, 'upstream');
  initRepo(up);
  write(up, 'test/shared.test.js', '// a test consumers run\n');
  write(up, 'test/changelog-grammar.test.js', '// framework-only\n');
  write(up, 'test/helpers/changelog-shell.js', '// framework-only\n');
  commitAll(up, 'chore: upstream v1');

  // The consumer's test/ is what a correct sync delivers: the shared test only.
  const { dir: cons } = makeConsumer(base, up);
  write(cons, 'test/shared.test.js', '// a test consumers run\n');
  commitAll(cons, 'chore: sync framework from poetic main');
  const sharedPath = path.join(cons, 'test/shared.test.js');
  const past = new Date('2020-01-01T00:00:00Z');
  fs.utimesSync(sharedPath, past, past);
  const mtimeBefore = fs.statSync(sharedPath).mtimeMs;

  const res = runSync(cons, ['--ref', 'main']);
  assert.strictEqual(res.status, 0, res.stderr);
  assert.ok(res.stdout.includes('unchanged test'), res.stdout);
  assert.strictEqual(fs.statSync(sharedPath).mtimeMs, mtimeBefore,
    'test/ should not be checked out again (mtime should be preserved)');
});

test('keeps a framework-only file that skip_paths lists, or lists a directory above', { skip: SKIP }, async (t) => {
  for (const config of [
    'skip_paths:\n  - test/changelog-grammar.test.js\n  - test/helpers\n',
    'skip_paths:\n  - test/\n',
  ]) {
    await t.test(JSON.stringify(config), () => {
      const base = tmpBase(t);
      const { cons } = makeLegacyConsumer(base, { config });

      const res = runSync(cons, ['--ref', 'main']);
      assert.strictEqual(res.status, 0, res.stderr);
      for (const rel of ['test/changelog-grammar.test.js', 'test/helpers/changelog-shell.js']) {
        assert.ok(res.stdout.includes(`skipped ${rel} (local override; framework-only)`), res.stdout);
        assert.strictEqual(readFile(cons, rel), '// framework-only\n');
      }
      const staged = git(cons, 'diff', '--staged', '--name-only');
      assert.doesNotMatch(staged, /^test\//m, staged);
    });
  }
});

test('does not delete an upstream-removed file under a directory in skip_paths', { skip: SKIP }, (t) => {
  const base = tmpBase(t);
  const up = path.join(base, 'upstream');
  initRepo(up);
  write(up, 'src/tools/tool.js', '// upstream tool v1\n');
  write(up, 'src/tools/dead.js', '// dead migration tool\n');
  const c1 = commitAll(up, 'chore: upstream v1');
  fs.rmSync(path.join(up, 'src/tools/dead.js'));
  commitAll(up, 'chore: remove dead tool');

  const { dir: cons } = makeConsumer(base, up, {
    versionCommit: c1,
    config: 'skip_paths:\n  - src/tools\n',
  });
  write(cons, 'src/tools/tool.js', '// consumer tool\n');
  write(cons, 'src/tools/dead.js', '// locally-maintained fork of the tool\n');
  commitAll(cons, 'chore: local tools');

  const res = runSync(cons, ['--ref', 'main']);
  assert.strictEqual(res.status, 0, res.stderr);
  assert.ok(res.stdout.includes('skipped src/tools (local override)'), res.stdout);
  assert.ok(res.stdout.includes('skipped src/tools/dead.js (local override; deleted upstream)'), res.stdout);
  assert.strictEqual(readFile(cons, 'src/tools/dead.js'), '// locally-maintained fork of the tool\n');
  assert.strictEqual(readFile(cons, 'src/tools/tool.js'), '// consumer tool\n');
});

test('removes a framework-only file that has uncommitted local edits', { skip: SKIP }, (t) => {
  const base = tmpBase(t);
  const { cons } = makeLegacyConsumer(base);
  // Someone patched the failing test by hand and has not committed the edit.
  write(cons, 'test/changelog-grammar.test.js', '// patched locally\n');

  const res = runSync(cons, ['--ref', 'main']);
  assert.strictEqual(res.status, 0, res.stderr);
  assert.ok(res.stdout.includes('deleted test/changelog-grammar.test.js (framework-only, not synced)'),
    res.stdout);
  assert.ok(!fs.existsSync(path.join(cons, 'test/changelog-grammar.test.js')));
  const staged = git(cons, 'diff', '--staged', '--name-status');
  assert.match(staged, /^D\s+test\/changelog-grammar\.test\.js$/m, staged);
  assert.match(readFile(cons, '.poetic-version'), /^commit=[0-9a-f]{40}$/m);
});

test('syncs normally when GIT_LITERAL_PATHSPECS=1 is inherited', { skip: SKIP }, (t) => {
  const base = tmpBase(t);
  const { dir: up } = makeUpstream(base);
  write(up, 'test/shared.test.js', '// a test consumers run\n');
  write(up, 'test/changelog-grammar.test.js', '// framework-only\n');
  commitAll(up, 'test: add tests');
  const { dir: cons } = makeConsumer(base, up);

  const res = spawnSync('bash', [path.join(cons, 'scripts', 'sync-framework.sh'), '--ref', 'main'], {
    cwd: cons, env: { ...GIT_ENV, GIT_LITERAL_PATHSPECS: '1' }, encoding: 'utf8',
  });
  assert.strictEqual(res.status, 0, res.stderr);
  for (const p of ['docs', 'src/tools', 'test']) {
    assert.match(res.stdout, new RegExp(`^  synced  ${p}$`, 'm'), res.stdout);
  }
  assert.strictEqual(readFile(cons, 'docs/GUIDE.md'), 'upstream guide v1\n');
  assert.strictEqual(readFile(cons, 'test/shared.test.js'), '// a test consumers run\n');
  assert.ok(!fs.existsSync(path.join(cons, 'test/changelog-grammar.test.js')));
});

test('refuses to run in a clone of the framework repository', { skip: SKIP }, async (t) => {
  for (const origin of [
    'https://github.com/Poetic-Poems/poetic.git',
    'git@github.com:poetic-poems/poetic',
  ]) {
    await t.test(origin, () => {
      const base = tmpBase(t);
      const { dir: up } = makeUpstream(base);
      const { dir: cons } = makeConsumer(base, up);
      git(cons, 'remote', 'add', 'origin', origin);
      const head = git(cons, 'rev-parse', 'HEAD');

      const res = runSync(cons, ['--ref', 'main']);
      assert.strictEqual(res.status, 1);
      assert.ok(res.stderr.includes('this is a clone of the poetic framework repository'), res.stderr);
      assert.strictEqual(git(cons, 'diff', '--staged', '--name-only'), '');
      assert.strictEqual(git(cons, 'rev-parse', 'HEAD'), head);
      assert.strictEqual(readFile(cons, 'docs/GUIDE.md'), 'local guide\n');
    });
  }
});

test('first sync of a collection copied from the framework tree keeps its framework-only tests', { skip: SKIP }, (t) => {
  const base = tmpBase(t);
  const { dir: up } = makeUpstream(base);
  write(up, 'test/shared.test.js', '// a test consumers run\n');
  write(up, 'test/changelog-grammar.test.js', '// framework-only\n');
  commitAll(up, 'test: add tests');

  // "Use this template" or clone + rewire: the whole framework tree, its own
  // origin, the tooling the framework-only tests cover, and no .poetic-version.
  const cons = path.join(base, 'collection');
  initRepo(cons);
  fs.mkdirSync(path.join(cons, 'scripts'), { recursive: true });
  fs.copyFileSync(SCRIPT_SRC, path.join(cons, 'scripts', 'sync-framework.sh'));
  write(cons, 'lib/changelog-grammar.sh', '# framework-only tooling\n');  // sync-guard: ignore (a fixture)
  write(cons, 'test/shared.test.js', '// a test consumers run\n');
  write(cons, 'test/changelog-grammar.test.js', '// framework-only\n');
  commitAll(cons, 'Initial commit');
  git(cons, 'remote', 'add', 'origin', 'https://github.com/someone/my-poems.git');
  git(cons, 'config', `url.${up}.insteadOf`, POETIC_URL);

  const res = runSync(cons, []);
  assert.strictEqual(res.status, 0, res.stderr);
  assert.match(readFile(cons, '.poetic-version'), /^commit=[0-9a-f]{40}$/m);
  assert.ok(res.stdout.includes(
    'kept    test/changelog-grammar.test.js (framework-only; this repo has lib/changelog-grammar.sh)'), // sync-guard: ignore
  res.stdout);
  assert.strictEqual(readFile(cons, 'test/changelog-grammar.test.js'), '// framework-only\n');
  assert.doesNotMatch(git(cons, 'diff', '--staged', '--name-only'), /changelog/);
});

// The guard for the exclusion above: a file the sync delivers must not reach
// for a repository file the sync does not deliver, or it fails in every
// consumer (a test's `npm test` on a missing file, a script on a missing
// `source`). It reads this repository's own sources, so it runs only here; in
// a consumer (marked by the .poetic-version file the sync writes) the excluded
// files are already gone.
const IS_CONSUMER_REPO = fs.existsSync(path.join(REPO_ROOT, '.poetic-version'));

// A line carrying this marker is not scanned: use it for a path that names a
// fixture or a deliberate mention, not a file the line needs at run time.
const GUARD_OPT_OUT = 'sync-guard: ignore';

function bashArray(script, name) {
  const m = script.match(new RegExp(`^${name}=\\(\\n([\\s\\S]*?)^\\)`, 'm'));
  assert.ok(m, `${name}=( … ) not found in scripts/sync-framework.sh`);
  return m[1].split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
}

function isFile(rel) {
  try {
    return fs.statSync(path.join(REPO_ROOT, rel)).isFile();
  } catch {
    return false;
  }
}

function walk(rel) {
  const abs = path.join(REPO_ROOT, rel);
  if (!fs.existsSync(abs)) return [];
  if (!fs.statSync(abs).isDirectory()) return [rel];
  return fs.readdirSync(abs).flatMap((name) => walk(`${rel}/${name}`));
}

const JS_EXT = /\.(?:js|mjs|cjs)$/;
const SHELL_EXT = /\.(?:sh|bash)$/;

function isScanned(rel) {
  if (JS_EXT.test(rel) || SHELL_EXT.test(rel) || /\.ya?ml$/.test(rel) && rel.startsWith('.github/')) {
    return true;
  }
  // Extensionless executables such as scripts/new-poem.
  return !path.basename(rel).includes('.')
    && fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8').startsWith('#!');
}

function stripComments(rel, text) {
  const lines = text.split('\n').filter((l) => !l.includes(GUARD_OPT_OUT));
  if (JS_EXT.test(rel)) {
    return lines.join('\n')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|\s)\/\/.*$/gm, '$1');
  }
  return lines.filter((l) => !/^\s*#/.test(l)).join('\n');
}

// The repository files a reference may mean, in the order Node and the
// shell would try them.
function resolveCandidates(target) {
  const t = path.posix.normalize(target).replace(/\/$/, '');
  return [t, ...['.js', '.mjs', '.cjs', '.json', '.sh'].map((e) => t + e), `${t}/index.js`];
}

// Every repository-relative path `code` (from the file at `rel`) refers to.
function references(rel, code) {
  const dir = path.posix.dirname(rel);
  const fromFile = (p) => path.posix.join(dir, p);
  const out = [];
  // scripts/x and lib/x however they are written: a bare string, './scripts/x',
  // '../scripts/x', `${REPO_ROOT}/scripts/x`, "$ROOT/lib/x.sh", 'bash scripts/x'.
  for (const [, top, name] of code.matchAll(/(?<![\w.-])(scripts|lib)\/([\w./-]+)/g)) {
    out.push(`${top}/${name}`);
  }
  // path.join(anything, 'scripts', 'x') and the like.
  for (const [, top, name] of code.matchAll(/['"`](scripts|lib)['"`]\s*,\s*['"`]([^'"`]+)['"`]/g)) {
    out.push(`${top}/${name}`);
  }
  // Relative require/import, resolved from the requiring file.
  for (const [, spec] of code.matchAll(/(?:require\s*\(|import\s*\(|\bfrom)\s*['"`](\.{1,2}\/[^'"`]+)['"`]/g)) {
    out.push(fromFile(spec));
  }
  // path.join(__dirname, 'a', 'b') and `${__dirname}/a/b`.
  for (const [, args] of code.matchAll(/__dirname\s*,((?:\s*['"`][^'"`]+['"`]\s*,?)+)/g)) {
    const parts = [...args.matchAll(/['"`]([^'"`]+)['"`]/g)].map((m) => m[1]);
    out.push(fromFile(parts.join('/')));
  }
  for (const [, rest] of code.matchAll(/\$\{__dirname\}\/([^`'"\s]+)/g)) {
    out.push(fromFile(rest));
  }
  return out;
}

test('every synced file only reaches repository files the sync also delivers', {
  skip: IS_CONSUMER_REPO && 'consumer repo: checks the framework\'s own FRAMEWORK_PATHS against its sources',
}, () => {
  const script = fs.readFileSync(SCRIPT_SRC, 'utf8');
  const synced = bashArray(script, 'FRAMEWORK_PATHS');
  const excluded = bashArray(script, 'FRAMEWORK_EXCLUDE');
  const isExcluded = (rel) => excluded.includes(rel);
  const isSynced = (rel) => !isExcluded(rel)
    && synced.some((p) => rel === p || rel.startsWith(`${p}/`));

  for (const rel of excluded) {
    assert.ok(fs.existsSync(path.join(REPO_ROOT, rel)),
      `FRAMEWORK_EXCLUDE lists ${rel}, which no longer exists: drop the entry`);
    assert.ok(isFile(rel),
      `FRAMEWORK_EXCLUDE lists ${rel}, a directory: the sync removes entries one file at a time`);
    assert.ok(synced.some((p) => rel.startsWith(`${p}/`)),
      `FRAMEWORK_EXCLUDE lists ${rel}, which is not inside a FRAMEWORK_PATHS directory`);
  }

  const marker = script.match(/^TOOLING_MARKER="([^"]+)"/m);
  assert.ok(marker, 'TOOLING_MARKER="…" not found in scripts/sync-framework.sh');
  assert.ok(isFile(marker[1]) && !isSynced(marker[1]),
    `TOOLING_MARKER ${marker[1]} must be a framework file that the sync does not deliver`);

  const problems = new Set();
  for (const rel of synced.flatMap(walk)) {
    if (!isSynced(rel) || !isScanned(rel)) continue;
    const code = stripComments(rel, fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8'));
    for (const target of references(rel, code)) {
      // Only a file this repository has counts: a path that names nothing
      // here is a fixture the code builds elsewhere, not a dependency.
      const hit = resolveCandidates(target).find(isFile);
      if (hit && !isSynced(hit)) problems.add(`${rel} → ${hit}`);
    }
  }
  assert.deepStrictEqual([...problems], [],
    'these synced files need repository files consumers do not receive; add the '
    + 'file to FRAMEWORK_EXCLUDE in scripts/sync-framework.sh, sync what it needs, or '
    + `mark a line that only names a path with "${GUARD_OPT_OUT}"`);
});

test('rejects an unknown argument', { skip: SKIP }, (t) => {
  const base = tmpBase(t);
  const { dir: up } = makeUpstream(base);
  const { dir: cons } = makeConsumer(base, up);

  const res = runSync(cons, ['--bogus']);
  assert.strictEqual(res.status, 1);
  assert.ok(res.stderr.includes('Unknown argument: --bogus'), res.stderr);
});

test('fails clearly when the requested ref does not exist', { skip: SKIP }, (t) => {
  const base = tmpBase(t);
  const { dir: up } = makeUpstream(base);
  const { dir: cons } = makeConsumer(base, up);

  const res = runSync(cons, ['--ref', 'no-such-ref']);
  assert.strictEqual(res.status, 1);
  assert.ok(res.stderr.includes("ref 'no-such-ref' not found"), res.stderr);
});
