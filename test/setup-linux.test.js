'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { REPO_ROOT } = require('../src/tools/repo-root');

const SCRIPT = path.join(REPO_ROOT, 'scripts', 'setup-linux.sh');

function runWrapper(t, { pin, hasNvm = true, missingVersion = '' } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-linux-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'checkout with spaces');
  const home = path.join(base, 'home');
  fs.mkdirSync(path.join(repo, 'scripts'), { recursive: true });
  fs.mkdirSync(home);
  const script = path.join(repo, 'scripts', 'setup-linux.sh');
  fs.copyFileSync(SCRIPT, script);
  if (pin !== undefined) fs.writeFileSync(path.join(repo, '.nvmrc'), `${pin}\n`);
  if (hasNvm) {
    fs.mkdirSync(path.join(home, '.nvm'));
    // Use a fake nvm function so tests need no installation or downloads.
    // The unpinned `node` alias selects another installed Node version.
    fs.writeFileSync(path.join(home, '.nvm', 'nvm.sh'), `
      nvm() {
        [ "$1" = use ] || return 2
        if [ "$2" = "$MISSING_VERSION" ]; then return 3; fi
        case "$2" in
          node) export SELECTED_NODE=24 ;;
          *) export SELECTED_NODE="$2" ;;
        esac
      }
    `);
  }
  return spawnSync('bash', [script, 'bash', '-c', 'printf "%s\\n%s" "$SELECTED_NODE" "$1"', 'test', 'hello world'], {
    // Run from outside the fixture checkout: .nvmrc belongs to the wrapper.
    cwd: base,
    env: { ...process.env, HOME: home, SELECTED_NODE: 'system', MISSING_VERSION: missingVersion },
    encoding: 'utf8',
  });
}

test('setup-linux selects the checkout pin rather than the newest installed Node', (t) => {
  const res = runWrapper(t, { pin: '22' });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, '22\nhello world');
});

test('setup-linux reads a custom consumer pin', (t) => {
  const res = runWrapper(t, { pin: '23' });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, '23\nhello world');
});

test('setup-linux keeps the unpinned consumer behavior', (t) => {
  const res = runWrapper(t);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, '24\nhello world');
});

test('setup-linux does not run with the wrong Node when the pin is unavailable', (t) => {
  const res = runWrapper(t, { pin: '22', missingVersion: '22' });
  assert.notEqual(res.status, 0);
  assert.equal(res.stdout, '');
  assert.match(res.stderr, /nvm install 22/);
});

test('setup-linux reports an empty pin instead of falling back silently', (t) => {
  const res = runWrapper(t, { pin: '' });
  assert.notEqual(res.status, 0);
  assert.equal(res.stdout, '');
  assert.match(res.stderr, /empty \.nvmrc/);
});

test('setup-linux remains a pass-through without nvm', (t) => {
  const res = runWrapper(t, { pin: '22', hasNvm: false });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, 'system\nhello world');
});
