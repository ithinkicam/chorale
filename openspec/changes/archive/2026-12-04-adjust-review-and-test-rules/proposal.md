## Why

The lead audited the reviews and the test-first rule across three pieces of work: the hold-back change, the test-check hardening, and the session service. It asked one question of each rule: did a second review, or writing a test first, catch a real bug or gap that would otherwise have shipped?

A second review earns its keep when it comes from another vendor. On the service's second round, Claude approved and agy found three medium bugs: a freeze when a transcript write failed with requests waiting, a permission request left listed on a failed session, and a broken pipe misread so that a dead session showed "ready". On the hold-back proposal, each vendor in turn approved a round in which the other found a hole. Two agy reviews of the test-check hardening found the same three low points. In the service's third round, Claude and agy found the same two points, and on pull request 17 agy added only wording points to Claude's review. No pull request that changed only documentation has had two reviews, so there is no evidence either way about what a second review adds there.

The test-first rule earned its keep mostly through its proof, the step that shows each check failing. A test written after its code was exposed as useless only when it passed against two broken copies. An end-to-end test showed that cancelling's steps were in the wrong order. That test was written after the cancel code but from the spec, and it caught what the unit tests, written first from the design, had missed. Reviewers found about eight weak tests after each had passed its failing proof, so neither the order nor the proof caught those. Seventeen tests passed before their code existed, because earlier work had built the behaviour, and each needed an overlay proof. All seventeen were end-to-end tests.

The spec reviews of this proposal argued that the evidence for loosening is thin, and that each loosening needs a hard boundary. Cami chose to keep both loosenings, with the safeguards below.

## What Changes

1. **Reviews come in two tiers.** A pull request needs two reviews of its head commit, one by Claude and one by an agent from another vendor. The exception is a pull request that changes only files on a short allow-list of documents: `README.md`, `docs/getting-started.md`, and files under `docs/research/`. That needs one review, by an agent from a vendor other than the author's, which says outright that the change states no rule. A change to those files alone needs no OpenSpec change, so it reaches `main` without coming to Cami. The three documents hold no rules themselves: where they restate one now, the sentence becomes a pointer to `AGENTS.md`.
2. **Two reviews from the same vendor count as one.** A second Claude review never stands in for the other vendor, and a second outside review never stands in for Claude.
3. **A commit after the reviews that only ticks task boxes needs one short review.** Any other commit after the reviews, including one that archives a change, needs the tier's reviews of the new head.
4. **Every check is seen to fail on an assertion.** Every new or changed test or check is shown failing on an assertion, never on a build or compile error, with the output in the commit message. It may fail because the behaviour isn't built yet, or against a broken copy through `go test -overlay`.
5. **The order is kept for scenario tests and loosened for the rest.** A test named after a spec scenario is still written and seen to fail before the code it tests. Any other test may be written alongside its code.
6. Every place in the repo that states these rules is updated to match, including the sentences that say all work starts as an OpenSpec change.

Spec reviews of a proposal are unchanged. They still take an outside-vendor review and an adversarial review before Cami reviews.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. This changes how the team works, not Chorale's behaviour.

## Impact

`AGENTS.md`, `docs/testing.md`, `openspec/config.yaml`, `docs/repository.md`, `CONTRIBUTING.md`, `README.md`, `docs/getting-started.md` and `docs/plan.md`. The team's own `TEAM.md`, outside the repo, and the lead's memory are brought into line when the pull request merges.

This change isn't tied to a milestone in `docs/plan.md`. It applies to the work of every milestone.

## Out of scope

1. Any repository setting or ruleset. The required checks and the "Protect main" rule stay as they are.
2. The rule never to skip, disable or loosen a test, which stays as it is.
3. How reviewers judge a weak test. They keep doing that, and the overlay proof keeps showing it.
