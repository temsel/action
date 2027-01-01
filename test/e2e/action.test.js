'use strict';
// The whole action, as a runner starts it, on the changes of test/scenario.sh.
// Needs python3 with pytest. Downloads Temsel, unless TEMSEL_BIN names a program.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const here = path.join(__dirname, '..');
const main = path.join(here, '..', 'src', 'main.js');

function act(scenario, inputs = {}, more = {}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'temsel-action-e2e-'));
  const repo = path.join(temp, 'repo');
  const made = spawnSync('sh', [path.join(here, 'scenario.sh'), scenario, repo], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  if (more.before) more.before(repo);
  const out = path.join(temp, 'output');
  const summary = path.join(temp, 'summary');
  const added = path.join(temp, 'path');
  for (const file of [out, summary, added]) fs.writeFileSync(file, '');
  const env = {
    ...process.env,
    GITHUB_WORKSPACE: repo,
    GITHUB_OUTPUT: out,
    GITHUB_STEP_SUMMARY: summary,
    GITHUB_PATH: added,
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_EVENT_PATH: path.join(temp, 'no-event'),
    GITHUB_REPOSITORY: 'o/r',
    GITHUB_RUN_ID: '1',
    GITHUB_SHA: 'abc',
    RUNNER_TEMP: temp,
    'INPUT_FAIL-ON': 'block',
    INPUT_COMMENT: 'true',
  };
  for (const [name, value] of Object.entries({ base: 'main', ...inputs })) env[`INPUT_${name.toUpperCase()}`] = value;
  const ran = spawnSync(process.execPath, [main], { cwd: repo, env, encoding: 'utf8' });
  const outputs = Object.fromEntries(fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
  return { code: ran.status, log: ran.stdout + ran.stderr, outputs, summary: fs.readFileSync(summary, 'utf8'), repo, path: fs.readFileSync(added, 'utf8') };
}

test('ALLOW passes', () => {
  const done = act('allow');
  assert.equal(done.code, 0, done.log);
  assert.equal(done.outputs.decision, 'ALLOW');
  assert.match(done.summary, /Temsel: ALLOW/);
  assert.equal(JSON.parse(fs.readFileSync(done.outputs.json, 'utf8')).decision, 'ALLOW');
  if (!process.env.TEMSEL_BIN) assert.match(done.path, /temsel-.*bin/);
});

test('BLOCK fails the step, names the test and marks the file', () => {
  const done = act('block');
  assert.equal(done.code, 1, done.log);
  assert.equal(done.outputs.decision, 'BLOCK');
  assert.match(done.log, /^BROKE     1 test passes on main and fails with the change$/m);
  assert.match(done.log, /^::error file=tests\/test_cart\.py,line=7,title=Temsel%3A BROKE::/m);
  assert.match(done.log, /^::error title=Temsel::BLOCK: 1 test passes on main/m);
  assert.match(done.summary, /test_total_counts_quantity/);
  assert.match(done.summary, /blob\/abc\/tests\/test_cart\.py#L7/);
});

test('REVIEW passes unless asked otherwise', () => {
  const weak = act('weakened');
  assert.equal(weak.code, 0, weak.log);
  assert.equal(weak.outputs.decision, 'REVIEW');
  assert.match(weak.summary, /WEAKENED/);
  const strict = act('weakened', { 'fail-on': 'review' });
  assert.equal(strict.code, 1, strict.log);
  assert.equal(act('block', { 'fail-on': 'never' }).code, 0);
});

test('a changed file that no test opens is said, where reads can be watched', () => {
  const done = act('unread');
  assert.equal(done.code, 0, done.log);
  if (process.platform === 'linux') {
    assert.equal(done.outputs.decision, 'REVIEW', done.log);
    assert.match(done.log, /^::warning file=shop\/report\.py,title=Temsel%3A UNREAD::/m);
  } else {
    assert.equal(done.outputs.decision, 'ALLOW', done.log);
    assert.match(done.summary, /cannot be noted on this system/);
  }
});

test('a change that no test reads is given no ALLOW', () => {
  const done = act('changelog');
  assert.equal(done.code, 0, done.log);
  assert.match(done.summary, /1 file, 1 line against main/);
  if (done.outputs.decision === '') {
    // Temsel from 0.2.2 on, where reads can be watched.
    assert.match(done.summary, /### Temsel: nothing to judge\n\nNo test reads what this change touches/);
    assert.doesNotMatch(done.summary, /ALLOW|Nothing differs/);
    assert.match(done.log, /^No test reads what this change touches/m);
  } else {
    // An older Temsel, or a system where every test ran on the change, which is an answer.
    assert.equal(done.outputs.decision, 'ALLOW', done.log);
  }
});

test('a fix whose new test fails without it is said to be shown by that test', () => {
  const done = act('fix');
  assert.equal(done.code, 0, done.log);
  assert.equal(done.outputs.decision, 'ALLOW', done.log);
  const check = JSON.parse(fs.readFileSync(done.outputs.json, 'utf8')).checks[0];
  // Temsel from 0.2.3 on runs the tests of the change without the rest of it.
  if (check.without_change) {
    assert.match(done.summary, /<summary>1 test that the change adds or edits fails without the rest of it<\/summary>/);
    assert.match(done.summary, /test_show_less_than_nothing`\]\([^)]*test_money\.py#L13\)/);
    assert.match(done.summary, /<summary>1 new test passes without the rest of the change too<\/summary>/);
    assert.match(done.log, /^proof     1 test that the change adds or edits fails without the rest of it$/m);
  } else {
    assert.doesNotMatch(done.summary, /without the rest of/);
  }
});

test('new tests that pass without the change too are a reason to look, and the step passes', () => {
  const done = act('noproof');
  assert.equal(done.code, 0, done.log);
  const check = JSON.parse(fs.readFileSync(done.outputs.json, 'utf8')).checks[0];
  if (check.without_change) {
    assert.equal(done.outputs.decision, 'REVIEW', done.log);
    assert.match(done.summary, /<b>NO PROOF<\/b> · 1 new test passes without the rest of the change too/);
    assert.match(done.summary, /- `tests\/test_cart\.py::test_total_of_one`/);
    assert.equal(act('noproof', { 'fail-on': 'review' }).code, 1);
  } else {
    assert.equal(done.outputs.decision, 'ALLOW', done.log);
  }
});

test('what earlier steps left in the directory is not taken for the change', () => {
  const done = act('docs', {}, {
    before(repo) {
      fs.mkdirSync(path.join(repo, 'build', 'lib'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'build', 'lib', 'made.py'), 'x = 1\n');
    },
  });
  assert.equal(done.code, 0, done.log);
  assert.equal(done.outputs.decision, 'ALLOW', done.log);
  assert.match(done.log, /left out.*build\//);
  assert.match(done.summary, /1 file, 1 line against main/);
  assert.ok(fs.existsSync(path.join(done.repo, 'build', 'lib', 'made.py')));
  const exclude = path.join(done.repo, '.git', 'info', 'exclude');
  assert.ok(!fs.existsSync(exclude) || !fs.readFileSync(exclude, 'utf8').includes('build'));
});

test('a repository in which no tests are found fails, and says what to set', () => {
  const done = act('docs', {}, {
    before(repo) {
      spawnSync('git', ['rm', '-q', '-r', 'tests', 'pyproject.toml'], { cwd: repo });
      spawnSync('git', ['commit', '-q', '-m', 'no tests'], { cwd: repo });
    },
  });
  assert.equal(done.code, 1, done.log);
  assert.match(done.summary, /no tests found/);
  assert.match(done.log, /::error title=Temsel::/);
});

test('the `run` input is the command that is run', () => {
  const done = act('block', { run: 'python3 -m pytest -q -rA tests/test_money.py' });
  assert.equal(done.code, 0, done.log);
  assert.match(done.summary, /tests\/test_money\.py<\/code> \(from --run\)/);
});

test('outside of a git repository the step says what is missing', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'temsel-action-none-'));
  const ran = spawnSync(process.execPath, [main], { cwd: temp, env: { ...process.env, GITHUB_WORKSPACE: temp, GIT_CEILING_DIRECTORIES: temp, TEMSEL_BIN: 'temsel' }, encoding: 'utf8' });
  assert.equal(ran.status, 1);
  assert.match(ran.stdout, /is not a git repository.*actions\/checkout/);
});
