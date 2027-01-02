# temsel/action

[English](README.md)

在每个 PR 上给出 [Temsel](https://github.com/temsel/temsel) 的结论：`ALLOW`、`REVIEW` 或
`BLOCK`，并说明原因。它把你的测试在“有这次改动”和“没有这次改动”两种情况下各跑一遍，
告诉你普通的测试运行看不出来的事：这次改动**弄坏了**哪些测试，为了让测试通过而
**削弱或拿掉了**哪些测试，以及哪些被改动的文件**没有任何测试碰过**。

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

这个 PR 改了一个函数的输出，又把两个测试改成与之一致。它自己的测试运行是全绿的。

## 怎么用

把下面这段放进 `.github/workflows/temsel.yml`：

```yaml
name: Temsel
on: pull_request
permissions:
  contents: read
  pull-requests: write # 用来写评论
jobs:
  temsel:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-python@v6
        with:
          python-version: "3.x"
      - run: pip install -e . pytest # 你的测试需要的东西
      - uses: temsel/action@v1
```

中间两步是 Python 项目的写法。换成你自己的测试 job 在跑测试之前做的那些步骤即可：
Temsel 除了它自己什么都不安装。别的都不用写：没有配置文件，没有密钥，没有基线。

Temsel 通过查看仓库来确定测试怎么跑：pytest、`cargo test`、`go test`、`npm test`
（或 pnpm、yarn、bun）、`make test`，或者 `temsel.toml` 里写的命令。如果它没找到，
或者找到的不是你想要的：

```yaml
      - uses: temsel/action@v1
        with:
          run: make check
```

## 你会得到什么

- **PR 上的一条评论**，每次推送新提交后更新，不会越积越多。
- **运行摘要里同样的内容**，在写不了评论的地方也有。
- **改动文件上的标注**：坏掉的测试标在它那一行，还有被削弱的测试、没有测试碰过的文件。
- **改动带来的测试是不是真的需要这次改动**（Temsel 0.2.3 起）：把 PR 新加或改过的测试，
  在没有这次改动其余部分的代码上再跑一遍。在那里失败的会被计数并附上失败信息：
  说明是这次改动让它们通过的。在那里也通过的新测试会被点名。
- **`BLOCK` 时这一步失败。**`REVIEW` 时通过，并在评论里说明需要人看什么。可以用
  `fail-on` 改变。

| 结论 | 含义 |
|---|---|
| `ALLOW` | 读到了改动内容的测试在改动上跑过：原来通过的测试没有被弄坏，没有测试被拿掉或削弱，每个被改动的代码文件都有测试碰过 |
| `REVIEW` | 需要人看一眼：测试被改了而且按原样会失败（`WEAKENED`）、测试不见了或被跳过、测试不稳定、新加的测试在没有这次改动的其余部分时也全部通过（`NO PROOF`），或者被改动的文件没有测试碰过（`UNREAD`） |
| `BLOCK` | 没有这次改动时通过的测试现在失败了（`BROKE`），或者这次改动新加的测试失败（`NEW FAIL`） |
| nothing to judge | 没有任何测试读到这次改动的内容（比如只改了一个 workflow 文件），测试对它说明不了什么。不给结论，这一步通过。Temsel 0.2.2 起 |

每个词的含义：[What it says](https://github.com/temsel/temsel/blob/main/docs/first-run.md#what-it-says)。

## 输入

| 输入 | 默认值 | |
|---|---|---|
| `run` | 自动查找 | 跑测试的命令 |
| `fail-on` | `block` | 哪种结论让这一步失败：`block`、`review`（`BLOCK` 和 `REVIEW` 都算）或 `never` |
| `comment` | `true` | 是否写评论。`false`：只有摘要和标注 |
| `base` | PR 要合并进去的分支 | 用来比较的提交、分支或标签 |
| `working-directory` | 工作区 | 要检查的仓库 |
| `version` | 最新版 | 使用 Temsel 的哪个版本，例如 `0.2.0` |
| `github-token` | `github.token` | 写评论用的令牌 |

## 输出

| 输出 | |
|---|---|
| `decision` | `ALLOW`、`REVIEW` 或 `BLOCK`；没有可判断的东西时为空：没有改动，或者没有测试读到改动的内容 |
| `json` | 一个文件的路径，里面是 Temsel 说的全部内容，[JSON](https://github.com/temsel/temsel/blob/main/docs/first-run.md#for-a-program) 格式，给 Agent 或后面的步骤用 |
| `comment-url` | 评论的地址（如果写了评论） |

这一步之后，后面的步骤可以直接使用 `temsel` 命令。

## 它比较的是什么

`actions/checkout` 检出的是 PR 合并之后的样子。Temsel 把它和要合并进去的目标分支
（当前的状态）比较。所以“改动”就是这个 PR 本身，即使目标分支已经往前走了也一样。
默认的检出（不带任何历史）就够用：缺的那一个提交会自动取回来。

前面的步骤留在目录里、git 既不认识也没有忽略的文件（`.venv`、构建产物）不算作改动。

## 代价

测试在这个 job 里会跑两遍：一遍不带改动，一遍带改动。用 pytest 且在 Linux 上时，
第二遍只跑读过被改动文件的那些测试文件，两遍都会分摊到机器的多个核上。
GitHub 的机器上，两次运行之间不会记住任何结果。

在一台 4 核 Linux 机器上（不是 GitHub 的机器）用
[commit-check](https://github.com/commit-check/commit-check) 测得（21 个文件里 2538 个测试）：
它自己跑一遍测试要 58 秒。对一个弄坏了包里一行代码、又改了两个测试文件来配合的改动，
这个 Action 用了 81 秒，结论是 `BLOCK`：1 个测试被弄坏，4 个被削弱。
没有测试读到的改动（比如只改 README），只需要“不带改动”的那一遍，再多一点点。
[更多数据](https://github.com/temsel/temsel/blob/main/docs/first-run.md#what-was-measured)。

## 限制

- **只支持 Linux 和 macOS 的机器。**Temsel 还没有 Windows 版。
- **在 GitHub 自己的 Linux 机器上会改一项系统设置**
  （`kernel.apparmor_restrict_unprivileged_userns=0`），这样 Temsel 才能在原地给测试
  看“没有这次改动”的目录，而不用复制一份。这些机器用完就销毁。自建的机器不会被改动；
  在那里 Temsel 在必要时用复制的办法，会慢一些。
- **`UNREAD` 只在 Linux 上有。**在 macOS 上 Temsel 无法知道测试打开了哪些文件，
  所以每次都跑全部测试文件，也不报 `UNREAD`。
- **来自 fork 的 PR 没有评论。**GitHub 不给它的令牌写权限。结论在运行摘要和文件
  标注里。不要为了绕过这一点而改用 `pull_request_target`：这一步会运行 PR 里的代码。
- **只在一个 job 里用。**每个 PR 只有一条评论。在矩阵（matrix）里，只在其中一项使用，
  或者在其他项里设置 `comment: false`。
- **它由 PR 自己的工作流运行。**能改工作流的人就能改它检查的内容。要让它成为作者
  动不了的规则，请在仓库设置里把这项检查设为必需。
- Temsel 本身判断不了的事：[Limits](https://github.com/temsel/temsel/blob/main/docs/first-run.md#limits)。

## 开发

这个 Action 是纯 JavaScript，没有任何依赖：`src/main.js` 就是机器启动的入口。

```console
$ npm test        # 测试 Temsel 外面的这层 Action；Temsel 和 GitHub 用替身
$ npm run e2e     # 用真正的 Temsel，跑 test/scenario.sh 里的改动；需要 python3 和 pytest
```

发布是手动触发的：**Actions > release > Run workflow**，在 `main` 上运行。它把 `main`
标记为 `v1.0.0`（`package.json` 里的版本，或者你填的版本），并把 `v1` 指向它。
