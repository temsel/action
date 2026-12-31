'use strict';
// The action around Temsel: what it asks of Temsel and of GitHub on a pull
// request. Temsel is a stand-in that answers with what it once really said
// (test/data), and GitHub is a small server that notes what it is asked.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn, execFileSync } = require('node:child_process');

const here = path.join(__dirname, '..');
const main = path.join(here, '..', 'src', 'main.js');
const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();

async function withGitHub(existing, work) {
  const asked = [];
  const server = http.createServer((request, answer) => {
    let body = '';
    request.on('data', (piece) => { body += piece; });
    request.on('end', () => {
      asked.push({ method: request.method, url: request.url, auth: request.headers.authorization, body: body ? JSON.parse(body) : null });
      answer.setHeader('content-type', 'application/json');
      if (request.method === 'GET') return answer.end(JSON.stringify(existing === 'forbidden' ? [] : existing));
      if (existing === 'forbidden') {
        answer.statusCode = 403;
        return answer.end(JSON.stringify({ message: 'Resource not accessible by integration' }));
      }
      answer.statusCode = request.method === 'POST' ? 201 : 200;
      return answer.end(JSON.stringify({ html_url: 'https://github.com/o/r/pull/7#issuecomment-1' }));
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  try {
    await work(`http://127.0.0.1:${server.address().port}`, asked);
  } finally {
    server.close();
  }
}

/** Starts the action in a repository checked out as a pull request is: on the commit that merges it. */
function act({ api = 'http://127.0.0.1:1', data = 'block', exit = 1, inputs = {}, eventName = 'pull_request' } = {}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'temsel-action-main-'));
  const repo = path.join(temp, 'repo');
  fs.mkdirSync(repo);
  const quiet = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
  Object.assign(process.env, quiet);
  git(repo, 'init', '-q', '-b', 'develop');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'first');
  const target = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'checkout', '-q', '-b', 'feature');
  fs.writeFileSync(path.join(repo, 'b.txt'), 'b\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'the change');
  const head = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'checkout', '-q', '--detach', 'develop');
  git(repo, 'merge', '-q', '--no-ff', '-m', 'Merge', 'feature');
  const merge = git(repo, 'rev-parse', 'HEAD');

  // What Temsel says when it is given a commit: the commit where a name would be.
  const said = JSON.parse(fs.readFileSync(path.join(here, 'data', `${data}.json`), 'utf8'));
  if (eventName === 'pull_request' && !inputs.base) {
    for (const reason of said.reasons) reason.text = reason.text.split(' main ').join(` ${target} `);
    said.base.name = target;
  }
  const files = Object.fromEntries(['json', 'asked', 'output', 'summary', 'event'].map((name) => [name, path.join(temp, name)]));
  fs.writeFileSync(files.json, JSON.stringify(said));
  for (const name of ['asked', 'output', 'summary']) fs.writeFileSync(files[name], '');
  fs.writeFileSync(files.event, JSON.stringify(eventName === 'pull_request'
    ? { pull_request: { number: 7, base: { ref: 'develop' }, head: { sha: head, repo: { full_name: 'fork/r' } } } }
    : { ref: 'refs/heads/develop' }));
  const env = {
    ...process.env, ...quiet,
    TEMSEL_BIN: path.join(here, 'stub-temsel.sh'), STUB_JSON: files.json, STUB_ASKED: files.asked, STUB_EXIT: String(exit),
    GITHUB_WORKSPACE: repo, GITHUB_OUTPUT: files.output, GITHUB_STEP_SUMMARY: files.summary, GITHUB_EVENT_NAME: eventName,
    GITHUB_EVENT_PATH: files.event, GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '1', GITHUB_SHA: merge, GITHUB_API_URL: api,
    RUNNER_TEMP: temp, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1',
    'INPUT_GITHUB-TOKEN': 'secret-token', INPUT_COMMENT: 'true', 'INPUT_FAIL-ON': 'block',
  };
  for (const [name, value] of Object.entries(inputs)) env[`INPUT_${name.toUpperCase()}`] = value;
  return new Promise((done) => {
    const child = spawn(process.execPath, [main], { cwd: repo, env });
    let log = '';
    child.stdout.on('data', (piece) => { log += piece; });
    child.stderr.on('data', (piece) => { log += piece; });
    child.on('close', (code) => done({
      code, log, target, head, merge,
      outputs: fs.readFileSync(files.output, 'utf8'),
      summary: fs.readFileSync(files.summary, 'utf8'),
      asked: fs.readFileSync(files.asked, 'utf8').trim(),
    }));
  });
}

test('on a pull request Temsel is given the target as the base, and the conclusion is written as a comment', async () => {
  await withGitHub([{ id: 5, body: 'something else' }], async (api, asked) => {
    const done = await act({ api });
    assert.equal(done.code, 1, done.log);
    assert.equal(done.asked, `--json --base ${done.target}`);
    assert.deepEqual(asked.map((one) => `${one.method} ${one.url}`), ['GET /repos/o/r/issues/7/comments?per_page=100&page=1', 'POST /repos/o/r/issues/7/comments']);
    assert.equal(asked[1].auth, 'Bearer secret-token');
    const body = asked[1].body.body;
    assert.match(body, /^<!-- temsel-action -->\n### ⛔ Temsel: BLOCK/);
    // The name of the branch, where Temsel was given a commit.
    assert.match(body, /1 test passes on develop and fails with the change/);
    assert.doesNotMatch(body, new RegExp(done.target));
    // The files of a pull request from a fork are linked in the fork, at its head.
    assert.ok(body.includes(`https://github.com/fork/r/blob/${done.head}/tests/test_cart.py#L7`));
    assert.match(done.outputs, /^decision=BLOCK$/m);
    assert.match(done.outputs, /^comment-url=https:\/\/github\.com\/o\/r\/pull\/7#issuecomment-1$/m);
    assert.equal(done.summary, body);
    assert.match(done.log, /^::error file=tests\/test_cart\.py,line=7,title=Temsel%3A BROKE::/m);
    assert.match(done.log, /^::error title=Temsel::BLOCK: 1 test passes on develop/m);
    assert.doesNotMatch(done.log, /secret-token/);
  });
});

test('the comment that is there is changed, and no second one is written', async () => {
  await withGitHub([{ id: 5, body: 'x' }, { id: 9, body: '<!-- temsel-action -->\nold' }], async (api, asked) => {
    const done = await act({ api, data: 'allow', exit: 0 });
    assert.equal(done.code, 0, done.log);
    assert.deepEqual(asked.map((one) => `${one.method} ${one.url}`), ['GET /repos/o/r/issues/7/comments?per_page=100&page=1', 'PATCH /repos/o/r/issues/comments/9']);
    assert.match(asked[1].body.body, /Temsel: ALLOW/);
  });
});

test('a token that may not write says so, and the step goes on', async () => {
  await withGitHub('forbidden', async (api) => {
    const done = await act({ api, data: 'weakened', exit: 4 });
    assert.equal(done.code, 0, done.log);
    assert.match(done.log, /::notice title=Temsel::The comment could not be written \(403\)/);
    assert.match(done.summary, /Temsel: REVIEW/);
  });
});

test('no comment where none is wanted, and none outside of a pull request', async () => {
  await withGitHub([], async (api, asked) => {
    const off = await act({ api, inputs: { comment: 'false', 'fail-on': 'never' } });
    assert.equal(off.code, 0, off.log);
    const push = await act({ api, data: 'allow', exit: 0, eventName: 'push' });
    assert.equal(push.code, 0, push.log);
    assert.equal(push.asked, '--json');
    assert.equal(asked.length, 0);
  });
});

test('what is asked for is handed on: the base, the command, and when to fail', async () => {
  const done = await act({ data: 'weakened', exit: 4, inputs: { base: 'v1', run: 'make check', comment: 'false', 'fail-on': 'review' } });
  assert.equal(done.asked, '--json --base v1 --run make check');
  assert.equal(done.code, 1, done.log);
  const wrong = await act({ inputs: { 'fail-on': 'sometimes', comment: 'false' } });
  assert.equal(wrong.code, 1);
  assert.match(wrong.log, /fail-on is `sometimes`; it can be block, review or never/);
});
