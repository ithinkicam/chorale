# Design: hold back the ACP adapter and library from auto-merge

## Context

See `proposal.md` for why. Three facts about the current setup shape the approach.

First, the `decide` job in `.github/workflows/dependabot-auto-merge.yml` reads `HELD_BACK` from its `env` block, as a folded list of names. It splits the update's `dependency-names` on commas and spaces, and sets `merge=false` if any name equals one in `HELD_BACK`. So a grouped update that includes a held-back name waits as a whole. Adding a name to the list is all the policy needs.

Second, `.github/dependabot.yml` groups Go patch and minor updates into `go-minor-and-patch`, and leaves the two Charm packages out through `exclude-patterns`, so each comes in a pull request of its own. Without the same for the ACP library, a minor update to it would land in the Go group, and the whole group would wait for Cami.

Third, `scripts/check-dependabot-policy.sh` takes the workflow file's path, asserts that every held-back name it knows is in `HELD_BACK`, and runs the policy's `run` block against cases that must merge and cases that must wait. `make lint` runs it on the real workflow, and a changed copy in a scratch directory shows it can fail.

## Goals and non-goals

The goal is that no update to `@agentclientprotocol/claude-agent-acp` or `github.com/coder/acp-go-sdk` merges without Cami, and that a held-back update to the ACP library doesn't hold up the other Go updates.

The non-goals: no Dependabot entry for the adapter's directory, which `add-session-service` adds, and no change to the policy's logic, the allow-list, the token or the rulesets.

## Decisions

### Both names go in `HELD_BACK`

The two names are added to the end of the folded `HELD_BACK` list in the `decide` job, one per line like the others. The adapter's name is the scoped npm name, `@agentclientprotocol/claude-agent-acp`, which is how `fetch-metadata` reports an npm dependency. The library's name is its module path. Neither name holds a glob character, so the policy's unquoted `for held in $HELD_BACK` loop takes each one as it is.

The adapter's name goes in now, though nothing proposes updates to it until `add-session-service` adds its Dependabot entry. That is the order Cami chose: the hold-back is on `main` first, so the very first adapter update Dependabot opens already waits.

### The ACP library leaves the Go group

`github.com/coder/acp-go-sdk` is added to the `exclude-patterns` of `go-minor-and-patch`, after the two Charm packages. Its updates then come one per pull request, and the group keeps auto-merging. The exclude pattern is only a convenience. If it were missing, the library's update would come in the group and the whole group would wait, which is safe but slow. So this change doesn't add a check of `dependabot.yml`.

The adapter needs no exclude pattern here. It will live in its own directory, `adapters/claude-agent-acp/`, with its own Dependabot entry, so its updates never share a pull request with the root `package.json`. How that entry groups its updates is for `add-session-service` to decide, and the `HELD_BACK` entry holds them back either way.

### The policy check learns the two names

The loop in `scripts/check-dependabot-policy.sh` that asserts each held-back name is in `HELD_BACK` gains the two new names. So the check fails if either is removed from the workflow.

Four new must-wait cases join the others. Following the script's rule that each must-wait case waits for one reason only, each uses a patch update in its own ecosystem:

1. The adapter alone, as an npm patch update.
2. The adapter in a group, as an npm patch update that also names `@fission-ai/openspec`.
3. The ACP library alone, as a Go patch update.
4. The ACP library in a group, as a Go patch update that also names `golang.org/x/text`.

The library's grouped case can't happen once the exclude pattern is in place, but the policy shouldn't rely on the grouping, so it is tested anyway.

### The documents name all five

`AGENTS.md` says Cami approves "the three held-back dependencies" and names them. It changes to five, adding the two ACP names, and gives the reason in a sentence. `docs/repository.md` says "Three dependencies are held back" under "Auto-merge for Dependabot", and names three under "Updates that wait for Cami". Both become five. The first gains a paragraph on the two ACP dependencies: both are below version 1, so their minor updates can break, and the adapter needs a by-hand smoke test on every upgrade, which no check in continuous integration can stand in for. It also says the library comes in a pull request of its own because of the exclude pattern, and the adapter through its own Dependabot entry. The second says the agent's summary for an adapter update includes the smoke test.

The header comment of `.github/dependabot.yml` already says the dependencies left out of the groups wait for Cami, which stays true. The workflow's header comment speaks of `HELD_BACK` without naming its entries, so it stays as it is.

## Test strategy

None of the test layers in `docs/testing.md` covers repository tooling, since they test Chorale itself. The cover here is the fixture check `scripts/check-dependabot-policy.sh`, which `make lint` runs, as in the change that introduced it.

- Holding back both dependencies, alone and in a group, is covered by the four new must-wait cases. They are run against the current workflow first and seen to fail, each reporting `merge=true, want merge=false`, and the check also fails because `HELD_BACK` doesn't name either dependency. Adding the names makes them pass.
- That the check fails if either name is removed is shown on copies of the workflow in a scratch directory, never by editing the repo's file. One copy drops the adapter's name and the other drops the library's. Each must fail on the missing name and on that dependency's two cases. The output goes in the commit message.
- The exclude pattern and the documents have no automated check. The exclude pattern is read by Dependabot on GitHub, and its effect is checked after the merge, on the first update to the library that Dependabot opens. The documents are checked against the writing rules in `AGENTS.md`.

## Risks and trade-offs

Every update to either dependency now needs Cami's decision. The adapter released 0.114.0 on 2026-12-01 and moves fast, so this may come weekly. That is the cost Cami accepted in choosing the hold-back, and the weekly schedule with its seven-day cooldown keeps it to at most one pull request per dependency each week.

If `fetch-metadata` ever reports the adapter under a name other than its scoped npm name, the hold-back would miss it and the update could auto-merge. The first adapter update after `add-session-service` adds its entry shows the reported name in the `decide` job's log line. Until then this is unconfirmed, and the lead checks that log line on the first adapter pull request.
