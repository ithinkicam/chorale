# Tasks

This change has no specs, so no task maps to a scenario. The workflow change is still checked before it is trusted: the policy script is run against inputs that must merge and inputs that must wait. `make lint` must pass after each task. Steps that change settings on GitHub or a credential happen only with Cami's go-ahead.

## 1. Hold back GitHub Actions updates

- [ ] 1.1 Find the value `fetch-metadata` gives for `package-ecosystem` on a real run, from the `decide` job's log or the `fetch-metadata` source at the pinned commit, and record it in this task's commit message
- [ ] 1.2 Move the policy in the `decide` job into `scripts/dependabot-policy.sh`, which reads `UPDATE_TYPE`, `DEPENDENCIES`, `ECOSYSTEM` and `HELD_BACK` and prints `merge=true` or `merge=false`. Write `scripts/check-dependabot-policy.sh` first, as the fixture check: a Go patch and an npm minor update must merge, and a GitHub Actions patch, an unknown ecosystem, a major update and a held-back dependency must wait. Run it and confirm it fails because the policy script doesn't exist, then write the policy script and confirm it passes
- [ ] 1.3 Change the workflow to pass `package-ecosystem` to the policy script and run it, and add the fixture check to `make lint`. Verify `make lint` passes. Then run the fixture check against a copy of the policy script in a scratch directory, changed to let GitHub Actions updates merge, and confirm it fails

## 2. Documents

- [ ] 2.1 Rewrite the "Pull requests" section of `AGENTS.md` as `design.md` describes under "The lead merges with the admin bypass". Keep every rule about contributors, majors, held-back dependencies, force-pushing and pushing to `main`
- [ ] 2.2 Update `docs/repository.md`: GitHub Actions updates are held back and why, the allow-list in "Auto-merge for Dependabot", that the token deliberately lacks the Workflows permission, what its refusal looks like in the `merge` job's log, that the lead merges held-back Actions patch and minor updates, and the `cross-spawn` override under "Dependabot" with when to remove it. Update the header comment of `.github/dependabot.yml` to match
- [ ] 2.3 Read both documents aloud with md-check, and verify every command they name runs as written or is marked as needing Cami

## 3. The cross-spawn override and the token

- [ ] 3.1 Add the `cross-spawn` override to `package.json` and regenerate `package-lock.json` with `npm install`. Verify `npm ls cross-spawn` shows 7.1.0, `make specs` and `openspec validate --strict --all` pass, and `npm audit` reports no critical vulnerability
- [ ] 3.2 With Cami's go-ahead, she checks the `DEPENDABOT_AUTOMERGE_TOKEN` token's permissions on GitHub against `docs/repository.md` and corrects them. Verify on the next Dependabot pull request for Go or npm that the `merge` job passes and auto-merge turns on

## 4. Finish

- [ ] 4.1 Run `make check` and `openspec validate --strict --all`, and verify both pass
