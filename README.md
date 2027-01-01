# temsel/action

[中文](README.zh-CN.md)

[Temsel](https://github.com/temsel/temsel)'s conclusion on every pull request:
`ALLOW`, `REVIEW` or `BLOCK`, with the reason. It runs your tests with the
change and without it, and says what a plain test run does not: which tests
the change **broke**, which it **weakened or took away** so that they pass,
and which changed files **no test opened**.

> ### 👀 Temsel: REVIEW
>
> **WEAKENED** · 2 tests were changed, renamed, removed or skipped, and as main has them would fail on the changed code
>
> - [`tests/test_money.py::test_show_pads_cents`](test/fixture/tests/test_money.py#L5) (changed)
>   ```
>   AssertionError: assert '13.05 €' == '13.05 EUR'
>   ```
> - [`tests/test_money.py::test_show_whole`](test/fixture/tests/test_money.py#L9) (changed)
>   ```
>   AssertionError: assert '18.00 €' == '18.00 EUR'
>   ```
>
> <sub>3 tests as before · ran 1 of 2 test files, the others read nothing that changed · <code>python3 -m pytest -q -rA</code> (from pyproject.toml) · 2 files, 6 lines against main (d713741) · 3.0 s</sub>

That pull request changed what a function prints and edited two tests to
agree. Its own test run is green.

## Use it

Put this in `.github/workflows/temsel.yml`:

```yaml
name: Temsel
on: pull_request
permissions:
  contents: read
  pull-requests: write # for the comment
jobs:
  temsel:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-python@v6
        with:
          python-version: "3.x"
      - run: pip install -e . pytest # whatever your tests need
      - uses: temsel/action@v1
```

The two steps in the middle are for a Python project. Put there what your own
test job has before it runs the tests: Temsel installs nothing but itself.
There is nothing else to write: no configuration file, no key, no baseline.

Temsel finds how the tests are run by looking at the repository: pytest,
`cargo test`, `go test`, `npm test` (or pnpm, yarn, bun), `make test`, or what
a `temsel.toml` says. If it finds nothing, or not what you want:

```yaml
      - uses: temsel/action@v1
        with:
          run: make check
```

## What you get

- **One comment on the pull request**, kept up to date as commits are pushed.
- **The same in the summary of the run**, also where no comment can be written.
- **Marks on the changed files**: a broken test at its line, a weakened test, a
  file that no test opened.
- **Whether the tests of the change need the change** (Temsel 0.2.3 on): the
  tests that the pull request adds or edits are run once more without the rest
  of it. Those that fail there are counted, with what they said: the change is
  what makes them pass. New tests that pass there too are named.
- **A failed step on `BLOCK`.** `REVIEW` passes, and says in the comment what a
  person should look at. `fail-on` changes that.

| Conclusion | Means |
|---|---|
| `ALLOW` | tests that read what the change touches ran on it: nothing that passed is broken, no test was taken away or weakened, every changed file of code was opened by a test |
| `REVIEW` | a person should look: a test was changed and its old form fails (`WEAKENED`), a test is gone or skipped, a test is flaky, every new test passes without the rest of the change too (`NO PROOF`), or a changed file was opened by no test (`UNREAD`) |
| `BLOCK` | a test that passes without the change fails with it (`BROKE`), or a test that the change adds fails (`NEW FAIL`) |
| nothing to judge | no test reads what the change touches (only a workflow file, say), so the tests say nothing about it. No conclusion is given, and the step passes. From Temsel 0.2.2 on |

Every word: [What it says](https://github.com/temsel/temsel/blob/main/docs/first-run.md#what-it-says).

## Inputs

| Input | Default | |
|---|---|---|
| `run` | found by looking | The command that runs the tests |
| `fail-on` | `block` | Which conclusion fails the step: `block`, `review` (both `BLOCK` and `REVIEW`) or `never` |
| `comment` | `true` | Write the comment. `false`: only the summary and the marks |
| `base` | what the pull request is merged into | The commit, branch or tag to compare with |
| `working-directory` | the workspace | The repository to look at |
| `version` | the latest | Which release of Temsel, as `0.2.0` |
| `github-token` | `github.token` | The token the comment is written with |

## Outputs

| Output | |
|---|---|
| `decision` | `ALLOW`, `REVIEW` or `BLOCK`; empty when there was nothing to judge: no change, or a change that no test reads |
| `json` | The path of a file with everything Temsel said, as [JSON](https://github.com/temsel/temsel/blob/main/docs/first-run.md#for-a-program), for an agent or a later step |
| `comment-url` | The address of the comment, if one was written |

After this step, `temsel` is on the `PATH` for the steps that follow.

## What it compares

`actions/checkout` gives a pull request as it would be once merged. Temsel
compares that with what it is merged into: the target branch as it is now. So
the change is the pull request and nothing else, also when the target has
moved on. The default checkout, without any history, is enough: the one commit
that is missing is fetched.

Files that earlier steps left in the directory and that git neither knows nor
ignores (a `.venv`, what a build wrote) are not taken for part of the change.

## What it costs

The tests are run twice in this job: once without the change, once with it.
With pytest on Linux, the second time only the test files that read a changed
file are run, and both runs are spread over the cores of the runner. On a
runner nothing is remembered from one run to the next.

Measured on a 4-core Linux machine (not a GitHub runner) with
[commit-check](https://github.com/commit-check/commit-check), 2538 tests in 21
files: its own test run takes 58 s. This action, on a change that breaks one
line of the package and edits two test files to agree, takes 81 s and says
`BLOCK` with 1 test broken and 4 weakened. A change that no test reads, such
as one to the README, costs the run without the change and little more.
[More](https://github.com/temsel/temsel/blob/main/docs/first-run.md#what-was-measured).

## Limits

- **Linux and macOS runners.** There is no Temsel for Windows yet.
- **On GitHub's own Linux runners one setting of the machine is changed**
  (`kernel.apparmor_restrict_unprivileged_userns=0`), so that Temsel can show
  the tests the directory without the change in the same place, and need not
  copy it. Those machines are thrown away after the job. A self-hosted runner
  is left as it is; there Temsel works on a copy where it has to, which is
  slower.
- **`UNREAD` is said on Linux only.** On macOS, Temsel cannot note which files
  the tests open, so every test file is run each time and `UNREAD` is left out.
- **A pull request from a fork gets no comment.** GitHub gives its token no
  right to write. The conclusion is in the summary of the run and in the marks
  on the files. Do not use `pull_request_target` to get around it: this step
  runs the code of the pull request.
- **One job.** The comment is one per pull request. In a matrix, use the action
  in one leg, or set `comment: false` in the others.
- **It is run by the pull request's own workflow.** Whoever can change the
  workflow can change what is asked. To make it a rule that the author cannot
  touch, require the check in the settings of the repository.
- What Temsel itself cannot tell: [Limits](https://github.com/temsel/temsel/blob/main/docs/first-run.md#limits).

## Working on it

The action is plain JavaScript with no dependencies: `src/main.js` is what the
runner starts.

```console
$ npm test        # the action around Temsel; Temsel and GitHub are stand-ins
$ npm run e2e     # with the real Temsel, on the changes of test/scenario.sh; needs python3 with pytest
```

A release is made by hand: **Actions > release > Run workflow**, on `main`. It
tags `main` as `v1.0.0` (the version in `package.json`, or the one you type)
and moves `v1` to it.
