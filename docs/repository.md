# Chorale: how the repository is set up

This is every setting the Chorale repo relies on, on GitHub and in `.github/`. The repo is public and owned by Cami's personal GitHub account. If a setting here and the live repo disagree, one of them is wrong, and the difference is worth finding.

## The two rulesets on main

`main` has two rulesets. Both are kept in `.github/rulesets/` as the payload GitHub accepts when a ruleset is created.

"Protect main" blocks deleting `main` and force-pushing to it. It requires a pull request with one approval and every review thread resolved. A new push dismisses earlier approvals, and an extra approval is required for unattributed changes. Code owner review is not required. The admin role can bypass it, for pull requests only.

"Required checks" requires three checks to pass: `check (macos)`, `check (linux)` and `dependency-review`. Each is tied to the GitHub Actions app, so no other app or status can satisfy it. It has no bypass actors, and it doesn't require a branch to be up to date with `main`.

There are two because bypassing a ruleset skips every rule in it. Agents push as Cami's account, and GitHub won't let her approve her own pull requests. So the agent lead merges them with her bypass of "Protect main", under the rule in `AGENTS.md`, from her `gh` login. The checks sit in a ruleset nobody can bypass, so even her bypass can't merge a red pull request.

The bypass skips the whole "Protect main" pull request rule: the approval, the rule that every review thread is resolved, and the rules on stale approvals. That is why the lead's rule checks for unresolved review threads itself. The bypass doesn't skip "Required checks". It covers pull requests only, so it never allows a force-push or deleting `main`. Agents never change a ruleset or a repository setting, so only Cami can turn "Required checks" off.

To compare a file with the live ruleset, keep the same six fields from the API's answer:

```
gh api repos/ithinkicam/chorale/rulesets --jq '.[] | "\(.id) \(.name)"'
gh api repos/ithinkicam/chorale/rulesets/<id> --jq '{name,target,enforcement,conditions,rules,bypass_actors}'
```

## When a required check is stuck

Sometimes a required check fails for every pull request, through no fault of the pull request. `vuln.go.dev` can be down, so `make vulncheck` can't download the database. Or a new advisory can name code Chorale calls, with no fixed version yet. Nobody can bypass "Required checks", so nothing can merge.

The way out is for Cami to turn the ruleset off, merge the pull request that works around the problem, and turn it straight back on. `govulncheck` can't ignore a single finding, so for an advisory the workaround is a code change, such as no longer calling the affected function.

```
id=$(gh api repos/ithinkicam/chorale/rulesets --jq '.[] | select(.name == "Required checks") | .id')
gh api --method PUT "repos/ithinkicam/chorale/rulesets/$id" -f enforcement=disabled
gh api --method PUT "repos/ithinkicam/chorale/rulesets/$id" -f enforcement=active
```

The first line finds the ruleset, the second turns it off, and the third turns it back on. Only Cami runs these.

## Security features

These are turned on in the repo's settings:

1. Secret scanning, with push protection, which refuses a push that contains a known kind of secret.
2. Dependabot alerts, and Dependabot security updates, which open pull requests that fix known vulnerabilities.
3. Private vulnerability reporting, which `SECURITY.md` points to.

These run as workflows in `.github/workflows/`:

1. `codeql.yml` runs CodeQL on the Go code and on the workflow files, on every pull request, on pushes to `main`, and every Monday. Its findings appear on the pull request and on the repo's security page. They don't block merging.
2. `dependency-review.yml` fails a pull request that adds a package with a known vulnerability of any severity. It is a required check. It allows one advisory, GHSA-x3ff-w252-2g7j, by Cami's decision. That advisory is in `@stablelib/ed25519` 1.x. Version 2.1.0 fixes it, but `standardwebhooks`, which brings it in, accepts only 1.x. The adapter brings in `standardwebhooks` through the Anthropic SDK, which uses it only to verify incoming webhooks, and nothing at runtime loads that SDK.
3. `scorecard.yml` runs OpenSSF Scorecard on pushes to `main` and every Monday. It publishes the results to the OpenSSF API and to the security page. It doesn't block merging.
4. `make vulncheck`, inside `make check`, runs `govulncheck` on every pull request through `check.yml`.

When CodeQL or Scorecard reports something, an agent reads the finding and brings Cami a short summary with a recommendation. A real problem becomes an OpenSpec change like any other work. A false alarm is dismissed on the security page, with the reason written in the dismissal.

## Merging

Merge commits, squash merges and rebase merges are all allowed. Auto-merge is allowed, and a branch is deleted once its pull request merges. GitHub offers no merge queue for repos owned by a personal account.

`.github/CODEOWNERS` names Cami as the owner of everything, so she is asked to review every contributor's pull request. Her approval is required for those through "Protect main", not through code owner review.

The lead merges our own pull requests with `gh pr merge <number> --admin --merge --match-head-commit <reviewed commit>`, once the reviews its tier needs agree and the other conditions in `AGENTS.md` hold. `--merge` keeps the branch's commits, and `--match-head-commit` stops a push made after the reviews from slipping in.

The lead's `gh` login has the `repo` scope but not `workflow`. GitHub refuses a push that changes a workflow file from such a token, but merging is different in practice. The lead has merged pull request 10, which changed `check.yml` and `codeql.yml`, from this login. If GitHub ever refuses such a merge, the lead brings the pull request to Cami, rather than asking for a wider token.

The setting that lets GitHub Actions create and approve pull requests is off, and stays off. With it on, any pull request from a branch in this repo could add a workflow step that approves itself.

## Dependabot

`.github/dependabot.yml` asks for version updates every week, for Go modules, GitHub Actions and npm. Within each, patch and minor updates come grouped in one pull request. Major updates come one per pull request. The adapter's folder, `adapters/claude-agent-acp/`, has an npm entry of its own with no group, and its updates wait for Cami.

Each ecosystem has a cooldown of seven days, so Dependabot doesn't propose a version until it has been public for a week. Most malicious releases are found and pulled within days. Security updates ignore the cooldown, because they move to the patched version a reviewed advisory names.

Dependabot can't update the golangci-lint version in the `Makefile`, the Node version in `.nvmrc`, or the `toolchain` line in `go.mod`. Those are updated by hand, through an OpenSpec change.

`package.json` holds an npm override that keeps `cross-spawn` at `~7.1.2`. OpenSpec 2.1.1 pins `cross-spawn` at exactly 7.0.6, which has a critical advisory, so Dependabot's security update can't move it. Version 7.1.0 fixed that advisory, 7.1.1 fixed a high one, and 7.1.2 fixed a Windows regression in 7.1.1. Dependabot's version updates don't move indirect dependencies, so a later 7.1 patch arrives only through a security update or by hand. Take the override out once an OpenSpec release allows a fixed `cross-spawn` itself.

`package.json` also holds an override that pins `tar` at exactly 8.0.2. OpenSpec pins `skills`, which declares `tar` 7.x, and every advisory against `tar` 7 but one, which 7.5.24 fixes, is fixed only in 8.0.0 or later. 8.0.2 is the first release that fixes them all, and the override reached `main` only once 8.0.2 was past the seven-day cooldown. The exact pin keeps newer `tar` releases out until someone has checked them. The override crosses a major version underneath `skills`, which is safe here for two reasons. `skills` uses `tar` only to unpack a skill it downloads as an archive, through `tar.x` and `tar.ReadEntry`, and OpenSpec installs its own skills from a folder it writes locally. And with `skills`' exact options, `tar` 8.0.2 unpacked a test archive and refused an entry that tried to leave its folder. Whenever OpenSpec or `skills` changes version, check `skills`' use of `tar` again. Take the override out once `skills` declares a fixed `tar` itself. With both overrides, `npm audit` should report no vulnerabilities.

## Auto-merge for Dependabot

`.github/workflows/dependabot-auto-merge.yml` turns on auto-merge for Dependabot's patch and minor updates to Go modules and npm, then approves them, so they merge on their own once every required check passes. The rest wait. It covers version updates and security updates alike.

Its `decide` job reads the update with `dependabot/fetch-metadata`, lists the update's changed files, and allows a merge only when all of these hold:

1. The update is for Go modules or npm. The allow-list in the policy's `run` block accepts `go_modules`, `npm_and_yarn` and `npm`, because the npm value hasn't been seen on a real run. Any other value waits, so an unknown spelling fails safe.
2. The update is a patch or a minor update. A major update, or an update whose size can't be told, waits.
3. It names at least one dependency.
4. None of its dependencies is held back.
5. It changes no file in a held-back folder, and its changed files could be read in full.

GitHub Actions updates are held back from auto-merge, and so is any ecosystem added later, because updates to actions change workflow files. That way the token never needs the Workflows permission. The lead merges an Actions patch or minor update by hand, under the same rule as our own pull requests, with the reviewers reading its release notes. A major Actions update waits for Cami.

`scripts/check-dependabot-policy.sh`, run by `make lint`, runs the policy from the workflow file against updates that must merge and updates that must wait. It also checks the step's inputs and the order of the `merge` job's steps. Before the policy, it runs the `files` step against a stand-in `gh`, and it checks the `decide` job's permissions.

Five dependencies are held back, and so is every update that changes a file in the adapter's folder, `adapters/claude-agent-acp/`. The two Charm packages, `dependabot/fetch-metadata` and the ACP library each come in a pull request of their own, through the groups' exclude patterns, and the adapter's folder gets its Dependabot entry from the `add-session-service` change. The first two are Charm's experimental packages, `github.com/charmbracelet/x/exp/teatest/v2` and `github.com/charmbracelet/x/exp/golden`. They are pinned to pseudo-versions, and `fetch-metadata` calls any change between two pseudo-versions a patch. The third is `dependabot/fetch-metadata` itself, so that a new version of it never judges its own update. The ecosystem rule already holds it back, as an action, but it stays in `HELD_BACK` so that it stays held back even if Actions updates are ever allowed to auto-merge again.

The other two are the Agent Client Protocol dependencies: the adapter `@agentclientprotocol/claude-agent-acp`, an npm package, and the Go library `github.com/coder/acp-go-sdk`. Both are below version 1, so their minor updates can break. The fake agent in the tests shares the ACP library with the client, so a change to the library's wire format still passes `make check`, and only the real adapter tests it. A security update deep in the adapter's lockfile names the package it moves, not the adapter, which is why the whole folder waits and not only the adapter's name.

The `decide` job lists the pull request's changed files through the GitHub API with its own token, which is why the job has `pull-requests: read`. Any path under `adapters/claude-agent-acp/` makes the update wait, whatever its branch is called. So does a list that can't be read in full or comes back empty. `HELD_BACK` matches whole names, so a new major path of a held-back Go module, such as `github.com/coder/acp-go-sdk/v2`, needs its own `HELD_BACK` entry and its own exclude pattern.

When `decide` allows it, the `merge` job turns on auto-merge, then approves the pull request. Auto-merge waits for an approval anyway, so the order doesn't change what merges. But if turning on auto-merge fails, no approval is left behind on a pull request someone might later merge by hand. It runs no actions, only the `gh` command, so no third-party code ever shares a runner with the token it uses.

## The auto-merge token

The `merge` job uses a fine-grained personal access token on Cami's account, stored as the Dependabot secret `DEPENDABOT_AUTOMERGE_TOKEN`. Dependabot secrets reach only workflow runs that Dependabot starts. So approvals on Dependabot's pull requests show Cami's name, though the workflow gave them.

The token has these settings:

1. Resource owner: Cami's account. Repository access: only `ithinkicam/chorale`.
2. Permissions: Contents, read and write. Pull requests, read and write. Metadata, read-only, which GitHub always adds. Nothing else.
3. Expiry: none. Cami chose a token that never expires, so there is no renewal to keep up with.

The token deliberately lacks the Workflows permission. Actions updates, which change workflow files, never reach the `merge` job, so it never needs it.

On pull requests 9 and 10, the only two the job had tried to merge, the "Turn on auto-merge" step failed with "Resource not accessible by personal access token", naming `enablePullRequestAutoMerge`. The approval step before it had succeeded. Which permission the refusal was about isn't confirmed. Cami checks the token's permissions against the list above.

A personal token is used, rather than the workflow's own, for three reasons. The workflow's token could only approve with the setting described under "Merging" turned on. An approval from `github-actions` might not count toward "Protect main", while Cami's does, because she isn't the pull request's author. And a merge enabled by the workflow's token doesn't start the workflows that run on pushes to `main`.

To replace it, Cami creates a new token with the same settings at https://github.com/settings/personal-access-tokens/new and stores it:

```
gh secret set DEPENDABOT_AUTOMERGE_TOKEN --app dependabot --repo ithinkicam/chorale
```

`gh` asks for the token, so it never lands in the shell history. From a phone, she can store it on the website instead, at https://github.com/ithinkicam/chorale/settings/secrets/dependabot, by updating `DEPENDABOT_AUTOMERGE_TOKEN`. Then she deletes the old token on GitHub.

If the token is revoked or stops working, the `merge` job fails, and Dependabot's pull requests wait until a new one is stored. Nothing else breaks. If the token leaks, Cami revokes it on GitHub straight away. Because it never expires, a leaked copy stays usable until she does.

## Updates that wait for Cami

Major updates, including major GitHub Actions updates, wait for Cami. So do updates to the five held-back dependencies: `github.com/charmbracelet/x/exp/teatest/v2`, `github.com/charmbracelet/x/exp/golden`, `dependabot/fetch-metadata`, `@agentclientprotocol/claude-agent-acp` and `github.com/coder/acp-go-sdk`. So does every update that changes a file in the adapter's folder, `adapters/claude-agent-acp/`. She isn't asked to review the code. An agent reads the release notes, runs `make check` on the pull request's branch, and gives her a short summary: what changes, what breaks, and what it recommends. She makes the decision. Agents never merge one of these on their own.

Some of these need more checks by hand before Cami is asked. For any update in the adapter's folder, the agent reads the release notes, runs `make check` on the pull request's branch, runs `npm audit signatures` in `adapters/claude-agent-acp/`, checks the adapter's README again for the minimum Claude Code version, and runs the by-hand smoke test. For an update to the ACP library, it reads the release notes, runs `make check`, and runs the smoke test.

If a grouped update fails `make check`, an agent finds the package that broke it, and tells Dependabot to skip that version with a `@dependabot ignore` comment on the pull request.
