'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const base = require('../../src/base');

const quiet = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
Object.assign(process.env, quiet);
const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/**
 * A repository as GitHub has it: `main` with two commits, a pull request that
 * left it after the first, and the commit that merges the two.
 */
function origin() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'temsel-action-'));
  const dir = path.join(root, 'origin');
  fs.mkdirSync(dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  const commit = (file, text, message) => {
    fs.writeFileSync(path.join(dir, file), text);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', message);
    return git(dir, 'rev-parse', 'HEAD');
  };
  const first = commit('a.txt', 'a\n', 'first');
  git(dir, 'checkout', '-q', '-b', 'feature');
  const head = commit('b.txt', 'b\n', 'the change');
  git(dir, 'checkout', '-q', 'main');
  const tip = commit('c.txt', 'c\n', 'main went on');
  git(dir, 'checkout', '-q', '--detach');
  git(dir, 'merge', '-q', '--no-ff', '-m', 'Merge', 'feature');
  const merge = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'update-ref', 'refs/pull/1/merge', merge);
  git(dir, 'checkout', '-q', 'main');
  return { root, url: `file://${dir}`, first, head, tip, merge };
}

/** What `actions/checkout` leaves: one commit, nothing of the history. */
function checkout(from, ref, depth = ['--depth=1']) {
  const dir = path.join(from.root, `work-${Math.random().toString(36).slice(2)}`);
  fs.mkdirSync(dir);
  git(dir, 'init', '-q');
  git(dir, 'remote', 'add', 'origin', from.url);
  git(dir, 'fetch', '-q', '--no-tags', ...depth, 'origin', ref);
  git(dir, 'checkout', '-q', '--detach', 'FETCH_HEAD');
  return dir;
}

const event = (from) => ({ pull_request: { number: 1, base: { ref: 'main' }, head: { sha: from.head } } });

test('the usual checkout: the base is what the pull request was merged into, fetched alone', () => {
  const from = origin();
  const dir = checkout(from, 'refs/pull/1/merge');
  assert.equal(git(dir, 'rev-parse', '--is-shallow-repository'), 'true');
  const found = base.find({ dir, wish: '', eventName: 'pull_request', event: event(from), sha: from.merge });
  assert.deepEqual(found, { rev: from.tip, name: 'main' });
  assert.equal(git(dir, 'cat-file', '-t', from.tip), 'commit');
  // Its files can be read, which is all Temsel needs of it.
  assert.equal(git(dir, 'show', `${from.tip}:c.txt`), 'c');
  fs.rmSync(from.root, { recursive: true, force: true });
});

test('with the whole history there, nothing is fetched', () => {
  const from = origin();
  const dir = checkout(from, 'refs/pull/1/merge', []);
  git(dir, 'remote', 'set-url', 'origin', 'file:///nowhere');
  const found = base.find({ dir, wish: '', eventName: 'pull_request', event: event(from), sha: from.merge });
  assert.deepEqual(found, { rev: from.tip, name: 'main' });
  fs.rmSync(from.root, { recursive: true, force: true });
});

test('the head of the pull request checked out: where it left the target', () => {
  const from = origin();
  const dir = checkout(from, from.head);
  const found = base.find({ dir, wish: '', eventName: 'pull_request', event: event(from), sha: from.merge });
  assert.deepEqual(found, { rev: from.first, name: 'main' });
  fs.rmSync(from.root, { recursive: true, force: true });
});

test('a base that is asked for is taken as it is, and a push has none', () => {
  const from = origin();
  const dir = checkout(from, 'refs/heads/main');
  assert.deepEqual(base.find({ dir, wish: 'v1.2', eventName: 'pull_request', event: event(from), sha: from.merge }), { rev: 'v1.2', name: 'v1.2' });
  assert.deepEqual(base.find({ dir, wish: '', eventName: 'push', event: { ref: 'refs/heads/main' }, sha: from.tip }), { rev: null, name: null });
  fs.rmSync(from.root, { recursive: true, force: true });
});

test('a base that cannot be fetched is said, and Temsel is left to find one', () => {
  const from = origin();
  const dir = checkout(from, 'refs/pull/1/merge');
  git(dir, 'remote', 'set-url', 'origin', 'file:///nowhere');
  const found = base.find({ dir, wish: '', eventName: 'pull_request', event: event(from), sha: from.merge });
  assert.equal(found.rev, null);
  assert.match(found.note, /could not be fetched/);
  fs.rmSync(from.root, { recursive: true, force: true });
});

test('what earlier steps left is kept out of the change, and the repository is as before afterwards', () => {
  const from = origin();
  const dir = checkout(from, 'refs/heads/main');
  const exclude = path.join(dir, '.git', 'info', 'exclude');
  fs.mkdirSync(path.dirname(exclude), { recursive: true });
  fs.writeFileSync(exclude, '# mine\n*.log');
  fs.mkdirSync(path.join(dir, '.venv', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.venv', 'lib', 'x.py'), '');
  fs.writeFileSync(path.join(dir, 'odd [name]#.txt'), '');
  fs.writeFileSync(path.join(dir, 'a.log'), '');
  const left = base.leaveOut(dir);
  assert.deepEqual(left.names.sort(), ['.venv/', 'odd [name]#.txt']);
  assert.equal(git(dir, 'status', '--porcelain'), '');
  left.back();
  assert.equal(fs.readFileSync(exclude, 'utf8'), '# mine\n*.log');
  assert.match(git(dir, 'status', '--porcelain'), /\.venv/);

  // Nothing to leave out: nothing is written.
  fs.rmSync(path.join(dir, '.venv'), { recursive: true });
  fs.rmSync(path.join(dir, 'odd [name]#.txt'));
  assert.deepEqual(base.leaveOut(dir).names, []);
  assert.equal(fs.readFileSync(exclude, 'utf8'), '# mine\n*.log');
  fs.rmSync(from.root, { recursive: true, force: true });
});
