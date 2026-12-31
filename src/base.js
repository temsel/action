'use strict';
// What the change is compared with, on a runner.
//
// `actions/checkout` gives a pull request as one commit that merges it into
// its target, and by default nothing of the history. The first parent of that
// commit is the target as it was merged: that is the base. It is fetched
// alone if it is not there. Nothing else of the repository is changed.

const { spawnSync } = require('node:child_process');

function git(dir, args, more = {}) {
  const done = spawnSync('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: 64 << 20, ...more });
  return { ok: done.status === 0, out: (done.stdout || '').trim(), err: (done.stderr || '').trim() };
}

function has(dir, commit) {
  return git(dir, ['cat-file', '-e', `${commit}^{commit}`]).ok;
}

/** The parents a commit names, also where a shallow clone has cut them off. */
function parents(dir, rev) {
  const said = git(dir, ['cat-file', 'commit', rev]);
  if (!said.ok) return [];
  const names = [];
  for (const line of said.out.split('\n')) {
    if (line === '') break;
    if (line.startsWith('parent ')) names.push(line.slice(7).trim());
  }
  return names;
}

/** Fetches from origin, first as the checkout left things, then with the token. */
function fetch(dir, args, token) {
  const plain = git(dir, ['fetch', '--no-tags', '--quiet', ...args]);
  if (plain.ok || !token) return plain;
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
  return git(dir, ['-c', `http.extraheader=AUTHORIZATION: basic ${basic}`, 'fetch', '--no-tags', '--quiet', ...args]);
}

/**
 * `{ rev, name, note }`: what to hand to `temsel --base`, what a person calls
 * it, and anything worth saying. `rev` is null where Temsel finds it itself.
 */
function find({ dir, wish, eventName, event, sha, token }) {
  if (wish) return { rev: wish, name: wish };

  if (eventName === 'merge_group' && event.merge_group && event.merge_group.base_sha) {
    const rev = event.merge_group.base_sha;
    if (!has(dir, rev)) fetch(dir, ['--depth=1', 'origin', rev], token);
    const name = String(event.merge_group.base_ref || '').replace(/^refs\/heads\//, '') || rev;
    return has(dir, rev) ? { rev, name } : { rev: null, name: null, note: `the base ${rev} could not be fetched` };
  }

  const pull = event && event.pull_request;
  if (!pull || !pull.base) return { rev: null, name: null };
  const name = pull.base.ref;
  const head = git(dir, ['rev-parse', 'HEAD']).out;
  const of = parents(dir, 'HEAD');

  // The usual checkout: the commit that merges the pull request into its target.
  const merged = of.length === 2 && (head === sha || (pull.head && of[1] === pull.head.sha));
  if (merged) {
    const rev = of[0];
    if (!has(dir, rev)) {
      const got = fetch(dir, ['--depth=1', 'origin', rev], token);
      if (!has(dir, rev)) {
        return { rev: null, name: null, note: `the base ${rev} could not be fetched: ${got.err.split('\n').pop()}` };
      }
    }
    return { rev, name };
  }

  // The head of the pull request was checked out instead: where it left the target.
  const tip = `refs/remotes/origin/${name}`;
  const shallow = () => git(dir, ['rev-parse', '--is-shallow-repository']).out === 'true';
  fetch(dir, shallow() ? ['--depth=1', 'origin', `+refs/heads/${name}:${tip}`] : ['origin', `+refs/heads/${name}:${tip}`], token);
  let from = git(dir, ['merge-base', 'HEAD', tip]);
  if (!from.ok && shallow()) {
    fetch(dir, ['--unshallow', 'origin'], token);
    from = git(dir, ['merge-base', 'HEAD', tip]);
  }
  if (from.ok && from.out) return { rev: from.out, name };
  if (has(dir, tip)) {
    return { rev: git(dir, ['rev-parse', tip]).out, name, note: `where this branch left ${name} could not be found, so it is compared with ${name} as it is now` };
  }
  return { rev: null, name: null, note: `${name} could not be fetched` };
}

/**
 * What earlier steps left in the directory and git does not know (a `.venv`,
 * `node_modules`, what a build wrote) is not part of the change. Temsel takes
 * every file that git does not ignore as the change, so these are named in
 * `.git/info/exclude` for the time of the run. Returns what puts it back.
 */
function leaveOut(dir) {
  const fs = require('node:fs');
  const path = require('node:path');
  const others = git(dir, ['ls-files', '--others', '--exclude-standard', '--directory', '--no-empty-directory', '-z']);
  const names = others.ok ? others.out.split('\0').filter(Boolean) : [];
  if (!names.length) return { names, back() {} };
  const where = git(dir, ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude']).out;
  const prefix = git(dir, ['rev-parse', '--show-prefix']).out;
  let before = null;
  try {
    before = fs.readFileSync(where, 'utf8');
  } catch {
    // No such file yet.
  }
  // A pattern, so what a file name may hold is escaped; a leading `/` ties it to its place.
  const lines = names.map((name) => `/${(prefix + name).replace(/([\\*?\[\]!#])/g, '\\$1').replace(/ $/, '\\ ')}`);
  fs.mkdirSync(path.dirname(where), { recursive: true });
  fs.writeFileSync(where, `${before ? `${before.replace(/\n?$/, '\n')}` : ''}${lines.join('\n')}\n`);
  return {
    names,
    back() {
      if (before === null) fs.rmSync(where, { force: true });
      else fs.writeFileSync(where, before);
    },
  };
}

module.exports = { find, leaveOut, git, parents };
