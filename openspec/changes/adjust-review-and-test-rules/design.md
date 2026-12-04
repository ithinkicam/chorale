## Context

The rules this change edits are in three places. `AGENTS.md` holds "Test first, always", the merge rule under "Pull requests", and "Things never to do". `docs/testing.md` holds "The rule". `openspec/config.yaml` holds the project context, which says development is test first without exception, and the tasks rule that orders each failing-test task before its implementation.

## Goals / Non-Goals

**Goals:**

1. Keep every review and every step that caught a real problem in the audit.
2. Drop the review and the ordering that cost time without catching anything.
3. Make each tier's boundary something the lead can apply from a pull request's list of changed files, without judgement.

**Non-Goals:**

1. Changing what a review checks, or how findings reach Cami.
2. Changing the gates. `make check` still passes before every merge.

## Decisions

### The light tier is narrow

One review is enough only for a pull request whose changed files are all documentation that sets no rule. That is every Markdown file outside `openspec/`, except `AGENTS.md`, `docs/testing.md`, `docs/style.md` and `docs/repository.md`, which set the rules agents work by. So `README.md`, `STATE.md`, `docs/plan.md` and `docs/keys.md` qualify, and a change to a rule document doesn't.

Anything else takes two reviews: Go code, tests, `testdata/`, specs, OpenSpec changes, workflows, scripts, the `Makefile`, `package.json` and lockfiles, and the adapter's folder. A dependency change, such as an override, takes two, because it changes what runs.

The audit suggested one review for small tooling too. That is left out, because "small" needs judgement, and the hold-back change, a small tooling change, is where each vendor caught a hole the other missed.

### Follow-up commits

After a pull request's reviews, the lead sometimes adds a commit that only ticks tasks or archives a change, because a task's check can only pass on the pull request itself. Such a commit needs one review of the new head, by either reviewer. Any other change after the reviews sends the pull request back to its tier's full reviews of the new head.

### Same vendor counts once

Two reviews by the same vendor, such as two Claude sessions or two agy sessions, count as one review. The two-review tier needs one Claude review and one from another vendor, such as agy or Codex.

### Seen to fail, not written first

The rule becomes: every new or changed test or check is seen to fail, for the reason expected, before it is committed, with the failing output in the commit message. A test that fails because its code doesn't exist yet meets the rule. So does a test shown failing against a broken copy through `go test -overlay`, or `GOFLAGS=-overlay=...` for the end-to-end tests. A test may be written in the same step as its code.

End-to-end scenario tests keep the old order: written, run and seen to fail before the code. In the audit, that order caught a design error that building from the design alone would have shipped.

The tasks rule in `openspec/config.yaml` changes to match. A task that writes an end-to-end scenario test still comes before the task that builds it, and says the test must be seen to fail. Other test tasks may share a task with their code, and the task says each check must be seen to fail.

## Risks / Trade-offs

1. **A weak test written alongside its code.** The overlay proof still catches it, because a test that passes against a broken copy can't be shown to fail. The audit found weak tests were caught by the proof and by reviewers, not by the order.
2. **A documentation change that hides a rule.** A rule written into `README.md` would get one review. The lead checks that a light-tier pull request changes no rule, and a reviewer of a light-tier pull request says so if it does.

## Test strategy

This change has no specs and no code. Its checks are the writing check on the changed Markdown, `openspec validate --strict --all`, and `make check`.
