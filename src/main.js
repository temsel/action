'use strict';
// temsel/action: gets Temsel, runs it on the pull request that was checked
// out, and says what it found where a reviewer looks: a comment on the pull
// request, the summary of the run, and marks on the changed files.
//
// Nothing but Node is needed, and nothing is installed beside Temsel itself.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const render = require('./render');
const base = require('./base');

const env = process.env;
const input = (name) => (env[`INPUT_${name.toUpperCase()}`] || '').trim();
const say = (line) => process.stdout.write(`${line}\n`);

class Stop extends Error {}

function output(name, value) {
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `${name}=${String(value).replace(/\r?\n/g, ' ')}\n`);
}

function target() {
  const cpu = { x64: 'x86_64', arm64: 'aarch64' }[process.arch];
  const system = { linux: 'unknown-linux-musl', darwin: 'apple-darwin' }[process.platform];
  if (!cpu || !system) {
    throw new Stop(`Temsel has no ready program for ${process.platform} on ${process.arch}. Linux and macOS runners work.`);
  }
  return `${cpu}-${system}`;
}

async function download(url) {
  let last;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const answer = await fetch(url, { redirect: 'follow' });
      if (answer.ok) return Buffer.from(await answer.arrayBuffer());
      last = new Error(`${answer.status} ${answer.statusText}`);
      if (answer.status === 404) break;
    } catch (error) {
      last = error;
    }
    await new Promise((done) => setTimeout(done, 1000 * (attempt + 1)));
  }
  throw new Stop(`could not download ${url}: ${last.message}`);
}

/** Puts the program of a release where the following steps find it too. */
async function install(version) {
  if (env.TEMSEL_BIN) return env.TEMSEL_BIN; // For trying the action with a program that is already there.
  const wanted = version.replace(/^v/, '');
  const from = env.TEMSEL_DOWNLOAD
    || (wanted ? `https://github.com/temsel/temsel/releases/download/v${wanted}` : 'https://github.com/temsel/temsel/releases/latest/download');
  const name = `temsel-${target()}.tar.gz`;
  const [packed, sum] = await Promise.all([download(`${from}/${name}`), download(`${from}/${name}.sha256`)]);
  const want = sum.toString('utf8').trim().split(/\s+/)[0];
  const have = crypto.createHash('sha256').update(packed).digest('hex');
  if (!want || want !== have) throw new Stop(`${name} is not what the release says it is (sha256 ${have}, expected ${want})`);

  const dir = fs.mkdtempSync(path.join(env.RUNNER_TEMP || os.tmpdir(), 'temsel-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, packed);
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const unpacked = spawnSync('tar', ['-xzf', file, '-C', bin, 'temsel'], { stdio: 'inherit' });
  fs.rmSync(file, { force: true });
  const program = path.join(bin, 'temsel');
  if (unpacked.status !== 0 || !fs.existsSync(program)) throw new Stop(`${name} holds no program`);
  fs.chmodSync(program, 0o755);
  if (env.GITHUB_PATH) fs.appendFileSync(env.GITHUB_PATH, `${bin}\n`);
  return program;
}

/**
 * Temsel shows the tests the directory without the change in the same place,
 * by laying the other files over it for one command. A program without root
 * needs a namespace of its own for that, which Ubuntu refuses since 24.04.
 * GitHub's own runners are machines for one job, with root for the asking,
 * so there it is allowed again. Any other machine is left as it is: Temsel
 * then works on a copy of the directory, which is slower.
 */
function allowOverlay() {
  if (process.platform !== 'linux' || env.RUNNER_ENVIRONMENT !== 'github-hosted') return;
  const knob = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns';
  try {
    if (fs.readFileSync(knob, 'utf8').trim() !== '1') return;
  } catch {
    return;
  }
  const set = spawnSync('sudo', ['-n', 'sysctl', '-q', '-w', 'kernel.apparmor_restrict_unprivileged_userns=0'], { stdio: 'ignore' });
  if (set.status === 0) say('this runner now lets a program without root have namespaces of its own (kernel.apparmor_restrict_unprivileged_userns=0)');
}

async function api(method, url, token, body) {
  const answer = await fetch(url, {
    method,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
      'user-agent': 'temsel-action',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await answer.text();
  let value = null;
  try {
    value = text ? JSON.parse(text) : null;
  } catch {
    // Not JSON: the status says enough.
  }
  return { ok: answer.ok, status: answer.status, value };
}

/** One comment on the pull request, written once and kept up to date after that. */
async function comment(body, { token, repo, number }) {
  const root = `${env.GITHUB_API_URL || 'https://api.github.com'}/repos/${repo}`;
  let mine = null;
  for (let page = 1; page <= 10 && !mine; page += 1) {
    const list = await api('GET', `${root}/issues/${number}/comments?per_page=100&page=${page}`, token);
    if (!list.ok || !Array.isArray(list.value)) return { ok: false, status: list.status };
    mine = list.value.find((one) => typeof one.body === 'string' && one.body.startsWith(render.MARK)) || null;
    if (list.value.length < 100) break;
  }
  if (mine) {
    const changed = await api('PATCH', `${root}/issues/comments/${mine.id}`, token, { body });
    if (changed.ok) return { ok: true, url: changed.value.html_url };
  }
  const made = await api('POST', `${root}/issues/${number}/comments`, token, { body });
  return made.ok ? { ok: true, url: made.value.html_url } : { ok: false, status: made.status };
}

async function main() {
  const failOn = (input('fail-on') || 'block').toLowerCase();
  if (!['block', 'review', 'never'].includes(failOn)) {
    throw new Stop(`fail-on is \`${failOn}\`; it can be block, review or never`);
  }
  const workspace = env.GITHUB_WORKSPACE || process.cwd();
  const dir = path.resolve(workspace, input('working-directory') || '.');
  const top = base.git(dir, ['rev-parse', '--show-toplevel']);
  if (!top.ok) {
    throw new Stop(`${dir} is not a git repository. Put \`- uses: actions/checkout@v4\` before this step.`);
  }
  let event = {};
  try {
    event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  } catch {
    // Run by hand, outside of a workflow.
  }
  const token = input('github-token');
  // Marks and links name files of the repository that the run is for, and of no other.
  const same = fs.realpathSync(top.out) === fs.realpathSync(workspace);

  const program = await install(input('version'));
  const version = spawnSync(program, ['--version'], { encoding: 'utf8' }).stdout.trim();
  say(`${version} at ${program}`);

  allowOverlay();
  const found = base.find({ dir, wish: input('base'), eventName: env.GITHUB_EVENT_NAME, event, sha: env.GITHUB_SHA, token });
  if (found.note) say(`::warning title=Temsel::${found.note}`);

  const args = ['--json'];
  if (found.rev) args.push('--base', found.rev);
  if (input('run')) args.push('--run', input('run'));
  const left = base.leaveOut(dir);
  if (left.names.length) {
    say(`left out, as git does not know them and they are not part of the change: ${left.names.slice(0, 12).join(' ')}${left.names.length > 12 ? ' …' : ''}`);
  }
  let ran;
  try {
    ran = spawnSync(program, args, { cwd: dir, encoding: 'utf8', maxBuffer: 512 << 20, stdio: ['ignore', 'pipe', 'inherit'] });
  } finally {
    left.back();
  }
  if (ran.error) throw new Stop(`temsel could not be started: ${ran.error.message}`);

  let result;
  try {
    result = JSON.parse(ran.stdout);
  } catch {
    throw new Stop(`temsel gave no answer (exit code ${ran.status}):\n${ran.stdout.slice(0, 2000)}`);
  }
  if (result.error) throw new Stop(`temsel: ${result.error}`);
  render.rename(result, found.rev, found.name);

  const file = path.join(env.RUNNER_TEMP || os.tmpdir(), `temsel-${process.pid}.json`);
  fs.writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
  output('json', file);
  output('decision', result.decision || '');

  // How it was run, for whoever wonders why it took long or says less than expected.
  for (const check of result.checks || []) {
    const how = (side) => ((check[side] || {}).how || []).join(', ') || 'not run';
    say(`how: without the change ${how('base')}, with it ${how('change')}; which files the tests open ${(check.change || {}).watched ? 'was noted' : 'could not be noted'}`);
  }
  say('');
  say(render.text(result));
  say('');
  if (same) for (const mark of render.annotations(result)) say(render.command(mark));

  const pull = event.pull_request;
  const server = env.GITHUB_SERVER_URL || 'https://github.com';
  const repo = env.GITHUB_REPOSITORY;
  const at = { version };
  if (repo && env.GITHUB_RUN_ID) at.run = `${server}/${repo}/actions/runs/${env.GITHUB_RUN_ID}`;
  if (same && repo) {
    const commit = (pull && pull.head && pull.head.sha) || env.GITHUB_SHA;
    // The files of a pull request from a fork are in the fork.
    const where = (pull && pull.head && pull.head.repo && pull.head.repo.full_name) || repo;
    if (commit) at.blob = `${server}/${where}/blob/${commit}`;
  }
  const body = render.markdown(result, at);
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, body);

  if (input('comment').toLowerCase() !== 'false' && pull && pull.number && repo) {
    if (!token) {
      say('::notice title=Temsel::No token, so no comment was written. The conclusion is in the summary of this run.');
    } else {
      const written = await comment(body, { token, repo, number: pull.number }).catch((error) => ({ ok: false, status: error.message }));
      if (written.ok) {
        say(`comment: ${written.url}`);
        output('comment-url', written.url);
      } else {
        say(`::notice title=Temsel::The comment could not be written (${written.status}). The token needs \`pull-requests: write\`, which a pull request from a fork does not get. The conclusion is in the summary of this run.`);
      }
    }
  }

  const reasons = (result.reasons || []).map((reason) => reason.text);
  if (ran.status === 3) throw new Stop(reasons[0] || 'Temsel found no way to test this repository. Say it with the `run` input.');
  if (failOn === 'never') return;
  if (result.decision === 'BLOCK' || (result.decision === 'REVIEW' && failOn === 'review')) {
    throw new Stop(`${result.decision}: ${reasons.join('; ')}`);
  }
  if (!result.decision && ran.status !== 0) {
    throw new Stop(`the tests fail on ${result.base ? result.base.name : 'the base'} itself, and there is no change to judge`);
  }
}

main().catch((error) => {
  const text = error instanceof Stop ? error.message : error.stack || String(error);
  const data = text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  say(`::error title=Temsel::${data}`);
  process.exitCode = 1;
});
