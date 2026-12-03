# Proposal: hold back the ACP adapter and library from auto-merge

## Why

Milestone 1 runs Claude Code through two Agent Client Protocol dependencies. The service uses the Go library `github.com/coder/acp-go-sdk`, and it starts the adapter `@agentclientprotocol/claude-agent-acp`, an npm package. Both are below version 1, so a minor update can break them. Dependabot's auto-merge takes patch and minor updates to Go modules and npm on its own, once the checks pass.

The checks can't catch a change in either one. The tests drive a fake agent, so they never run the real adapter. And the fake agent is built on the same ACP library as the client, so a change in the library's wire format moves both sides of every test together, and `make check` still passes. Only the real adapter tests it, through the by-hand smoke test.

The design of `add-session-service` asked Cami how to handle this, as its question 4. She chose to hold both back from auto-merge, as a small tooling change of its own, and to keep the ACP library out of the Go group so its updates don't hold up the rest. This proposal records her choice and plans the work. The adapter's Dependabot entry, which `add-session-service` adds, waits until this change is on `main`.

The reviews of this proposal raised one more gap, and Cami chose to close it. A security update deep in the adapter's lockfile reports the name of the package it moves, not the adapter's, so a hold-back by name alone would let it merge. So the policy also holds back every update that changes a file in the adapter's folder, whatever package it names.

## Milestone

This belongs to milestone 1 of `docs/plan.md`, one Claude session. It prepares the repository for the service that milestone builds.

## What Changes

- `@agentclientprotocol/claude-agent-acp` and `github.com/coder/acp-go-sdk` join `HELD_BACK` in `.github/workflows/dependabot-auto-merge.yml`. An update that names either one waits, whether it comes alone or in a group.
- The `decide` job gains a step, before the policy, that lists the pull request's changed files through the GitHub API, every page of them, with the job's own `GITHUB_TOKEN`. The policy gains a second list, `HELD_BACK_FOLDERS`, holding `adapters/claude-agent-acp`. An update waits if any changed file's path starts with a listed folder followed by a slash, whatever package it names and whatever its branch is called. If the list can't be read in full, or comes back empty, the update waits.
- The `decide` job gains its own `permissions` block, with `contents: read`, which the whole workflow has now, and `pull-requests: read`, which GitHub names for listing a pull request's files.
- `github.com/coder/acp-go-sdk` joins the `exclude-patterns` of the `go-minor-and-patch` group in `.github/dependabot.yml`. Its updates then come in a pull request of their own, so a held-back update doesn't keep the rest of the Go group from merging.
- `scripts/check-dependabot-policy.sh` runs the new step against a stand-in for `gh`, then the policy, on each case. It gains cases showing that an update to either dependency waits, alone and in a group; that an update changing files in the adapter's folder waits, alone or together with the root lockfile; that a root-only update and an update in a folder whose name only starts the same way still merge; and that an update whose file list can't be read in full, or is empty, waits. It fails if either name is missing from `HELD_BACK`, if the folder is missing from `HELD_BACK_FOLDERS`, if the new step is missing, comes after the policy, or doesn't read the right pull request, or if the job's permissions aren't exactly the two above. The cases are written first and seen to fail.
- `AGENTS.md` and `docs/repository.md` name all five held-back dependencies, where they now say there are three, and the held-back folder, and give the reason for the new ones. `docs/repository.md` also lists the by-hand checks an agent runs before Cami is asked to merge one of their updates. The header comments of the workflow and of `.github/dependabot.yml` are checked and kept accurate.

Updates to the two dependencies, and every update that changes a file in the adapter's folder, then wait for Cami, like the other held-back dependencies. Before she is asked, an agent runs the by-hand smoke test on any of these updates. For an update in the adapter's folder, it also reads the release notes, runs `make check` on the pull request's branch, runs `npm audit signatures` in the adapter's folder, and checks the adapter's README again for the minimum Claude Code version. For an update to the library, it reads the release notes and runs `make check`. Then it gives her a short summary.

## Out of scope

- The adapter's npm directory, `adapters/claude-agent-acp/`, is not added to `.github/dependabot.yml`. That folder exists only on the `add-session-service` branch, and that change adds the entry once this one is on `main`. Until then, nothing proposes version updates to the adapter, and its entries in `HELD_BACK` and `HELD_BACK_FOLDERS` take effect when the folder arrives.
- `github.com/coder/acp-go-sdk` isn't in `go.mod` on `main` yet. Its exclude pattern and its `HELD_BACK` entry take effect when `add-session-service` adds it.
- The smoke test itself. `add-session-service` defines it, and this change only says when an agent runs it.
- No change to the rulesets, the required checks, the auto-merge token, the ecosystem allow-list, the `merge` job, or the other three held-back dependencies.
- No check of `.github/dependabot.yml`. `HELD_BACK` and `HELD_BACK_FOLDERS` are what keep an update from merging, and they don't depend on how that file names branches or groups folders. The exclude pattern only keeps an update from delaying the rest of its group.

## Capabilities

### New Capabilities

None. This is a tooling change, so `.openspec.yaml` sets `skip_specs: true`. Nothing about how Chorale behaves for its user changes.

### Modified Capabilities

None.

## Impact

- `.github/workflows/dependabot-auto-merge.yml`: the `decide` job's new `permissions` block and its new step, the `env` and `run` blocks of its policy step, and the header comment.
- `.github/dependabot.yml`, the Go group's `exclude-patterns`.
- `scripts/check-dependabot-policy.sh`, which `make lint` runs, and its usage comment.
- `AGENTS.md`, the "Pull requests" section.
- `docs/repository.md`, the sections "Auto-merge for Dependabot" and "Updates that wait for Cami".
- No Go code, specs or tests of Chorale change.
