# Tasks

This change has no specs, so no task maps to a scenario. The workflow change is still built test first: the fixture check is written and watched failing before the policy changes. `make lint` must pass after each task. Steps that change settings on GitHub or a credential happen only with Cami's go-ahead. Because this change edits a workflow and `make lint`, its review briefs say so and ask whether any check is weakened.

## 1. Hold back GitHub Actions updates

- [ ] 1.1 Write `scripts/check-dependabot-policy.sh`, as `design.md` describes under "The auto-merge policy stays inline". It takes the workflow file's path, extracts the policy step's `run` block, and runs it with `UPDATE_TYPE`, `DEPENDENCIES`, `ECOSYSTEM` and `HELD_BACK` set. A Go patch and an npm minor update, under both npm spellings, must merge. A GitHub Actions patch, an unknown ecosystem, a major update, a held-back dependency and an update with no dependencies must wait. Run it on the current workflow and confirm it fails only because a GitHub Actions patch would merge
- [ ] 1.2 Change the `decide` job: pass `package-ecosystem` to the policy as `ECOSYSTEM`, allow only the ecosystems in the allow-list, and print the ecosystem in the log line. Confirm the fixture check passes. Add it to `make lint`, and verify `make lint` passes
- [ ] 1.3 Run the fixture check against a copy of the workflow in a scratch directory, changed to let GitHub Actions updates merge, and confirm it fails. Put the output in the commit message
- [ ] 1.4 In the `merge` job, turn on auto-merge before approving. Update the workflow's header comment. Verify `make lint` passes

## 2. Documents

- [ ] 2.1 Rewrite the "Pull requests" section of `AGENTS.md` as `proposal.md` and `design.md` describe, including what the admin bypass skips. Keep every rule about contributors, majors, force-pushing and pushing to `main`
- [ ] 2.2 Update `docs/repository.md`: what the admin bypass skips, in "The two rulesets on main", and the lead's merges there and in "Merging"; that GitHub Actions updates are held back from auto-merge and who merges them; the allow-list and why `fetch-metadata` stays in `HELD_BACK`; the new order of the `merge` job's steps; that the token deliberately lacks the Workflows permission, and what its refusal looks like in the log; and the `cross-spawn` override under "Dependabot", with when to remove it. Update the header comment of `.github/dependabot.yml` to match
- [ ] 2.3 Check both documents against the writing rules in `AGENTS.md`, fixing what the md-check hook reports on each write. Verify every command they name runs as written or is marked as needing Cami

## 3. The cross-spawn override

- [ ] 3.1 Add the `cross-spawn` override to `package.json` and regenerate `package-lock.json` with `npm install`. Verify `npm ls cross-spawn` shows a 7.1 version of at least 7.1.2, `npm audit` reports no vulnerability of any severity, and `make specs` and `openspec validate --strict --all` pass

## 4. Finish

- [ ] 4.1 Run `make check` and `openspec validate --strict --all`, and verify both pass

## Workflow follow-up

These are checked after the change merges, because Dependabot reads its workflows from `main`.

- With Cami's go-ahead, she checks the `DEPENDABOT_AUTOMERGE_TOKEN` token's permissions on GitHub against `docs/repository.md`, most likely Contents, and corrects them.
- On the next Dependabot pull request for Go or npm, the `merge` job passes and auto-merge turns on. If it still fails, the lead brings Cami the log.
- Dependabot alert 1 shows as fixed once the override reaches `main`.
