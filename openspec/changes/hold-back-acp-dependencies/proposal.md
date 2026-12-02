# Proposal: hold back the ACP adapter and library from auto-merge

## Why

Milestone 1 runs Claude Code through two Agent Client Protocol dependencies. The service uses the Go library `github.com/coder/acp-go-sdk`, and it starts the adapter `@agentclientprotocol/claude-agent-acp`, an npm package. Both are below version 1, so a minor update can break them. Dependabot's auto-merge takes patch and minor updates to Go modules and npm on its own, once the checks pass. The checks can't catch a change in the real adapter, because the tests drive a fake agent, and the adapter needs a by-hand smoke test on every upgrade.

The design of `add-session-service` asked Cami how to handle this, as its question 4. She chose to hold both back from auto-merge, as a small tooling change of its own, and to keep the ACP library out of the Go group so its updates don't hold up the rest. This proposal records her choice and plans the work. The adapter's Dependabot entry, which `add-session-service` adds, waits until this change is on `main`.

## Milestone

This belongs to milestone 1 of `docs/plan.md`, one Claude session. It prepares the repository for the service that milestone builds.

## What Changes

- `@agentclientprotocol/claude-agent-acp` and `github.com/coder/acp-go-sdk` join `HELD_BACK` in `.github/workflows/dependabot-auto-merge.yml`. An update that names either one waits, whether it comes alone or in a group.
- `github.com/coder/acp-go-sdk` joins the `exclude-patterns` of the `go-minor-and-patch` group in `.github/dependabot.yml`. Its updates then come in a pull request of their own, so a held-back update doesn't keep the rest of the Go group from merging.
- `scripts/check-dependabot-policy.sh` gains cases showing that an update to either dependency waits, alone and in a group, and it fails if either name is missing from `HELD_BACK`. The cases are written first and seen to fail.
- `AGENTS.md` and `docs/repository.md` name all five held-back dependencies, where they now say there are three. They give the reason for the two new ones: both are below version 1, so their minor updates can break, and the adapter needs a by-hand smoke test on every upgrade. The header comment of `.github/dependabot.yml` is checked and kept accurate.

Updates to the two dependencies then wait for Cami, like the other held-back dependencies. An agent reads the release notes, runs `make check` on the pull request's branch, runs the adapter's smoke test where the update touches it, and gives her a short summary.

## Out of scope

- The adapter's npm directory, `adapters/claude-agent-acp/`, is not added to `.github/dependabot.yml`. That folder exists only on the `add-session-service` branch, and that change adds the entry once this one is on `main`. Until then, nothing proposes updates to the adapter, and its name in `HELD_BACK` takes effect when the entry arrives.
- `github.com/coder/acp-go-sdk` isn't in `go.mod` on `main` yet. Its exclude pattern and its `HELD_BACK` entry take effect when `add-session-service` adds it.
- No change to the rulesets, the required checks, the auto-merge token, the ecosystem allow-list, or the other three held-back dependencies.
- No new check of `.github/dependabot.yml`. `HELD_BACK` is what keeps an update from merging, and the exclude pattern only keeps it from delaying the rest of its group.

## Capabilities

### New Capabilities

None. This is a tooling change, so `.openspec.yaml` sets `skip_specs: true`. Nothing about how Chorale behaves for its user changes.

### Modified Capabilities

None.

## Impact

- `.github/workflows/dependabot-auto-merge.yml`, the `HELD_BACK` list in the `decide` job.
- `.github/dependabot.yml`, the Go group's `exclude-patterns`.
- `scripts/check-dependabot-policy.sh`, which `make lint` runs.
- `AGENTS.md`, the "Pull requests" section.
- `docs/repository.md`, the sections "Auto-merge for Dependabot" and "Updates that wait for Cami".
- No Go code, specs or tests of Chorale change.
