# Tasks

This change has no specs, so no task maps to a scenario. The workflow change is still built test first: the new cases in the fixture check are written and watched failing before the workflow changes. `make lint` runs the fixture check, so the commit for task 1.1 fails `make lint` on the fixture check's new assertions and nothing else, and its message says so and carries the failing output. Because this change edits a workflow and a check that `make lint` runs, its review briefs say so and ask whether any check is weakened.

## 1. Hold back the two ACP dependencies

- [ ] 1.1 In `scripts/check-dependabot-policy.sh`, add `@agentclientprotocol/claude-agent-acp` and `github.com/coder/acp-go-sdk` to the loop that asserts each held-back name is in `HELD_BACK`. Add four must-wait cases, as `design.md` describes under "The policy check learns the two names": the adapter alone as an npm patch update, the adapter grouped with `@fission-ai/openspec`, the ACP library alone as a Go patch update, and the ACP library grouped with `golang.org/x/text`. Run it on the current workflow and confirm it fails on exactly these: the two missing `HELD_BACK` names, and the four new cases, each with `merge=true, want merge=false`
- [ ] 1.2 Add both names to the end of `HELD_BACK` in `.github/workflows/dependabot-auto-merge.yml`, one per line. Confirm the fixture check passes in full and `make lint` passes
- [ ] 1.3 Run the fixture check against two copies of the workflow in a scratch directory, one with the adapter's name removed from `HELD_BACK` and one with the ACP library's removed. Confirm each fails on the missing name and on that dependency's two cases, and on nothing else. Put the output in the commit message
- [ ] 1.4 Add `github.com/coder/acp-go-sdk` to the `exclude-patterns` of the `go-minor-and-patch` group in `.github/dependabot.yml`, after the two Charm packages. Check the file's header comment still describes it correctly, and verify `make lint` passes

## 2. Documents

- [ ] 2.1 In the "Pull requests" section of `AGENTS.md`, change "the three held-back dependencies" to five, name all five, and give the reason for the two ACP dependencies: both are below version 1, so their minor updates can break, and the adapter needs a by-hand smoke test on every upgrade
- [ ] 2.2 In `docs/repository.md`, change "Three dependencies are held back" under "Auto-merge for Dependabot" to five, and add a paragraph on the two ACP dependencies with the reason, the library's exclude pattern, and that the adapter's Dependabot entry comes with `add-session-service`. Under "Updates that wait for Cami", name all five, and say the summary for an adapter update includes the by-hand smoke test
- [ ] 2.3 Check both documents against the writing rules in `AGENTS.md`, fixing what the md-check hook reports on each write

## 3. Finish

- [ ] 3.1 Run `make check` and `openspec validate --strict --all`, and verify both pass

## Follow-up

These are checked after the change merges, because they need a pull request that Dependabot opens.

- On the first Dependabot update to `github.com/coder/acp-go-sdk`, once `add-session-service` has added it to `go.mod`, the update comes in a pull request of its own, and the `decide` job's log shows `merge=false`.
- On the first Dependabot update to the adapter, once `add-session-service` has added its Dependabot entry, the `decide` job's log line shows the dependency as `@agentclientprotocol/claude-agent-acp` and `merge=false`.
