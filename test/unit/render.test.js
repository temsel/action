'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const render = require('../../src/render');

// What `temsel --json` really said on the changes of test/scenario.sh.
const said = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', `${name}.json`), 'utf8'));
const at = { blob: 'https://github.com/o/r/blob/abc', run: 'https://github.com/o/r/actions/runs/1', version: 'temsel 0.2.0' };

test('a broken test is named with its place, its message and how to see it', () => {
  const body = render.markdown(said('block'), at);
  assert.ok(body.startsWith(render.MARK));
  assert.match(body, /### ⛔ Temsel: BLOCK/);
  assert.match(body, /<b>BROKE<\/b> · 1 test passes on main and fails with the change/);
  assert.match(body, /\[`tests\/test_cart\.py::test_total_counts_quantity`\]\(https:\/\/github\.com\/o\/r\/blob\/abc\/tests\/test_cart\.py#L7\)/);
  assert.match(body, /AssertionError: assert 900 == 1800/);
  assert.match(body, /see it: `python3 -m pytest -q tests\/test_cart\.py::test_total_counts_quantity`/);
  assert.match(body, /4 tests as before/);
  assert.match(body, /ran 1 of 2 test files/);
});

test('a change that nothing holds against is one short comment', () => {
  const body = render.markdown(said('allow'), at);
  assert.match(body, /### ✅ Temsel: ALLOW/);
  assert.match(body, /Nothing that passed is broken, no test was taken away or weakened, and every changed file of code was opened by a test\./);
  assert.doesNotMatch(body, /<details/);
});

test('weakened tests say how, and unread files are linked', () => {
  const weakened = render.markdown(said('weakened'), at);
  assert.match(weakened, /### 👀 Temsel: REVIEW/);
  assert.match(weakened, /<b>WEAKENED<\/b> · 2 tests were changed/);
  assert.match(weakened, /test_show_pads_cents`\]\([^)]*test_money\.py#L5\) \(changed\)/);
  const unread = render.markdown(said('unread'), at);
  assert.match(unread, /<b>UNREAD<\/b> · 1 changed file was never opened by the tests/);
  assert.match(unread, /\[`shop\/report\.py`\]\(https:\/\/github\.com\/o\/r\/blob\/abc\/shop\/report\.py\)/);
});

test('without a place to link to there are no links', () => {
  const body = render.markdown(said('block'), {});
  assert.doesNotMatch(body, /\]\(/);
  assert.match(body, /- `tests\/test_cart\.py::test_total_counts_quantity`/);
});

test('where reads cannot be watched, ALLOW does not claim that every file was opened', () => {
  const result = said('allow');
  result.unread = null;
  const body = render.markdown(result, at);
  assert.match(body, /Nothing that passed is broken and no test was taken away or weakened\./);
  assert.match(body, /cannot be noted on this system/);
});

test('a change that no test reads gets no ALLOW: there is nothing to judge', () => {
  // A line added to CHANGELOG.md, which no test opens. The tests say the same
  // because none of them depends on it, and that is no finding about the change.
  const result = said('changelog');
  assert.equal(result.decision, null);
  const body = render.markdown(result, at);
  assert.match(body, /### Temsel: nothing to judge\n\nNo test reads what this change touches, so the tests say nothing about it\./);
  assert.doesNotMatch(body, /ALLOW|✅|Nothing differs|every changed file/);
  assert.match(body, /1 file, 1 line against main/);
  const log = render.text(result);
  assert.match(log, /^No test reads what this change touches, so the tests say nothing about it\.  \(\d/m);
  assert.doesNotMatch(log, /ALLOW|Nothing differs/);
  assert.deepEqual(render.annotations(result), []);
});

test('ALLOW says that every changed file of code was opened only where code changed', () => {
  // A new README, and the tests ran on it: nothing is claimed about code, since none changed.
  const docs = said('docs');
  assert.equal(docs.changed.code, 0);
  const body = render.markdown(docs, at);
  assert.match(body, /### ✅ Temsel: ALLOW\n\nNothing that passed is broken and no test was taken away or weakened\.\n/);
  assert.doesNotMatch(body, /every changed file of code/);
  // A Temsel before 0.2.2 does not count the files of code: then the sentence is as it was.
  const older = said('allow');
  delete older.changed.code;
  assert.match(render.markdown(older, at), /and every changed file of code was opened by a test\./);
});

test('a test whose name is gone is not said to be deleted', () => {
  const result = said('weakened');
  assert.match(result.reasons[0].text, /changed, renamed, removed or skipped/);
  result.checks[0].weakened[0].how = 'renamed or removed';
  assert.match(render.markdown(result, at), /test_show_pads_cents`\]\([^)]*\) \(renamed or removed\)/);
  const mark = render.annotations(result)[0];
  assert.match(mark.message, /^A test of main with this name is no longer here: it was renamed or removed\. As main has it, it fails on the changed code: /);
  assert.doesNotMatch(render.markdown(result, at) + mark.message, /deleted/);
});

test('long lists are cut, and say how much is left out', () => {
  const result = said('block');
  const one = result.checks[0].broke[0];
  result.checks[0].broke = Array.from({ length: 30 }, (_, n) => ({ ...one, test: `${one.test}_${n}` }));
  result.checks[0].counts.broke = 41;
  const body = render.markdown(result, at);
  assert.equal(body.match(/see it:/g).length, 8);
  assert.match(body, /… and 33 more/);
  assert.ok(body.length < 60000);
});

test('what a test printed cannot break out of the comment', () => {
  const result = said('block');
  result.checks[0].broke[0].message = 'a\n```\n</details><script>x</script>';
  result.reasons[0].text = 'x <b> y';
  const body = render.markdown(result, at);
  assert.doesNotMatch(body, /^\s*```\n\s*<\/details><script>/m);
  assert.match(body, /x &lt;b&gt; y/);
  assert.equal(body.match(/```/g).length, 2);
});

test('nothing to judge, and no tests found', () => {
  const none = { look: 1, decision: null, passed: true, reasons: [{ code: 'no-change', text: 'nothing differs from main' }], base: { name: 'main', commit: 'abcdef123456' }, changed: { files: 0, lines: 0, paths: [] }, checks: [], unread: [], ms: 12 };
  assert.match(render.markdown(none, at), /Temsel: nothing to judge\n\nNothing differs from main, so there is nothing to judge; the tests pass\./);
  const lost = { look: 1, decision: null, signed: false, reasons: [{ code: 'no-tests-found', text: 'temsel found no way…' }] };
  assert.match(render.markdown(lost, at), /Temsel: no tests found\n\n.*`run` input/);
});

test('the log reads like temsel itself', () => {
  const log = render.text(said('block'));
  assert.match(log, /^temsel: `python3 -m pytest -q -rA` \(from pyproject\.toml\)$/m);
  assert.match(log, /^BROKE     1 test passes on main and fails with the change$/m);
  assert.match(log, /^    tests\/test_cart\.py::test_total_counts_quantity  tests\/test_cart\.py:7$/m);
  assert.match(log, /^BLOCK: 1 test passes on main and fails with the change  \(\d/m);
  assert.match(render.text(said('allow')), /^ALLOW: Nothing that passed is broken/m);
});

test('marks are put on the files, and survive odd characters', () => {
  const broke = render.annotations(said('block'));
  assert.deepEqual(broke.map((m) => [m.level, m.file, m.line, m.title]), [['error', 'tests/test_cart.py', 7, 'Temsel: BROKE']]);
  const unread = render.annotations(said('unread'));
  assert.deepEqual(unread.map((m) => [m.level, m.file]), [['warning', 'shop/report.py']]);
  assert.equal(render.annotations(said('weakened')).length, 2);
  assert.equal(
    render.command({ level: 'error', file: 'a,b:c.py', line: 3, title: 'T: x', message: '100%\nno' }),
    '::error file=a%2Cb%3Ac.py,line=3,title=T%3A x::100%25%0Ano',
  );
});

test('a commit is given the name a person knows', () => {
  const result = said('block');
  const sha = '0123456789abcdef0123456789abcdef01234567';
  result.base.name = sha;
  result.reasons[0].text = `1 test passes on ${sha} and fails with the change`;
  render.rename(result, sha, 'develop');
  assert.equal(result.base.name, 'develop');
  assert.equal(result.reasons[0].text, '1 test passes on develop and fails with the change');
});

test('tests that fail without the rest of the change are said, closed, under any conclusion', () => {
  // A fix with two new tests: one fails without the fix, one passes without it too.
  const result = said('fix');
  assert.equal(result.decision, 'ALLOW');
  const body = render.markdown(result, at);
  assert.match(body, /### ✅ Temsel: ALLOW/);
  assert.match(body, /<details>\n<summary>1 test that the change adds or edits fails without the rest of it<\/summary>\n\n- \[`tests\/test_money\.py::test_show_less_than_nothing`\]\(https:\/\/github\.com\/o\/r\/blob\/abc\/tests\/test_money\.py#L13\)\n  ```\n  AssertionError: assert '-1\.95 EUR' == '-0\.05 EUR'/);
  // Beside a test that needs the change, one that does not is no reason to look.
  assert.match(body, /<details>\n<summary>1 new test passes without the rest of the change too<\/summary>\n\n- `tests\/test_money\.py::test_show_nothing`/);
  assert.doesNotMatch(body, /NO PROOF|<details open>/);
  const log = render.text(result);
  assert.match(log, /^proof     1 test that the change adds or edits fails without the rest of it$/m);
  assert.match(log, /^note      1 new test passes without the rest of the change too\n    tests\/test_money\.py::test_show_nothing$/m);
  assert.match(log, /^ALLOW: /m);
  assert.deepEqual(render.annotations(result), []);
});

test('new tests that all pass without the rest of the change are a reason to look', () => {
  const result = said('noproof');
  assert.equal(result.decision, 'REVIEW');
  const body = render.markdown(result, at);
  assert.match(body, /### 👀 Temsel: REVIEW/);
  assert.match(body, /<details open>\n<summary><b>NO PROOF<\/b> · 1 new test passes without the rest of the change too, and no test fails without it, so the tests do not show that the change does anything<\/summary>\n\n- `tests\/test_cart\.py::test_total_of_one`/);
  // Said once, as the reason, and not again below.
  assert.equal(body.match(/test_total_of_one/g).length, 1);
  const log = render.text(result);
  assert.match(log, /^NO PROOF  1 new test passes without the rest of the change too/m);
  assert.match(log, /^REVIEW: 1 new test passes without the rest of the change too.*\(\d/m);
});

test('new tests that do not run without the rest of the change are a note, and long lists are cut', () => {
  const result = said('fix');
  const w = result.checks[0].without_change;
  w.counts = { fail: 20, pass: 12, not_run: 3 };
  w.fail = Array.from({ length: 20 }, (_, n) => ({ ...w.fail[0], test: `${w.fail[0].test}_${n}` }));
  w.pass = Array.from({ length: 12 }, (_, n) => `tests/test_money.py::test_${n}`);
  const body = render.markdown(result, at);
  assert.match(body, /<summary>20 tests that the change adds or edits fail without the rest of it<\/summary>/);
  assert.match(body, /… and 12 more/);
  assert.match(body, /<summary>12 new tests pass without the rest of the change too<\/summary>/);
  assert.match(body, /… and 4 more/);
  assert.match(body, /Note: 3 new tests do not run without the rest of the change \(their file of tests does not load there, or they are passed over\), so nothing says whether they need it/);
});

test('an answer of a Temsel that does not ask this says nothing of it', () => {
  const body = render.markdown(said('allow'), at) + render.text(said('weakened'));
  assert.doesNotMatch(body, /without the rest of/);
});

test('a reason that this action has no word for is still said', () => {
  const result = said('noproof');
  result.reasons = [{ code: 'something-new', text: 'a thing a later Temsel found' }];
  const body = render.markdown(result, at);
  assert.match(body, /<b>SOMETHING NEW<\/b> · a thing a later Temsel found/);
  assert.match(render.text(result), /^REVIEW: a thing a later Temsel found/m);
});
