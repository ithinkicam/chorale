# Design: update the merge and dependency rules

## Context

See `proposal.md` for why. Four facts shape the approach.

First, `main` has two rulesets. "Protect main" holds the pull request rule: one approval, every review thread resolved, stale approvals dismissed on a new push, and an extra approval for changes nobody can be credited with. Cami can bypass it, for pull requests only. "Required checks" needs `check (macos)`, `check (linux)` and `dependency-review`, and nobody can bypass it. Agents push as Cami's account, so they can't approve their own pull requests, but `gh pr merge --admin` from her account uses her bypass. That skips the whole pull request rule, not just the approval. It doesn't skip the required checks, and the bypass doesn't cover direct pushes, so `main` still can't be force-pushed or deleted.

Second, the required checks run from the pull request's own workflow files, `Makefile` and scripts. A pull request that changes them is checked by its changed version. Cami has decided that such pull requests may still be merged on two agreeing agent reviews, so the reviewers are the guard against a weakened check.

Third, the `merge` job of the auto-merge workflow failed on pull requests 9 and 10, the only two it has tried to merge, with "Resource not accessible by personal access token", naming `enablePullRequestAutoMerge`. In both runs the "Approve" step before it succeeded. So the token reaches the repo and holds Pull requests, read and write. The repository allows auto-merge. Pull request 9 changed only `go.mod` and `go.sum`, so the refusal isn't about workflow files. That leaves Contents, read and write, as the likeliest missing permission, though the documented token has it.

Fourth, `@fission-ai/openspec` 2.1.1 lists `cross-spawn` at exactly 7.0.6, which is why Dependabot's security update reported "security_update_not_possible".

## Goals and non-goals

The goals are to make the written rules match how pull requests are merged, to make Dependabot's auto-merge work without the Workflows permission, and to close the `cross-spawn` alert.

The non-goals: no change to either ruleset or to the required checks. The development tools pinned in `go.mod`'s `tool` block, such as `actionlint`, `govulncheck` and `gotestsum`, and the OpenSpec package keep auto-merging as Go and npm updates. Two of them already have fixture checks that fail if they stop finding what they should, and they run inside the required checks rather than holding permissions of their own, unlike actions.

## Decisions

### The lead merges with the admin bypass, under a checklist

The rule in `AGENTS.md` lists the conditions in `proposal.md`. Each guards against a specific way the bypass could merge something unreviewed:

1. Each review names the commit it reviewed, and the lead merges with `--match-head-commit` set to that commit. Review comments, unlike approvals, don't go stale on a push, so without this a later push could merge unread.
2. No unresolved review threads, because the bypass skips the ruleset's own check for them. The lead checks with the `reviewThreads` field of the pull request in the GraphQL API.
3. The `check` workflow passed on `main` after the lead's previous merge. "Required checks" doesn't require a branch to be up to date, so two pull requests that each pass alone could break `main` together. Checking `main` between merges catches that before a third lands on top.
4. Each review comment names its reviewer and model and links its full report, so the record on GitHub shows where each review came from, though every comment is posted from Cami's account.

When a pull request touches the workflows, the `Makefile`, `scripts/`, test fixtures, the `tool` block of `go.mod`, `AGENTS.md`, `docs/testing.md` or `docs/repository.md`, the lead's review brief says so and asks the reviewer whether any check is weakened.

The alternative was a GitHub App or a bot account that could approve, so that no bypass is used. That adds an account and a credential to look after. The checklist gives the same guarantees an approval would, through the reviews.

### The auto-merge policy stays inline, and is tested from the workflow file

The `decide` job reads `package-ecosystem` from `fetch-metadata` and allows a merge only for Go modules and npm. The logs of runs 46242350649 and 46242375538 show the values `go_modules` and `github_actions`. The npm value hasn't been seen on a real run, so the allow-list accepts `npm_and_yarn` and `npm`. Any other value waits, so an unknown spelling fails safe. The job's log line prints the ecosystem too.

The policy stays in the workflow's `run` block rather than moving to a script. The `decide` job has no checkout, by design: the auto-merge workflow never checks out the pull request's code. A script would need one, and a default checkout would read the policy from the very pull request it judges.

A new fixture check, `scripts/check-dependabot-policy.sh`, takes the workflow file's path as an argument, extracts the policy step's `run` block, and runs it against cases that must merge and cases that must wait. Taking the path means a changed copy in a scratch directory can show the check fails. `make lint` runs it on the real workflow.

`dependabot/fetch-metadata` stays in `HELD_BACK`. The ecosystem rule already holds it back, but the name keeps it held back even if Actions updates are ever allowed to auto-merge again, so a new version never judges its own update.

### Auto-merge is turned on before the approval

The `merge` job runs `gh pr merge --auto --squash` first and `gh pr review --approve` second. Auto-merge waits for an approval anyway, so the order doesn't change what merges. But when turning on auto-merge fails, as it did on pull requests 9 and 10, no approval is left behind on a pull request someone might later merge by hand.

### The cross-spawn fix is an npm override

`package.json` gains `"overrides": { "cross-spawn": "~7.1.2" }`, and `npm install` regenerates `package-lock.json`. The 7.1 releases have the same dependencies and Node requirement as 7.0.6, and change only how commands are started on Windows. Version 8 is left out, because it is a breaking release. `docs/repository.md` says, under "Dependabot", that the override comes out once OpenSpec allows a fixed version itself.

The alternative was to dismiss the alert as not affecting us, since nothing we build runs on Windows. That leaves a known flaw in the lockfile and needs a judgement every time someone sees it.

## Risks and trade-offs

A pull request that weakens a check can be merged without Cami seeing it, if both reviewers miss it. The mitigation is the brief's explicit question to the reviewers, and that the reviews and their reports are kept on GitHub and in the team's report folder.

If the token turns out to have Contents, read and write already, the cause is something else. The after-merge follow-up checks the next Dependabot pull request for Go or npm, and if the `merge` job still fails, the lead brings Cami the log rather than guessing further.

An Actions update now needs the lead and two reviews. They come once a week at most, grouped, so that's a small cost.
