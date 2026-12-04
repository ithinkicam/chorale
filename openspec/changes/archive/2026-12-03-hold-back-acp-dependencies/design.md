# Design: hold back the ACP adapter and library from auto-merge

## Context

See `proposal.md` for why. Four facts about the current setup shape the approach.

First, the `decide` job in `.github/workflows/dependabot-auto-merge.yml` reads `HELD_BACK` from its `env` block, as a folded list of names. It splits the update's `dependency-names` on commas and spaces, and sets `merge=false` if any name equals one in `HELD_BACK`. So a grouped update that includes a held-back name waits as a whole. Adding a name to the list is all the policy needs for a name.

Second, the policy knows nothing about which files an update changes. The workflow's only permission is `contents: read`, set at the top of the file, and the `decide` job has no `permissions` block of its own.

Third, `.github/dependabot.yml` groups Go patch and minor updates into `go-minor-and-patch`, and leaves the two Charm packages out through `exclude-patterns`, so each comes in a pull request of its own. Without the same for the ACP library, a minor update to it would land in the Go group, and the whole group would wait for Cami.

Fourth, `scripts/check-dependabot-policy.sh` takes the workflow file's path, asserts that every held-back name it knows is in `HELD_BACK`, asserts that each `env` variable is mapped to the right `fetch-metadata` output, and runs the policy's `run` block against cases that must merge and cases that must wait. `make lint` runs it on the real workflow, and a changed copy in a scratch directory shows it can fail.

## Goals and non-goals

The goal is that no update to `@agentclientprotocol/claude-agent-acp` or `github.com/coder/acp-go-sdk`, and no update that changes a file in the adapter's folder, merges without Cami. A held-back update to the ACP library shouldn't hold up the other Go updates.

The non-goals: no Dependabot entry for the adapter's directory, which `add-session-service` adds, and no change to the allow-list, the token, the `merge` job or the rulesets. The policy's logic changes only by the folder rule.

## Decisions

### Both names go in `HELD_BACK`

The two names are added to the end of the folded `HELD_BACK` list in the `decide` job, one per line like the others. The adapter's name is the scoped npm name, `@agentclientprotocol/claude-agent-acp`, which is how `fetch-metadata` reports an npm dependency. The library's name is its module path. Neither name holds a glob character, so the policy's unquoted `for held in $HELD_BACK` loop takes each one as it is.

The adapter's name goes in now, though nothing proposes updates to it until `add-session-service` adds its Dependabot entry. That is the order Cami chose: the hold-back is on `main` first, so the very first adapter update Dependabot opens already waits.

`HELD_BACK` matches whole names, so a new major version of a held-back Go module needs its own entry. If the library ever moves to `github.com/coder/acp-go-sdk/v2`, that path gets its own `HELD_BACK` entry and its own exclude pattern, in the same change. The same holds for the `teatest/v2` entry.

### The adapter's folder is held back by the files an update changes

A security update can move a package deep in `adapters/claude-agent-acp/package-lock.json` without moving the adapter. `fetch-metadata` then reports that package's name, not the adapter's, so `HELD_BACK` would let it merge, and continuous integration never installs `adapters/` to notice. Cami chose to hold back the whole folder.

The policy decides by the files the pull request changes. Earlier versions of this design took the folder from the branch name, and each round of review found another way a branch name could hide it: an update of several packages, a custom branch-name setting, and a `directories:` entry whose grouped branch is named after the root folder. The list of changed files doesn't depend on how the branch is named or how `dependabot.yml` groups its folders. If an update touches the adapter's folder at all, the list says so.

A new step, `files`, runs after `fetch-metadata` and before the policy:

```
- id: files
  name: List the changed files
  env:
    GH_TOKEN: ${{ github.token }}
    REPOSITORY: ${{ github.repository }}
    PR_NUMBER: ${{ github.event.pull_request.number }}
    CHANGED_COUNT: ${{ github.event.pull_request.changed_files }}
  run: |
    list="$RUNNER_TEMP/changed-files"
    if gh api --paginate "repos/$REPOSITORY/pulls/$PR_NUMBER/files" --jq '.[].filename' > "$list.partial"; then
      count=$(wc -l < "$list.partial" | tr -d ' ')
      if [[ "$count" -gt 0 && "$count" == "$CHANGED_COUNT" ]]; then mv "$list.partial" "$list"; fi
    fi
    if [[ -f "$list" ]]; then cat "$list"; else echo "The changed files couldn't be read in full."; fi
```

`gh` is installed on GitHub's Ubuntu runners. The `--paginate` flag follows every page, and `--jq` prints one path per line. The list is kept only if the call succeeds, it holds at least one path, and the number of paths equals the pull request's `changed_files` count. GitHub's list of a pull request's files stops at 3,000, so the count check turns a cut-short list into an unread one. Every update Dependabot opens changes at least one file, so an empty list counts as unread too, even when the count it is compared with is also zero. The step never fails on its own: a failed call sits in the `if`, so the policy still runs and decides. The step prints the list, or says it couldn't read it, so the log shows what the policy saw.

The policy step gains one `env` entry:

```
HELD_BACK_FOLDERS: >-
  adapters/claude-agent-acp
```

Its `run` block gains this after the name loop:

```
list="$RUNNER_TEMP/changed-files"
if [[ -f "$list" ]]; then
  while IFS= read -r path; do
    for held in $HELD_BACK_FOLDERS; do
      if [[ "$path" == "$held/"* ]]; then merge=false; fi
    done
  done < "$list"
else
  merge=false
fi
```

The paths the API gives are relative to the repository's root, with no leading slash, so the folder is written the same way. The trailing slash in the match keeps a folder whose name only starts the same way, such as `adapters/claude-agent-acp-old/`, from matching. The API names a renamed file by its new path, so a file moved out of the folder wouldn't count. Dependabot doesn't rename files, so the rule needs no more, and the documents say only that it looks at the paths an update changes. If the list isn't there, because the call failed or the list came back short or empty, the update waits. The rule adds ways to wait and none to merge, so it can't let through anything the policy already holds back.

A grouped update that moves the root lockfile and the adapter's lockfile together, as a `directories:` entry can make, changes a file in the adapter's folder and waits. So does a `multi-` branch, a `target-branch`, or any branch-name setting. None of them needs a rule of its own, and `.github/dependabot.yml` needs no assertion to protect the folder rule.

Nothing from the pull request reaches the `run` blocks except through `env`, so neither a file name nor a branch name can inject a command. The `decide` job runs only for Dependabot's pull requests from this repository, so the pull request number always names one of Dependabot's.

### The `decide` job gets its own least permission

Listing a pull request's files is the REST call `GET /repos/{owner}/{repo}/pulls/{pull_number}/files`. GitHub's documentation names the "Pull requests" read permission for it. The `decide` job gains a `permissions` block of its own:

```
permissions:
  contents: read
  pull-requests: read
```

A job's `permissions` block replaces the workflow's for that job, so it repeats `contents: read`, which the job has now, and adds `pull-requests: read`. Both are read-only. The workflow-level `contents: read` stays as it is, so the `merge` job, which uses its own token, is unchanged.

The repository is public, and a public pull request's files can be read without the extra permission. Granting it anyway keeps the hold-back working if the repository ever turns private. Without it a private repository's call would fail, and every Dependabot update would wait: safe, but auto-merge would stop. `fetch-metadata` runs in the same job and already holds the job's token, so it gains read access to pull requests too. That is read-only, on a public repository, and it can't approve or merge anything.

### The ACP library leaves the Go group

`github.com/coder/acp-go-sdk` is added to the `exclude-patterns` of `go-minor-and-patch`, after the two Charm packages. Its updates then come one per pull request, and the group keeps auto-merging. The exclude pattern is only a convenience. If it were missing, the library's update would come in the group and the whole group would wait, which is safe but slow. So this change doesn't add a check of `dependabot.yml`.

The adapter needs no exclude pattern here. How `add-session-service` writes the adapter's Dependabot entry, as an entry of its own or as part of a `directories:` list, and how it groups the updates, is for that change to decide. The folder rule holds back any update that changes a file in the folder either way.

### The policy check runs the new step and learns the names and the folder

The loop in `scripts/check-dependabot-policy.sh` that asserts each held-back name is in `HELD_BACK` gains the two new names. A second assertion reads `HELD_BACK_FOLDERS` from the policy step's `env` block the same way and checks that it names `adapters/claude-agent-acp`.

New assertions on the `decide` job check that it has a step with id `files` before the step with id `policy`; that the `files` step maps `GH_TOKEN` to `${{ github.token }}`, `REPOSITORY` to `${{ github.repository }}`, `PR_NUMBER` to `${{ github.event.pull_request.number }}` and `CHANGED_COUNT` to `${{ github.event.pull_request.changed_files }}`; and that the job's `permissions` block holds exactly `contents: read` and `pull-requests: read`.

The script runs the `files` step's `run` block before the policy's on every case. It puts a stand-in `gh` first on the `PATH`. The stand-in fails unless its arguments are exactly `api --paginate repos/example/chorale/pulls/7/files --jq .[].filename`, and otherwise prints the case's changed files, one path per line, each line ending in a newline as real `--jq` output does. The script sets `REPOSITORY`, `PR_NUMBER` and `CHANGED_COUNT` to match, and gives each case a fresh `RUNNER_TEMP`. A case can also make the stand-in fail, give a `CHANGED_COUNT` larger than its list, or give an empty list with a `CHANGED_COUNT` of zero. So the check covers the call's arguments, pagination among them, the count check, and the file both steps share, not only the policy.

If the `files` step is missing, the script reports it once, as one failure, and skips the assertions on its mappings and on its order, since there is no step to check. It still runs the policy on every case, so the test-first run shows every case that fails. The order assertion runs only when both the `files` step and the `policy` step are there, as the existing order assertion on the `merge` job does. The script's usage comment gains a line saying it also runs the `files` step against a stand-in `gh` and checks the job's permissions.

Every existing case changes only root files that fit its ecosystem, such as `go.mod` and `go.sum`, so no existing case changes what it tests.

Eleven new cases join the others. The script's rule is that each must-wait case waits for one reason only. So each name case is a patch update that changes only root files, which an update of a name not held back would merge, and each folder case names a package that isn't held back. Every npm case uses the spelling `npm_and_yarn`.

1. Must wait: the adapter alone, as an `npm_and_yarn` patch update changing `package.json` and `package-lock.json`.
2. Must wait: the adapter in a group, as the same kind of update that also names `@fission-ai/openspec`.
3. Must wait: the ACP library alone, as a `go_modules` patch update changing `go.mod` and `go.sum`.
4. Must wait: the ACP library in a group, as the same kind of update that also names `golang.org/x/text`.
5. Must wait: an `npm_and_yarn` patch update of `@anthropic-ai/claude-agent-sdk` changing only `adapters/claude-agent-acp/package.json` and `adapters/claude-agent-acp/package-lock.json`.
6. Must wait: an `npm_and_yarn` patch update of `zod` changing `package-lock.json` and `adapters/claude-agent-acp/package-lock.json` together.
7. Must merge: the same update of `zod` changing only `package.json` and `package-lock.json`.
8. Must merge: the same update of `zod` changing only `adapters/claude-agent-acp-old/package.json`.
9. Must wait: the root-only update of case 7, with the stand-in `gh` failing.
10. Must wait: the root-only update of case 7, with the list holding only `package-lock.json` and `CHANGED_COUNT` set to 2.
11. Must wait: the root-only update of case 7, with an empty list and `CHANGED_COUNT` set to 0.

The library's grouped case can't happen once the exclude pattern is in place, but the policy shouldn't rely on the grouping, so it is tested anyway. The seventh and eighth cases show the folder rule doesn't reach past its folder. The tenth and eleventh cases are this design's additions to the cases the brief named, and they cover the count check: a short list and an empty one.

### The documents name all five and the folder

`AGENTS.md` says Cami approves "the three held-back dependencies" and names them. It changes to five, adds the two ACP names and every update that changes a file in the adapter's folder, and gives the reason in a sentence: both are below version 1, so their minor updates can break, and only the real adapter tests a change to either of them. The section's next paragraph, which says Dependabot's patch and minor updates for Go modules and npm merge on their own, gains "apart from the held-back ones above", so the sentence is true when read on its own.

`docs/repository.md` opens its paragraph on held-back dependencies with "Three dependencies are held back, and each comes in a pull request of its own." That sentence is rewritten, because the adapter's updates don't come one per pull request through an exclude pattern. It becomes: five dependencies are held back, and so is every update that changes a file in the adapter's folder. The three it already names and the ACP library each come in a pull request of their own, through the groups' exclude patterns, and the adapter's folder gets its Dependabot entry from `add-session-service`. The list of conditions above it gains a fifth, that the update changes no file in a held-back folder, and that its changed files could be read in full. The sentence that introduces the conditions, which says the `decide` job reads the update with `dependabot/fetch-metadata`, gains that it also lists the update's changed files.

Two short paragraphs follow it. The first gives the reason for the ACP dependencies. Both are below version 1. The fake agent shares the ACP library with the client, so a change to the library's wire format passes `make check`, and only the real adapter tests it. A security update deep in the adapter's lockfile names another package, which is why the whole folder waits.

The second says how the folder rule works. The `decide` job lists the pull request's changed files through the GitHub API with its own token, which is why the job has `pull-requests: read`. Any path under `adapters/claude-agent-acp/` makes the update wait, whatever its branch is called, and so does a list that can't be read in full or comes back empty. The exclude pattern and the adapter's Dependabot entry stay in the rewritten sentence above, and aren't repeated here. It also says that a new major path of a held-back Go module needs its own `HELD_BACK` entry and its own exclude pattern.

The section's sentence about `scripts/check-dependabot-policy.sh` gains that it also runs the `files` step against a stand-in `gh` and checks the `decide` job's permissions.

Under "Updates that wait for Cami", the list of held-back dependencies becomes five, and the adapter's folder joins it. A new paragraph lists the by-hand checks before Cami is asked. For any update in the adapter's folder, the agent reads the release notes, runs `make check` on the pull request's branch, runs `npm audit signatures` in `adapters/claude-agent-acp/`, checks the adapter's README again for the minimum Claude Code version, and runs the by-hand smoke test. For an update to the ACP library, it reads the release notes, runs `make check`, and runs the smoke test.

The header comment of `.github/dependabot.yml` already says the dependencies left out of the groups wait for Cami, which stays true. The workflow's header comment says that the dependencies named in `HELD_BACK` wait. It gains the updates that change a file in a folder named in `HELD_BACK_FOLDERS`, and that the `decide` job reads the changed files with its own read-only token.

## Test strategy

None of the test layers in `docs/testing.md` covers repository tooling, since they test Chorale itself. The cover here is the fixture check `scripts/check-dependabot-policy.sh`, which `make lint` runs, as in the change that introduced it.

- Holding back both dependencies, alone and in a group, holding back the adapter's folder, and waiting on an unread or short list are covered by the nine new must-wait cases. They are run against the current workflow first and seen to fail, each reporting `merge=true, want merge=false`. The check also fails because `HELD_BACK` doesn't name either dependency, because there is no `HELD_BACK_FOLDERS` naming the folder, because there is no `files` step, reported once with its mapping and order assertions skipped, and because the `decide` job has no `permissions` block. Changing the workflow makes them pass.
- The two new must-merge cases pass against the current workflow, since nothing there holds back a folder yet. That they can fail is shown on scratch copies of the workflow, described next.
- That the check fails if any part of the change is undone is shown on copies of the workflow in a scratch directory, never by editing the repo's file. Each must fail on what it undoes and nothing else, and the output goes in the commit that changes the workflow.

  The copies for the policy: one drops the adapter's name, and one drops the library's. One drops the folder from `HELD_BACK_FOLDERS`. One drops the folder comparison from the `run` block. One drops the trailing slash from the comparison, which must fail on the eighth case. One merges when the list is missing, instead of waiting, which must fail on the ninth, tenth and eleventh cases.

  The copies for the `files` step: one drops `--paginate`, which the stand-in `gh` refuses, so every must-merge case waits. One drops the count check, keeping the move of the list inside the `if` around the `gh` call, which must fail on the tenth and eleventh cases. One drops only the check that the list isn't empty, which must fail on the eleventh case. One drops each of its four mappings, one copy each. One moves the step after the policy. One drops `pull-requests: read` from the job's permissions.
- The exclude pattern and the documents have no automated check. The exclude pattern is read by Dependabot on GitHub, and its effect is checked after the merge, on the first update to the library that Dependabot opens. The documents are checked against the writing rules in `AGENTS.md`.

## Risks and trade-offs

Every update to either dependency, and every update that changes a file in the adapter's folder, now needs Cami's decision and a by-hand smoke test. The adapter released 0.114.0 on 2026-12-01 and moves fast, so this may come weekly. That is the cost Cami accepted in choosing the hold-back. The weekly schedule with its seven-day cooldown keeps it to at most one version update per dependency each week. Security updates ignore both, so the folder can bring more.

If `fetch-metadata` ever reports the adapter under a name other than its scoped npm name, the name rule would miss it, though the folder rule still holds any update that changes the adapter's files. The first adapter update after `add-session-service` adds its entry shows the reported name in the `decide` job's log line, and the changed files in the `files` step's log. Until then both are unconfirmed, and the lead checks them on the first adapter pull request.

The folder rule now depends on a call to the GitHub API. If the call fails, because of an outage, a rate limit or a missing permission, every Dependabot update waits until the job is re-run. That fails safe, and re-running the `decide` job clears it. That the call works with the job's token and `pull-requests: read` is confirmed only by the first live run, so the follow-up list checks it.

The policy reads the changed files when the `decide` job runs, on `opened`, `synchronize` and `reopened`. When Dependabot rebases or recreates a pull request, it pushes, which is a `synchronize`, so the job runs again on the new files. An approval and auto-merge already given stay in place after such a push, as they do now. But the `merge` job only runs when the policy says to merge, and if a later push adds a file in the adapter's folder, the new run sets `merge=false` and doesn't take back the earlier auto-merge. Dependabot doesn't move an update into another folder on a rebase, so this needs a pull request whose files change folder between pushes, which Dependabot doesn't make. The name rule has the same exposure now, and this change doesn't widen it.
