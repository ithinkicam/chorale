## Context

The rules this change edits are stated in several places. `AGENTS.md` holds "Test first, always", the merge rule under "Pull requests", and "Things never to do". `docs/testing.md` holds "The rule". `openspec/config.yaml` holds the project context, the tasks rule that orders each failing-test task before its implementation, and the apply guidance, "Work red, green, refactor". `docs/repository.md`, `CONTRIBUTING.md`, `README.md`, `docs/getting-started.md` and `docs/plan.md` repeat them. The team's `TEAM.md`, outside the repo, repeats them in its rules 2, 4 and 5 and in "When work is done".

## Goals / Non-Goals

**Goals:**

1. Keep every review and every step that caught a real problem in the audit.
2. Loosen the review count and the test order only where a hard boundary holds.
3. Make each boundary something the lead can apply from a pull request's list of changed files, or from a test's name, without judgement.

**Non-Goals:**

1. Changing what a review checks, or how findings reach Cami.
2. Changing the gates. `make check` still passes before every merge.

## Decisions

### The light tier is an allow-list

One review is enough only for a pull request whose changed files are all on this list: `README.md`, `docs/getting-started.md`, and files under `docs/research/`. These describe Chorale to a reader and set no rule an agent acts on. Every other file takes two reviews, whatever its type. That includes Markdown that agents read as instructions or tests read as input: `AGENTS.md`, `CLAUDE.md`, `STATE.md`, `CONTRIBUTING.md`, `SECURITY.md`, every rule document under `docs/`, `docs/plan.md`, `docs/keys.md`, the skills under `.claude/` and `.agents/`, and anything under `testdata/` or `openspec/`.

The list is turned this way round, rather than excluding a few rule documents, because the spec reviews found many Markdown files outside those few that steer agents or feed tests. A file under `docs/research/` is on the list wherever it sits in that folder. Any other new file is off the list until a change adds it.

A pull request that changes only allow-listed files needs no OpenSpec change, so that it doesn't carry a change folder that would put it in the two-review tier. The allow-listed files hold no rules. Where `README.md` and `docs/getting-started.md` restate a rule now, this change replaces the sentence with a pointer to `AGENTS.md`. The one reviewer says outright, in its review, that the change adds no rule. If it does, the change goes back to the full process, with the rule moved to a rule document. That check is a judgement, but a named one, and it is the only judgement left in the tier.

The one review comes from a vendor other than the author's, since the audit found that a reviewer from the author's own vendor adds least.

### Follow-up commits

After a pull request's reviews, the lead sometimes adds a commit, because a task's check can only pass on the pull request itself. A commit whose diff only turns task boxes from `- [ ]` to `- [x]` needs one review of the new head, by either reviewer. Any other commit after the reviews, including one that archives a change, needs the tier's full reviews of the new head, though they may be short reviews of the new diff. Archiving merges delta specs into `openspec/specs/` by an agent's edit, and a dropped scenario there would no longer be checked, so it isn't bookkeeping.

### Same vendor counts once

Two reviews by the same vendor count as one. The two-review tier needs one Claude review and one from another vendor, such as agy or Codex. A pull request reviewed by agy and Codex alone doesn't meet it.

### Failing on an assertion

Every new or changed test or check is shown failing for the reason expected, and the failure must be an assertion or a check's own failure message, never a build or compile error. A test that fails with `undefined: Foo` proves nothing about its assertions. When a test is written before its code, the builder adds the smallest stub that compiles and shows the assertion failing. Otherwise the builder shows it failing against a broken copy through `go test -overlay`, or `GOFLAGS=-overlay=...` for the end-to-end tests. The failing output goes in the commit message.

### The order follows scenario names

A test named after a spec scenario, as `scripts/check-scenarios` matches names, is still written and seen to fail before the code it tests. That covers the end-to-end and interface tests that carry the scenarios, and it keeps the place where the audit found the order's value: tests drawn from the spec, before the code can shape them. Any other test may be written in the same step as its code, as long as it meets "Failing on an assertion".

The tasks rule in `openspec/config.yaml` changes to match. A task that writes a scenario test comes before the task that builds the behaviour, and says the test must be seen to fail. Other test tasks may share a task with their code, and the task says each check must be shown failing on an assertion. The apply guidance changes the same way.

## Risks / Trade-offs

1. **A unit test shaped by its code.** Written alongside, a test can assert what the code prints, bug included, and an overlay can't expose a case the code never handles. The scenario tests still come first from the spec, and reviewers still judge unit tests, so a missing case should surface there. The audit found weak tests were caught by reviewers rather than by either rule.
2. **An allow-listed document that starts stating rules.** The lead and the reviewer send such a change back to the full process.
3. **The gap at merge.** `TEAM.md` is outside the repo, so it can't change in the same pull request. The lead updates it as soon as the pull request merges, before briefing any agent.

## Test strategy

This change has no specs and no code. Its checks are reading each changed document back against the writing rules in `AGENTS.md`, `openspec validate --strict --all`, and `make check`.
