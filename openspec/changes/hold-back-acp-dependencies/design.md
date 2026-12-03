# Design: hold back the ACP adapter and library from auto-merge

## Context

See `proposal.md` for why. Four facts about the current setup shape the approach.

First, the `decide` job in `.github/workflows/dependabot-auto-merge.yml` reads `HELD_BACK` from its `env` block, as a folded list of names. It splits the update's `dependency-names` on commas and spaces, and sets `merge=false` if any name equals one in `HELD_BACK`. So a grouped update that includes a held-back name waits as a whole. Adding a name to the list is all the policy needs for a name.

Second, the policy doesn't read the update's directory. `fetch-metadata` offers it as the `directory` output, and the policy step maps only `package-ecosystem`, `update-type` and `dependency-names` into its `env` block.

Third, `.github/dependabot.yml` groups Go patch and minor updates into `go-minor-and-patch`, and leaves the two Charm packages out through `exclude-patterns`, so each comes in a pull request of its own. Without the same for the ACP library, a minor update to it would land in the Go group, and the whole group would wait for Cami.

Fourth, `scripts/check-dependabot-policy.sh` takes the workflow file's path, asserts that every held-back name it knows is in `HELD_BACK`, asserts that each `env` variable is mapped to the right `fetch-metadata` output, and runs the policy's `run` block against cases that must merge and cases that must wait. `make lint` runs it on the real workflow, and a changed copy in a scratch directory shows it can fail.

## Goals and non-goals

The goal is that no update to `@agentclientprotocol/claude-agent-acp` or `github.com/coder/acp-go-sdk`, and no update in the adapter's folder, merges without Cami. A held-back update to the ACP library shouldn't hold up the other Go updates.

The non-goals: no Dependabot entry for the adapter's directory, which `add-session-service` adds, and no change to the allow-list, the token or the rulesets. The policy's logic changes only by the directory rule.

## Decisions

### Both names go in `HELD_BACK`

The two names are added to the end of the folded `HELD_BACK` list in the `decide` job, one per line like the others. The adapter's name is the scoped npm name, `@agentclientprotocol/claude-agent-acp`, which is how `fetch-metadata` reports an npm dependency. The library's name is its module path. Neither name holds a glob character, so the policy's unquoted `for held in $HELD_BACK` loop takes each one as it is.

The adapter's name goes in now, though nothing proposes updates to it until `add-session-service` adds its Dependabot entry. That is the order Cami chose: the hold-back is on `main` first, so the very first adapter update Dependabot opens already waits.

`HELD_BACK` matches whole names, so a new major version of a held-back Go module needs its own entry. If the library ever moves to `github.com/coder/acp-go-sdk/v2`, that path is added to `HELD_BACK` and to the exclude patterns in the same change. The same holds for the `teatest/v2` entry.

### The adapter's folder is held back too

A security update can move a package deep in `adapters/claude-agent-acp/package-lock.json` without moving the adapter. `fetch-metadata` then reports that package's name, not the adapter's, so `HELD_BACK` would let it merge, and continuous integration never installs `adapters/` to notice. Cami chose to hold back the whole folder.

The policy step gains three `env` entries:

```
DIRECTORY: ${{ steps.metadata.outputs.directory }}
HEAD_BRANCH: ${{ github.head_ref }}
HELD_BACK_DIRECTORIES: >-
  /adapters/claude-agent-acp
```

Its `run` block gains a loop after the name loop. For each entry of `HELD_BACK_DIRECTORIES`, it sets `merge=false` if `DIRECTORY` equals the entry, or if `HEAD_BRANCH` contains the entry followed by a slash, as in `[[ "$HEAD_BRANCH" == *"$held/"* ]]`. The directory match is exact, like the name match. The rule adds ways to wait and none to merge, so it can't let through anything the policy already holds back.

The branch name is passed through `env`, never written into the `run` block, so a branch name can't inject a command. The `decide` job runs only for Dependabot's pull requests from this repository, so `github.head_ref` is always set and always Dependabot's own branch.

The policy reads the `directory` output of `fetch-metadata`, and the form it takes was read from the source at the pinned commit, `25dd0e34f4fe68f24cc83900b1fe3fe149efef98`, which is v3.1.0. In `src/dependabot/output.ts`, `directory` is the directory of the first updated dependency, and a grouped update has one directory for all of them. In `src/dependabot/update_metadata.ts`, the directory comes from the pull request's branch name, not from `dependabot.yml`. The function `branchNameToDirectoryName` splits the branch name on its delimiter, which is the character after `dependabot`, drops the first two pieces, `dependabot` and the ecosystem, and drops from the end as many pieces as the dependency's name or the group's name splits into. It joins what is left with slashes and puts one slash in front.

So the output has a leading slash and no trailing slash. An update in the adapter's folder reports `/adapters/claude-agent-acp`, and an update in the root folder reports `/`, because nothing is left between the ecosystem and the name. For example, the branch `dependabot/npm_and_yarn/adapters/claude-agent-acp/anthropic-ai/claude-agent-sdk-0.3.334` splits into six pieces. Dropping the first two and the two pieces of `@anthropic-ai/claude-agent-sdk` leaves `adapters` and `claude-agent-acp`. A grouped branch such as `dependabot/npm_and_yarn/adapters/claude-agent-acp/adapter-minor-and-patch-1a2b3c4d5e` loses one piece for the group's name, and gives the same directory.

The derivation has one weak case. For an update of several dependencies that isn't a group, it assumes one piece of the branch name is "and". If Dependabot names such a branch another way, such as with a `multi-` hash, the count goes wrong. The branch `dependabot/npm_and_yarn/adapters/claude-agent-acp/multi-1a2b3c4d5e`, with two dependencies, reports `/`. That is why the policy also reads the branch name itself. Every Dependabot branch for the folder starts `dependabot/npm_and_yarn/adapters/claude-agent-acp/`, so it contains `/adapters/claude-agent-acp/` whatever `fetch-metadata` reports. The trailing slash keeps a folder whose name only starts the same way from matching.

That the reported directory is exactly `/adapters/claude-agent-acp` on a live run, and that the branch name has that form, are unconfirmed until Dependabot opens its first pull request in the folder. The `decide` job's log line gains the directory and the branch, so the lead can read them there, and the follow-up list says so.

### The ACP library leaves the Go group

`github.com/coder/acp-go-sdk` is added to the `exclude-patterns` of `go-minor-and-patch`, after the two Charm packages. Its updates then come one per pull request, and the group keeps auto-merging. The exclude pattern is only a convenience. If it were missing, the library's update would come in the group and the whole group would wait, which is safe but slow. So this change doesn't add a check of `dependabot.yml`.

The adapter needs no exclude pattern here. It will live in its own directory, `adapters/claude-agent-acp/`, with its own Dependabot entry, so its updates never share a pull request with the root `package.json`. How that entry groups its updates is for `add-session-service` to decide, and `HELD_BACK_DIRECTORIES` holds them back either way.

### The policy check learns the names and the folder

The loop in `scripts/check-dependabot-policy.sh` that asserts each held-back name is in `HELD_BACK` gains the two new names. A second assertion reads `HELD_BACK_DIRECTORIES` from the `env` block the same way and checks that it names `/adapters/claude-agent-acp`. The loop that checks each `env` variable's mapping gains `DIRECTORY`, which must be `${{ steps.metadata.outputs.directory }}`. A separate assertion checks that `HEAD_BRANCH` is `${{ github.head_ref }}`. So the check fails if either name or the folder is removed, or if the policy stops reading the directory or the branch.

The script's `decide` function gains two arguments, the directory and the branch name, which it passes to the policy as `DIRECTORY` and `HEAD_BRANCH`, together with `HELD_BACK_DIRECTORIES` as read from the workflow. Every existing case runs in the root folder, `/`, the only folder with a Dependabot entry on `main`, on a root-folder branch, `dependabot/go_modules/golang.org/x/text-0.99.0`. So no existing case changes what it tests.

Eight new cases join the others. The script's rule is that each must-wait case waits for one reason only. So each name case is a patch update in the root folder, which an update of a name not held back would merge, and the folder case names a package that isn't held back. Every npm case uses the spelling `npm_and_yarn`, the one Dependabot's branch names use.

1. Must wait: the adapter alone, as an `npm_and_yarn` patch update in `/`.
2. Must wait: the adapter in a group, as an `npm_and_yarn` patch update in `/` that also names `@fission-ai/openspec`.
3. Must wait: the ACP library alone, as a `go_modules` patch update in `/`.
4. Must wait: the ACP library in a group, as a `go_modules` patch update in `/` that also names `golang.org/x/text`.
5. Must wait: an `npm_and_yarn` patch update of `@anthropic-ai/claude-agent-sdk` with the directory `/adapters/claude-agent-acp`, on a root-folder branch, so it waits on the directory alone.
6. Must merge: the same update of `@anthropic-ai/claude-agent-sdk` in `/`, on a root-folder branch.
7. Must wait: an `npm_and_yarn` patch update naming `@anthropic-ai/claude-agent-sdk, zod` with the directory `/`, on the branch `dependabot/npm_and_yarn/adapters/claude-agent-acp/multi-1a2b3c4d5e`, so it waits on the branch alone.
8. Must merge: the same update with the directory `/`, on the root-folder branch `dependabot/npm_and_yarn/multi-1a2b3c4d5e`.

The library's grouped case can't happen once the exclude pattern is in place, but the policy shouldn't rely on the grouping, so it is tested anyway. The sixth and eighth cases show the folder rule doesn't reach past its folder.

### The documents name all five and the folder

`AGENTS.md` says Cami approves "the three held-back dependencies" and names them. It changes to five, adds the two ACP names and the adapter's folder, and gives the reason in a sentence: both are below version 1, so their minor updates can break, and only the real adapter tests a change to either of them.

`docs/repository.md` opens its paragraph on held-back dependencies with "Three dependencies are held back, and each comes in a pull request of its own." That sentence is rewritten, because the adapter's updates don't come one per pull request through an exclude pattern. It becomes: five dependencies are held back, and so is every update in the adapter's folder. The three it already names and the ACP library each come in a pull request of their own, through the groups' exclude patterns, and the adapter's folder has its own Dependabot entry, which `add-session-service` adds. The list of conditions above it gains a fifth, that the update isn't in a held-back folder.

A new paragraph after it gives the reason for the ACP dependencies. Both are below version 1. The fake agent shares the ACP library with the client, so a change to the library's wire format passes `make check`, and only the real adapter tests it. A security update deep in the adapter's lockfile names another package, which is why the whole folder waits. The paragraph also says that `fetch-metadata` reports the folder as `/adapters/claude-agent-acp`, that the policy checks the branch name as well because that report can be wrong for an update of several packages, and that a new major path of a held-back Go module needs its own `HELD_BACK` entry.

Under "Updates that wait for Cami", the list of held-back dependencies becomes five, and the adapter's folder joins it. A new paragraph lists the by-hand checks before Cami is asked. For any update in the adapter's folder, the agent reads the release notes, runs `make check` on the pull request's branch, runs `npm audit signatures` in `adapters/claude-agent-acp/`, checks the adapter's README again for the minimum Claude Code version, and runs the by-hand smoke test. For an update to the ACP library, it reads the release notes, runs `make check`, and runs the smoke test.

The header comment of `.github/dependabot.yml` already says the dependencies left out of the groups wait for Cami, which stays true. The workflow's header comment says that the dependencies named in `HELD_BACK` wait, and gains the updates in a folder named in `HELD_BACK_DIRECTORIES`.

## Test strategy

None of the test layers in `docs/testing.md` covers repository tooling, since they test Chorale itself. The cover here is the fixture check `scripts/check-dependabot-policy.sh`, which `make lint` runs, as in the change that introduced it.

- Holding back both dependencies, alone and in a group, and holding back the adapter's folder by directory and by branch, are covered by the six new must-wait cases. They are run against the current workflow first and seen to fail, each reporting `merge=true, want merge=false`. The check also fails because `HELD_BACK` doesn't name either dependency, because the workflow has no `HELD_BACK_DIRECTORIES` naming the folder, and because neither `DIRECTORY` nor `HEAD_BRANCH` is mapped. Changing the workflow makes them pass.
- The two must-merge cases for the root folder pass against the current workflow, since nothing there holds back a folder yet. That they can fail is shown on a scratch copy whose `HELD_BACK_DIRECTORIES` holds `/`, which makes every must-merge case wait.
- That the check fails if any part of the change is undone is shown on copies of the workflow in a scratch directory, never by editing the repo's file. There are eight copies. One drops the adapter's name, and one drops the library's. One drops the folder from `HELD_BACK_DIRECTORIES`. One drops the `DIRECTORY` mapping, and one drops the `HEAD_BRANCH` mapping. One drops the directory comparison from the `run` block, and one drops the branch comparison. The last holds back `/`. Each must fail on what it undoes and nothing else. The output goes in the commit that changes the workflow.
- The exclude pattern and the documents have no automated check. The exclude pattern is read by Dependabot on GitHub, and its effect is checked after the merge, on the first update to the library that Dependabot opens. The documents are checked against the writing rules in `AGENTS.md`.

## Risks and trade-offs

Every update to either dependency, and every update in the adapter's folder, now needs Cami's decision and a by-hand smoke test. The adapter released 0.114.0 on 2026-12-01 and moves fast, so this may come weekly. That is the cost Cami accepted in choosing the hold-back. The weekly schedule with its seven-day cooldown keeps it to at most one version update per dependency each week. Security updates ignore both, so the folder can bring more.

If `fetch-metadata` ever reports the adapter under a name other than its scoped npm name, the name rule would miss it, though the folder rule still holds any update in the adapter's folder. The first adapter update after `add-session-service` adds its entry shows the reported name and directory in the `decide` job's log line. Until then both are unconfirmed, and the lead checks that line on the first adapter pull request.

`fetch-metadata` works the directory out from the branch name, and for an update of several dependencies that isn't a group, the directory can come out as `/`. That case is closed: the policy also waits when the branch name contains `/adapters/claude-agent-acp/`, whatever directory is reported. How Dependabot names the branch of a security update that moves several packages in one folder is still unconfirmed, so the follow-up list keeps the live check of the log line. `fetch-metadata` reads the folder from that same branch name, so a branch that didn't name the folder would hide it from every rule.
