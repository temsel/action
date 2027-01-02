'use strict';
// What Temsel said, as JSON, turned into what a person reads: a comment on the
// pull request, lines for the log, and marks on the changed files.
// Nothing here runs a program or asks the network.

const MARK = '<!-- temsel-action -->';
const WORDS = 'https://github.com/temsel/temsel/blob/main/docs/first-run.md#what-it-says';
const MOST = 8;

const SIGN = { ALLOW: '✅', REVIEW: '👀', BLOCK: '⛔' };

// A reason's code, the word a person sees for it, and where its details are.
const KINDS = {
  'broke': { word: 'BROKE', list: 'broke', level: 'error' },
  'new-tests-fail': { word: 'NEW FAIL', list: 'new_failing', level: 'error' },
  'weakened': { word: 'WEAKENED', list: 'weakened', level: 'warning' },
  'old-tests-do-not-run': { word: 'UNKNOWN' },
  'gone': { word: 'GONE', list: 'gone' },
  'skipped': { word: 'SKIPPED', list: 'skipped' },
  'flaky': { word: 'FLAKY', list: 'flaky' },
  'base-fails': { word: 'UNKNOWN' },
  'not-run': { word: 'NOT RUN' },
  'unread': { word: 'UNREAD', level: 'warning' },
  'new-tests-pass-without-change': { word: 'NO PROOF' },
};

// Codes that say why there is no conclusion: the sentence under the heading says it.
const SILENT = new Set(['no-change', 'nothing-read', 'no-tests-found']);

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

function seconds(ms) {
  if (typeof ms !== 'number') return '';
  if (ms < 10000) return `${(ms / 1000).toFixed(1)} s`;
  if (ms < 120000) return `${Math.round(ms / 1000)} s`;
  return `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`;
}

function clip(text, most) {
  const s = String(text ?? '');
  return s.length > most ? `${s.slice(0, most - 1)}…` : s;
}

/** One finding of a check, whatever shape it has in the JSON. */
function item(entry) {
  if (typeof entry === 'string') return { name: entry };
  return {
    name: entry.test || entry.name || '',
    file: entry.file || null,
    line: Number.isInteger(entry.line) ? entry.line : null,
    how: entry.how || null,
    message: entry.message || '',
    repro: entry.repro || '',
  };
}

/**
 * The same answer for the comment, the log and the marks:
 * `sections` are the reasons with their details, `quiet` is what needs no look.
 */
function model(result) {
  const checks = Array.isArray(result.checks) ? result.checks : [];
  const reasons = Array.isArray(result.reasons) ? result.reasons : [];
  const sections = [];
  const seen = new Set();
  // What the tests of the change say without the rest of it (Temsel 0.2.3 on).
  const without = { fail: 0, pass: 0, not_run: 0, passing: [], failing: [] };
  for (const check of checks) {
    const w = check.without_change;
    if (!w) continue;
    for (const key of ['fail', 'pass', 'not_run']) {
      without[key] += (w.counts && w.counts[key]) || (w[key] || []).length;
    }
    without.passing.push(...(w.pass || []).map(item));
    without.failing.push(...(w.fail || []).map(item));
  }
  for (const reason of reasons) {
    // A reason this action has no word for yet is still a reason: it is said under its code.
    const known = KINDS[reason.code];
    if (!known && (!result.decision || SILENT.has(reason.code))) continue;
    const kind = known || { word: String(reason.code).replace(/-/g, ' ').toUpperCase() };
    const section = { code: reason.code, word: kind.word, level: kind.level || null, text: reason.text, items: [], total: 0 };
    if (!seen.has(reason.code)) {
      seen.add(reason.code);
      if (reason.code === 'unread') {
        section.items = (result.unread || []).map(item);
        section.total = section.items.length;
      } else if (reason.code === 'new-tests-pass-without-change') {
        section.items = without.passing;
        section.total = without.pass;
      } else if (kind.list) {
        for (const check of checks) {
          section.items.push(...(check[kind.list] || []).map(item));
          section.total += (check.counts && check.counts[kind.list]) || (check[kind.list] || []).length;
        }
      }
    }
    section.total = Math.max(section.total, section.items.length);
    sections.push(section);
  }

  const sum = (key) => checks.reduce((n, check) => n + ((check.counts && check.counts[key]) || 0), 0);
  const on = (result.base && result.base.name) || 'the base';
  const quiet = [];
  if (sum('same')) quiet.push(`${plural(sum('same'), 'test', 'tests')} as before`);
  if (sum('added')) quiet.push(plural(sum('added'), 'new test', 'new tests'));
  if (sum('fixed')) quiet.push(`${sum('fixed')} fixed`);
  if (sum('still_failing')) quiet.push(`${plural(sum('still_failing'), 'fails', 'fail')} on ${on} too`);

  // Beside tests that need the change, new tests that do not are one more thing to know.
  const proof = without.fail
    ? { text: `${plural(without.fail, 'test', 'tests')} that the change adds or edits ${without.fail === 1 ? 'fails' : 'fail'} without the rest of it`, items: without.failing, total: Math.max(without.fail, without.failing.length) }
    : null;
  const beside = without.pass && !seen.has('new-tests-pass-without-change')
    ? { text: `${plural(without.pass, 'new test passes', 'new tests pass')} without the rest of the change too`, items: without.passing, total: Math.max(without.pass, without.passing.length) }
    : null;

  const ran = [];
  const notes = [];
  if (without.not_run) {
    notes.push(without.not_run === 1
      ? '1 new test does not run without the rest of the change (its file of tests does not load there, or it is passed over), so nothing says whether it needs it'
      : `${without.not_run} new tests do not run without the rest of the change (their file of tests does not load there, or they are passed over), so nothing says whether they need it`);
  }
  for (const check of checks) {
    const change = check.change || {};
    const many = checks.length > 1 ? `${check.name}: ` : '';
    if (change.known) {
      ran.push(`${many}ran nothing, this tree was asked before`);
    } else if (check.split && typeof change.parts === 'number' && change.ran < change.parts) {
      ran.push(`${many}ran ${change.ran} of ${plural(change.parts, 'test file', 'test files')}, the others read nothing that changed`);
    } else if (!check.split && change.ran === 0 && change.watched) {
      ran.push(`${many}ran nothing, the tests read nothing that changed`);
    }
    if (check.names_tests === false) {
      notes.push(`\`${check.run}\` names no tests in what it prints, so only whether it succeeds is compared`);
    }
  }
  const changed = result.changed || {};
  if (changed.files && result.unread === null) {
    notes.push('which files the tests open cannot be noted on this system (Linux can)');
  }
  return {
    decision: result.decision || null,
    sections,
    proof,
    beside,
    quiet,
    ran,
    notes,
    on,
    commit: result.base && result.base.commit ? String(result.base.commit).slice(0, 7) : '',
    commands: checks.map((check) => ({ run: check.run, from: check.found_in || '' })),
    changed,
    time: seconds(result.ms),
    passed: result.passed,
    reasons,
  };
}

/** The first line under the heading: the conclusion in a sentence. */
function sentence(m) {
  if (m.reasons.some((reason) => reason.code === 'no-tests-found')) {
    return 'Temsel could not tell how the tests of this repository are run. Say it with the `run` input.';
  }
  if (!m.decision && m.reasons.some((reason) => reason.code === 'nothing-read')) {
    // The tests say the same as before because none of them depends on what changed.
    return 'No test reads what this change touches, so the tests say nothing about it.';
  }
  if (!m.decision) {
    const what = m.passed === false ? `the tests fail on ${m.on} itself` : 'the tests pass';
    return `Nothing differs from ${m.on}, so there is nothing to judge; ${what}.`;
  }
  if (m.decision !== 'ALLOW') return '';
  const parts = ['Nothing that passed is broken', 'no test was taken away or weakened'];
  // Said of the changed files of code, so not where there is none. A Temsel
  // before 0.2.2 does not count them, and the sentence stays as it was.
  if (m.notes.every((note) => !note.startsWith('which files')) && m.changed.code !== 0) {
    parts.push('every changed file of code was opened by a test');
  }
  return `${parts.slice(0, -1).join(', ')}${parts.length > 2 ? ',' : ''} and ${parts[parts.length - 1]}.`;
}

function code(text) {
  const s = String(text);
  // A name with a backtick in it needs a longer fence.
  return s.includes('`') ? `\`\` ${s} \`\`` : `\`${s}\``;
}

function escape(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * The comment. `at` says where the files can be seen:
 * `{ blob: 'https://github.com/o/r/blob/<sha>', run: '<address of this run>', version: 'temsel 0.2.0' }`.
 */
function markdown(result, at = {}) {
  const m = model(result);
  const out = [MARK];
  const title = m.decision || (m.reasons.some((r) => r.code === 'no-tests-found') ? 'no tests found' : 'nothing to judge');
  out.push(`### ${SIGN[m.decision] ? `${SIGN[m.decision]} ` : ''}Temsel: ${title}`, '');
  const first = sentence(m);
  if (first) out.push(first, '');

  for (const section of m.sections) {
    out.push('<details open>', `<summary><b>${section.word}</b> · ${escape(section.text)}</summary>`, '');
    for (const one of section.items.slice(0, MOST)) {
      let name = code(one.name);
      if (at.blob && one.file) {
        name = `[${name}](${at.blob}/${encodeURI(one.file)}${one.line ? `#L${one.line}` : ''})`;
      } else if (at.blob && section.code === 'unread') {
        name = `[${name}](${at.blob}/${encodeURI(one.name)})`;
      }
      out.push(`- ${name}${one.how ? ` (${one.how})` : ''}`);
      const lines = String(one.message || '').split('\n').filter((line) => line.trim()).slice(0, 3);
      if (lines.length) {
        out.push('  ```', ...lines.map((line) => `  ${clip(line.replace(/```/g, "'''"), 300)}`), '  ```');
      }
      if (one.repro && section.code !== 'weakened') out.push(`  see it: ${code(one.repro)}`);
    }
    if (section.total > MOST) out.push(`- … and ${section.total - MOST} more`);
    out.push('', '</details>', '');
  }

  // What the tests of the change say without the rest of it: closed, for whoever wants to see it.
  if (m.proof) {
    out.push('<details>', `<summary>${escape(m.proof.text)}</summary>`, '');
    for (const one of m.proof.items.slice(0, MOST)) {
      const name = at.blob && one.file ? `[${code(one.name)}](${at.blob}/${encodeURI(one.file)}${one.line ? `#L${one.line}` : ''})` : code(one.name);
      out.push(`- ${name}`);
      const lines = String(one.message || '').split('\n').filter((line) => line.trim()).slice(0, 2);
      if (lines.length) {
        out.push('  ```', ...lines.map((line) => `  ${clip(line.replace(/```/g, "'''"), 300)}`), '  ```');
      }
    }
    if (m.proof.total > MOST) out.push(`- … and ${m.proof.total - MOST} more`);
    out.push('', '</details>', '');
  }
  if (m.beside) {
    out.push('<details>', `<summary>${escape(m.beside.text)}</summary>`, '');
    for (const one of m.beside.items.slice(0, MOST)) out.push(`- ${code(one.name)}`);
    if (m.beside.total > MOST) out.push(`- … and ${m.beside.total - MOST} more`);
    out.push('', '</details>', '');
  }

  const foot = [...m.quiet, ...m.ran];
  for (const command of m.commands) {
    foot.push(`<code>${escape(command.run)}</code>${command.from ? ` (from ${escape(command.from)})` : ''}`);
  }
  if (m.changed.files) {
    foot.push(`${plural(m.changed.files, 'file', 'files')}, ${plural(m.changed.lines || 0, 'line', 'lines')} against ${escape(m.on)}${m.commit ? ` (${m.commit})` : ''}`);
  }
  if (m.time) foot.push(m.time);
  if (foot.length) out.push(`<sub>${foot.join(' · ')}</sub>`, '');
  for (const note of m.notes) out.push(`<sub>Note: ${escape(note).replace(/`([^`]*)`/g, '<code>$1</code>')}</sub>`, '');
  const by = [`<a href="${WORDS}">What the words mean</a>`];
  const version = at.version ? `, ${escape(at.version)}` : '';
  by.push(at.run ? `<a href="${at.run}">this run</a> of <a href="https://github.com/temsel/action">temsel/action</a>${version}` : `<a href="https://github.com/temsel/action">temsel/action</a>${version}`);
  out.push(`<sub>${by.join(' · ')}</sub>`);
  return `${out.join('\n')}\n`;
}

/** The same for the log of the run: plain lines, as `temsel` itself prints them. */
function text(result) {
  const m = model(result);
  const out = [];
  for (const command of m.commands) out.push(`temsel: \`${command.run}\`${command.from ? ` (from ${command.from})` : ''}`);
  if (m.changed.files) {
    out.push(`the change against ${m.on}${m.commit ? ` (${m.commit})` : ''}: ${plural(m.changed.files, 'file', 'files')}, ${plural(m.changed.lines || 0, 'line', 'lines')}`);
  }
  out.push('');
  for (const section of m.sections) {
    out.push(`${section.word.padEnd(9)} ${section.text}`);
    for (const one of section.items.slice(0, MOST)) {
      const where = one.file ? `  ${one.file}${one.line ? `:${one.line}` : ''}` : '';
      out.push(`    ${one.name}${one.how ? `  (${one.how})` : where}`);
      for (const line of String(one.message || '').split('\n').filter((l) => l.trim()).slice(0, 3)) out.push(`      ${line}`);
      if (one.repro && section.code !== 'weakened') out.push(`      see it: ${one.repro}`);
    }
    if (section.total > MOST) out.push(`    … and ${section.total - MOST} more`);
  }
  if (m.proof) out.push(`${'proof'.padEnd(9)} ${m.proof.text}`);
  if (m.beside) {
    out.push(`${'note'.padEnd(9)} ${m.beside.text}`);
    for (const one of m.beside.items.slice(0, MOST)) out.push(`    ${one.name}`);
    if (m.beside.total > MOST) out.push(`    … and ${m.beside.total - MOST} more`);
  }
  if (m.quiet.length) out.push(`${'same'.padEnd(9)} ${m.quiet.join(' · ')}`);
  for (const line of m.ran) out.push(`${'ran'.padEnd(9)} ${line.replace(/^ran /, '')}`);
  for (const note of m.notes) out.push(`${'note'.padEnd(9)} ${note}`);
  out.push('');
  const first = sentence(m);
  if (m.decision && m.decision !== 'ALLOW') {
    const more = m.sections.length > 1 ? ` (and ${m.sections.length - 1} more above)` : '';
    out.push(`${m.decision}: ${m.sections[0] ? m.sections[0].text : ''}${more}  (${m.time})`);
  } else {
    out.push(`${m.decision ? `${m.decision}: ` : ''}${first}${m.time ? `  (${m.time})` : ''}`);
  }
  return out.join('\n');
}

/** Marks on the files of the pull request. GitHub shows ten of each kind for one step. */
function annotations(result) {
  const m = model(result);
  const marks = [];
  for (const section of m.sections) {
    if (!section.level) continue;
    for (const one of section.items.slice(0, MOST)) {
      if (section.code === 'unread') {
        marks.push({ level: 'warning', file: one.name, line: null, title: 'Temsel: UNREAD', message: 'No test opened this changed file.' });
      } else if (one.file) {
        // A name that is gone says only that: taken away, or under a new name.
        const how = one.how === 'renamed or removed'
          ? `A test of ${m.on} with this name is no longer here: it was renamed or removed.`
          : `This test was ${one.how || 'changed'}.`;
        const what = section.code === 'weakened'
          ? `${how} As ${m.on} has it, it fails on the changed code: ${one.message}`
          : `${one.name}: ${one.message}`;
        marks.push({ level: section.level, file: one.file, line: one.line, title: `Temsel: ${section.word}`, message: clip(what, 600) });
      }
    }
  }
  return marks;
}

/** A mark as a line that the runner understands. */
function command(mark) {
  const data = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  const property = (s) => data(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
  const where = [`file=${property(mark.file)}`];
  if (mark.line) where.push(`line=${mark.line}`);
  where.push(`title=${property(mark.title)}`);
  return `::${mark.level} ${where.join(',')}::${data(mark.message)}`;
}

/** Puts the name a person knows (`main`) where Temsel was given a commit. */
function rename(result, rev, name) {
  if (!rev || !name || rev === name) return result;
  const swap = (s) => (typeof s === 'string' ? s.split(rev).join(name) : s);
  if (result.base && result.base.name === rev) result.base.name = name;
  for (const reason of result.reasons || []) reason.text = swap(reason.text);
  return result;
}

module.exports = { MARK, markdown, text, annotations, command, rename, model, seconds };
