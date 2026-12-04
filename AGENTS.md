# Chorale: working rules for agents

Read this before doing any work in this repo. It applies to every agent: Claude Code, Codex and Antigravity CLI.

## What Chorale is

Chorale is a voice-first terminal workbench on macOS for running coding agents side by side, built for low vision. The roadmap is `docs/plan.md`. The test standard is `docs/testing.md`. The interface sketches are linked from the plan.

## All work goes through OpenSpec

Chorale uses OpenSpec for spec-driven development. Behaviour is defined in specs before it is built, and no code is written without an OpenSpec change behind it.

1. **Propose.** Every piece of work, apart from a change to the descriptive documents named below alone, starts as a change in `openspec/changes/<change-name>/`, with a proposal, delta specs, a design where needed, and tasks. Use the `openspec-propose` skill.
2. **Review.** Before Cami reviews, two other reviews run. An outside agent from a different vendor reviews the change, for example `agy --mode plan --effort xhigh -p "<prompt>"` or `codex exec`. With `agy`, `-p` must come last, because it takes the next word as its prompt. Ask the reviewer to mark anything it couldn't verify as unconfirmed, and check its claims before passing them on. Headless `agy` can't ask for permission to read files, so put the change's files into the prompt. An adversarial reviewer from the same session reviews it too. Their findings go to Cami together, each with the proposing agent's view. Nothing a reviewer suggests goes into the change without her decision. Cami then reviews the proposal and specs, and no code is written before she approves them.
3. **Apply.** Work on a branch named after the change, and work through `tasks.md` in order with the `openspec-apply-change` skill, ticking each task as it is done. The work reaches `main` through a pull request.
4. **Archive.** When every task is done and `make check` passes, archive the change with the `openspec-archive-change` skill. This merges its specs into `openspec/specs/`, which describe how Chorale behaves now.

A change that alters no behaviour, such as tooling or a refactor, sets `skip_specs: true` in its `.openspec.yaml`. It still needs a proposal and tasks.

A change to the descriptive documents alone needs no OpenSpec change. Those are `README.md`, `docs/getting-started.md` and the files under `docs/research/`. They describe Chorale and hold no rules; where one needs a rule, it points to this file.

Check the state of things with these commands:

```
openspec list
openspec list --specs
openspec validate --strict --all
```

## Every check is seen to fail

Every new or changed test or check is shown failing for the reason you expect, before it is committed, and the failing output goes in the commit message. The failure must be an assertion or the check's own failure message, never a build or compile error. When a test comes before its code, add the smallest stub that compiles, and show the assertion failing. Where the code already exists, show it failing against a broken copy instead: through `go test -overlay`, or `GOFLAGS=-overlay=...` for the end-to-end tests, or, for a check that isn't Go, against a scratch copy. Keep the changed files outside the repo.

A test named after a spec scenario is test first: write it, run it, and watch it fail before writing the code that makes it pass. These are the tests `scripts/check-scenarios` matches to scenarios, including the end-to-end and interface tests that carry them. Any other test may be written in the same step as its code. The test layers, golden files and the scenario check are described in `docs/testing.md`.

Never skip, disable or loosen a test to get work through. Never regenerate a golden file just to make a test pass. When a golden file changes on purpose, say in the commit what changed on screen and why.

## Code style

Follow `docs/style.md`. Code explains itself, and the reasons live in the specs, the designs and commit messages, not in comments. Doc comments are short, because they become published documentation.

## Accessibility rules

These come from `docs/plan.md` and apply to every screen:

1. Works at 60 columns by 20 rows. Text wraps to the real window width.
2. Nothing is shown by colour alone. Every state has a word or a symbol.
3. Nothing animates. No spinners, shimmer or flicker.
4. The focused item has a marker and the real terminal cursor, so macOS Zoom can follow it.
5. Fixed-colour themes reach a contrast ratio of 7 to 1 for body text.

## Plain names

The choir theme is for characters and visuals only. Keys, menus, status lines, docs and code use ordinary developer terms such as session, terminal, permission and settings. Never rename a standard thing to fit the theme.

## Pull requests

`main` is protected. Every change reaches it through a pull request with passing checks. The settings and the reasons for them are in `docs/repository.md`.

The team has four roles. Cami is the product owner. An agent lead writes briefs, settles engineering questions and merges. Builders do the work, and reviewers review it. Agents push as Cami's GitHub account, and GitHub doesn't let a pull request's author approve it, so our own pull requests are merged with Cami's admin bypass.

The lead merges one of our own pull requests only when all of these hold:

1. The reviews its tier needs are posted on the pull request as comments. Each comment holds the review's findings in full, and names its reviewer, its model and the commit it reviewed.
   - A pull request that changes only the descriptive documents, `README.md`, `docs/getting-started.md` and files under `docs/research/`, needs one review, by an agent from a vendor other than the author's. The review says outright that the change adds no rule. If it does add one, the pull request goes through the full process, with the rule moved to a rule document.
   - Every other pull request needs two reviews: one by Claude, and one by an agent from another vendor, such as agy or Codex. Two reviews by the same vendor count as one.
2. The reviews are of the pull request's current head commit. Each says it is ready, and none asks for changes. A commit added after the reviews whose diff only ticks task boxes, from `- [ ]` to `- [x]`, needs one review of the new head, by either reviewer. Any other commit after the reviews, including one that archives a change, needs the tier's reviews of the new head.
3. No review thread on the pull request is unresolved.
4. Every required check passes on the pull request, and the latest `check` run on `main`'s current head commit passed. While `main` is red, the lead merges only a pull request that fixes it, under the same reviews, whose branch already contains `main`'s red commit and whose checks passed on that branch. If `main` is red only because of an outage, a re-run that passes clears it.

The lead merges with `gh pr merge <number> --admin --merge --match-head-commit <reviewed commit>`, so a push after the reviews can't slip in. This rule covers pull requests that change the checks themselves. Every review brief asks whether any check or test is weakened, and names every file the pull request touches, apart from Chorale's own non-test Go code. The brief always names test files, `testdata/`, and any package whose purpose is testing, such as `internal/termtest/`. When the reviewers disagree on something that matters, the lead brings it to Cami.

The admin bypass skips the whole "Protect main" pull request rule. That is the approval, the rule that every review thread is resolved, and the rules on stale approvals. It doesn't skip the "Required checks" ruleset, which nobody can bypass, and it doesn't allow a force-push or deleting `main`. Agents never change a ruleset or a repository setting, so only Cami can turn the required checks off.

Cami still approves a contributor's pull request, a major dependency update, any update to the five held-back dependencies, and every update that changes a file in the adapter's folder, `adapters/claude-agent-acp/`. The held-back dependencies are `github.com/charmbracelet/x/exp/teatest/v2`, `github.com/charmbracelet/x/exp/golden`, `dependabot/fetch-metadata`, `@agentclientprotocol/claude-agent-acp` and `github.com/coder/acp-go-sdk`. The two ACP dependencies are both below version 1, so their minor updates can break, and only the real adapter tests a change to either of them. Agents never merge one of these on their own, and bring Cami a summary instead.

Dependabot's patch and minor updates for Go modules and npm, apart from the held-back ones above, merge on their own once the checks pass. Updates to GitHub Actions are held back from auto-merge. The lead merges an Actions patch or minor update by hand, under the same rule as our own pull requests, with the reviewers reading its release notes. A major Actions update waits for Cami.

Never force-push, and never push to `main` directly.

## Gates

A task is done only when these pass:

```
make check
```

`make check` needs the network, because `make vulncheck` downloads the Go vulnerability database.

For spec work on its own, `openspec validate --strict --all` is quicker. Always pass `--all` or an item name: without one, OpenSpec exits with an error when there is no terminal, and asks a question when there is one.

## Writing

Cami often listens to documents through text-to-speech. Write full sentences in short paragraphs. Put code, paths and commands in backticks. Avoid tables, arrows and symbol chains in prose. Never stamp a document with a date, such as "As of" lines or when something was decided. Git history holds that. When a fact about the outside world needs a date, such as a release date, write it as an absolute date, never "today" or "recently".

## Things never to do

1. Write code without an OpenSpec change behind it.
2. Commit a new or changed test or check without showing it fail on an assertion, or write the code for a spec scenario before its failing test.
3. Skip, disable or weaken a test.
4. Put API keys, tokens or passwords in the repo, a spec or a test fixture.
5. Commit Cami's voice recordings or transcripts.
