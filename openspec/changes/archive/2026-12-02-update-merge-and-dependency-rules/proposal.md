# Proposal: update the merge and dependency rules

## Why

Four things in the repository setup no longer match how Chorale is built. Cami now acts as product owner, and an agent lead merges our own pull requests on two agreeing agent reviews, but `AGENTS.md` still says Cami merges them. Dependabot's auto-merge has never merged anything, because its token is refused when it turns on auto-merge. Updates to GitHub Actions change workflow files, which would need the token to hold the Workflows permission, and Cami chose to hold those updates back from auto-merge instead. And a critical security alert on `cross-spawn` can't close on its own, because the OpenSpec tool pins the vulnerable version.

## What Changes

- `AGENTS.md` describes the team: Cami as product owner, an agent lead, builders and reviewers. For our own pull requests, the lead merges with Cami's admin bypass once every one of these holds:
  1. Two agent reviews are posted on the pull request as comments, at least one by an agent from another vendor. Each comment holds the review's findings in full and names its reviewer, model and the commit it reviewed.
  2. Both reviewed the pull request's current head commit, both say it is ready, and neither asks for changes.
  3. No review thread on the pull request is unresolved.
  4. Every required check passes on the pull request, and the latest `check` run on `main`'s current head commit passed. While `main` is red, the lead merges only a pull request that fixes it, under the same reviews, whose branch already contains `main`'s red commit and whose checks passed on that branch. If `main` is red only because of an outage, a re-run that passes clears it.

  The lead merges with `gh pr merge --admin --merge --match-head-commit`, naming the reviewed commit, so a later push can't slip in. This covers pull requests that change the checks themselves. Every review brief asks whether any check or test is weakened, and names every file the pull request touches apart from Chorale's own non-test Go code. When reviewers disagree on something that matters, the lead brings it to Cami.
- Cami still approves contributors' pull requests, major dependency updates, and updates to the three held-back dependencies: the experimental Charm packages `github.com/charmbracelet/x/exp/teatest/v2` and `github.com/charmbracelet/x/exp/golden`, and `dependabot/fetch-metadata`. Agents never merge one of these on their own.
- `AGENTS.md` and `docs/repository.md` say correctly what the admin bypass skips. It skips the whole "Protect main" pull request rule, which is the approval, review-thread resolution and the stale-approval rules. It doesn't skip "Required checks", and it doesn't allow a force-push or deleting `main`. Agents never change a ruleset or a repository setting, so only Cami can turn "Required checks" off.
- The `decide` job in `.github/workflows/dependabot-auto-merge.yml` allows auto-merge only for Go module and npm updates. GitHub Actions updates, and any ecosystem added later, are held back from auto-merge, so the token never needs the Workflows permission. The lead merges an Actions patch or minor update by hand under the same rule as our own pull requests, with the reviewers reading its release notes. Major Actions updates, and any update to `dependabot/fetch-metadata`, still wait for Cami.
- The `merge` job turns on auto-merge before it approves, so a failure leaves no approval behind on a pull request that didn't merge.
- `docs/repository.md` says all of this, that the token deliberately lacks the Workflows permission, and the error pull requests 9 and 10 printed. The header comments of the workflow and of `.github/dependabot.yml` say the same in brief.
- `package.json` gains an npm `overrides` entry that holds `cross-spawn` at `~7.1.2`, and `package-lock.json` is regenerated to match. Version 7.1.0 fixed the critical advisory, 7.1.1 fixed a high one, and 7.1.2 fixed a Windows regression in 7.1.1. This clears Dependabot alert 1.

Outside the repo, Cami checks the auto-merge token's permissions on GitHub, most likely Contents.

## Capabilities

### New Capabilities

None. This is a tooling and process change, so `.openspec.yaml` sets `skip_specs: true`. Nothing about how Chorale behaves for its user changes.

### Modified Capabilities

None.

## Impact

- `AGENTS.md`, the "Pull requests" section.
- `docs/repository.md`, the sections "The two rulesets on main", "Merging", "Dependabot", "Auto-merge for Dependabot", "The auto-merge token" and "Updates that wait for Cami".
- `.github/workflows/dependabot-auto-merge.yml` and the comment in `.github/dependabot.yml`.
- A new fixture check for the auto-merge policy, run by `make lint`.
- `package.json` and `package-lock.json`.
- No Go code, specs or tests of Chorale change.
