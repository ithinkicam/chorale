# Tasks

This change has no specs, so no task maps to a scenario. The workflow change is still built test first: the fixture check is written and watched failing before the policy changes. `make lint` must pass after each task, which is why the fixture check joins it only in task 1.4, once it passes. Steps that change settings on GitHub or a credential happen only with Cami's go-ahead. Because this change edits a workflow and `make lint`, its review briefs say so and ask whether any check is weakened.

## 1. Hold back GitHub Actions updates

- [x] 1.1 Write `scripts/check-dependabot-policy.sh`, as `design.md` describes under "The auto-merge policy stays inline". It takes the workflow file's path, extracts the policy step's `run` and `env` blocks with `awk`, checks the `env` block's `HELD_BACK` and output mappings, and runs the `run` block with `bash -e` and a temporary `GITHUB_OUTPUT` per case, using the workflow's own `HELD_BACK`. A Go patch and an npm minor update, under both npm spellings, and a grouped Go update of two dependencies that aren't held back, must merge. A GitHub Actions patch, an unknown ecosystem, a major update, each of the three held-back dependencies, a grouped Go update that includes one held-back dependency, and an update with no dependencies must wait. It reports every failing case before it exits, gives each must-wait case one reason to wait, and runs under macOS's `/bin/bash` 3.2 and BSD `awk`. It also asserts that the `merge` job turns on auto-merge before it approves. Run it on the current workflow and confirm it fails on exactly two cases, the GitHub Actions patch and the unknown ecosystem, because the current policy ignores the ecosystem, on the missing `ECOSYSTEM` mapping, and on the order of the `merge` job's steps
- [x] 1.2 Change the `decide` job: pass `package-ecosystem` to the policy as `ECOSYSTEM`, allow only the ecosystems in the allow-list, and print the ecosystem in the log line. Confirm the fixture check now passes on every policy case, though it still fails on the order of the `merge` job's steps until task 1.4
- [x] 1.3 Run the fixture check against copies of the workflow in a scratch directory, and confirm it fails on each: one changed to let GitHub Actions updates merge, one with `dependabot/fetch-metadata` removed from `HELD_BACK`, one whose `HELD_BACK` loop never sets `merge=false`, one with `ECOSYSTEM` mapped to the wrong output, and one that approves before turning on auto-merge. Put the output in the commit message
- [x] 1.4 In the `merge` job, turn on auto-merge before approving, and confirm the fixture check now passes in full. Add it to `make lint`, update the workflow's header comment, and verify `make lint` passes

## 2. Documents

- [x] 2.1 Rewrite the "Pull requests" section of `AGENTS.md` as `proposal.md` and `design.md` describe, including what the admin bypass skips and that agents never change a ruleset or a repository setting. Keep every rule about contributors, majors, held-back dependencies, force-pushing and pushing to `main`, and say that updates to the three held-back dependencies, including `dependabot/fetch-metadata`, wait for Cami
- [x] 2.2 Update `docs/repository.md`: what the admin bypass skips, in "The two rulesets on main", and the lead's merges there and in "Merging"; that GitHub Actions updates are held back from auto-merge and who merges them; the allow-list and why `fetch-metadata` stays in `HELD_BACK`; the new order of the `merge` job's steps; that the token deliberately lacks the Workflows permission, and the error pull requests 9 and 10 printed, without claiming which permission it was about; that updates to the three held-back dependencies still wait for Cami, in "Updates that wait for Cami"; the `cross-spawn` override under "Dependabot", with when to remove it; and and, as `design.md` describes under "The lead's login and workflow files", that the lead's `gh` login has no `workflow` scope, that it has merged a workflow change, and that if GitHub ever refuses such a merge, the lead brings it to Cami. Update the header comment of `.github/dependabot.yml` to match
- [x] 2.3 Check both documents against the writing rules in `AGENTS.md`, fixing what the md-check hook reports on each write. Verify every command they name runs as written or is marked as needing Cami

## 3. The cross-spawn override

- [x] 3.1 Add the `cross-spawn` override to `package.json` and regenerate `package-lock.json` with `npm install --ignore-scripts`. Verify `npm ls cross-spawn` shows a 7.1 version of at least 7.1.2, `npm audit` reports no critical vulnerability, `npm audit signatures` passes, the only vulnerable packages left are `tar` 7.5.23, `skills` and OpenSpec itself, through the known advisories in `tar` under OpenSpec's `skills` package, which `docs/repository.md` records with why they stay, and `make specs` and `openspec validate --strict --all` pass
- [x] 3.2 The lead reads the code diff of `cross-spawn` from 7.0.6 to the installed version, and records in the commit message that it changes only how commands start on Windows, or stops and reports what else it changes

## 4. Finish

- [x] 4.1 Run `make check` and `openspec validate --strict --all`, and verify both pass

## Workflow follow-up

These are checked after the change merges, because only a Dependabot pull request opened after the change merges runs the new workflow with Dependabot's secret.

- With Cami's go-ahead, she checks the `DEPENDABOT_AUTOMERGE_TOKEN` token's permissions on GitHub against `docs/repository.md`, most likely Contents, and corrects them. If a different permission turns out to be needed, `docs/repository.md` is updated to match.
- On the next Dependabot pull request for Go or npm, the `merge` job passes and auto-merge turns on. If it still fails, the lead brings Cami the log.
- On a pull request with auto-merge already on, a `@dependabot recreate` comment leads to a new `synchronize` run of `dependabot-auto-merge`, a fresh approval and the merge. If turning on auto-merge fails when it is already on, the lead changes that step to accept it, through a follow-up change.
- Dependabot alert 1 shows as fixed once the override reaches `main`.
