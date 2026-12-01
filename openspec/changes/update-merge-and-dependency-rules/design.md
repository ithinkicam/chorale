# Design: update the merge and dependency rules

## Context

See `proposal.md` for why. Three facts shape the approach.

First, `main` has two rulesets. "Protect main" needs one approval, and Cami can bypass it. "Required checks" needs `check (macos)`, `check (linux)` and `dependency-review`, and nobody can bypass it. Agents push as Cami's account, so they can't approve their own pull requests, but `gh pr merge --admin` from her account uses her bypass of the approval alone.

Second, the `merge` job of the auto-merge workflow failed on pull requests 9 and 10, the only two it has tried to merge, with "Resource not accessible by personal access token", naming `enablePullRequestAutoMerge`. Pull request 9 changed only `go.mod` and `go.sum`, so the refusal isn't only about workflow files. The documented permissions, Contents and Pull requests, both read and write, are enough to turn on auto-merge for a pull request that touches no workflow file. So the stored token most likely lacks one of them.

Third, `@fission-ai/openspec` 2.1.1 lists `cross-spawn` at exactly 7.0.6, which is why Dependabot's security update reported "security_update_not_possible".

## Goals and non-goals

The goals are to make the written rules match how pull requests are merged, to make Dependabot's auto-merge work without the Workflows permission, and to close the `cross-spawn` alert.

The non-goals: no change to either ruleset, to the required checks, or to which Go and npm updates merge on their own. The lead's other powers in team mode, such as pushing feature branches, are working practice and don't need a rule in `AGENTS.md`, which already lets agents push.

## Decisions

### The lead merges with the admin bypass, after two agreeing agent reviews

The rule in `AGENTS.md` becomes: for our own pull requests, two agent reviews are posted as comments, at least one by an agent from another vendor. When both say the pull request is ready, neither asks for changes, and every required check has passed, the lead merges it with `gh pr merge --admin`. If the reviewers disagree on something that matters, the lead brings it to Cami instead.

The alternative was a GitHub App or a bot account that could approve, so that no bypass is used. That adds an account and a credential to look after, for no gain in safety: the required checks can't be bypassed either way, and the agent reviews are the real gate.

### GitHub Actions updates are held back by ecosystem, with an allow-list

The `decide` job reads `package-ecosystem` from `fetch-metadata` and allows a merge only for Go modules and npm. Any other ecosystem, including GitHub Actions and any ecosystem added later, waits.

An allow-list is used rather than a deny-list for GitHub Actions because it fails safe. The documentation doesn't say whether the value is the configuration's spelling, such as `github-actions`, or Dependabot's internal one, such as `github_actions`. The allow-list accepts both spellings of the two allowed ecosystems, `gomod` and `go_modules`, `npm` and `npm_and_yarn`, and task 1.1 records which one a real run gives. A value it doesn't recognise means waiting, never merging.

The alternative was to give the token the Workflows permission. Cami chose not to, because a token that can change workflows could change the checks that guard `main`.

### The cross-spawn fix is an npm override

`package.json` gains `"overrides": { "cross-spawn": "7.1.0" }`, and `npm install` regenerates `package-lock.json`. The fix release is a minor release with no breaking change, and OpenSpec uses `cross-spawn` only to start processes. The override is removed once OpenSpec ships a version that allows 7.1.0 itself, which a comment can't record in JSON, so `docs/repository.md` says it under "Dependabot".

The alternative was to dismiss the alert as not affecting us, since nothing we build runs on Windows. That leaves a known flaw in the lockfile and needs a judgement every time someone sees it.

## Risks and trade-offs

The admin bypass skips the approval for every pull request the lead merges. The mitigation is that the two agent reviews must be posted on the pull request, so the record of why it merged is on GitHub, and the required checks still can't be skipped.

If the stored token is fine and something else refuses auto-merge, the `merge` job keeps failing after this change. Task 3.2 checks it on the next real Dependabot pull request, and if it still fails, the lead brings Cami the log rather than guessing further.

An Actions update now needs the lead to merge it by hand. They come once a week at most, grouped, so that's a small cost.
