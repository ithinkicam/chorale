## Why

The lead audited the reviews and the test-first rule across three pieces of work: the hold-back change, the test-check hardening, and the session service. It asked one question of each rule: did a second review, or writing a test first, catch a real bug or gap that would otherwise have shipped?

A second review earns its keep when it comes from another vendor. On the service's second round, Claude approved and agy found three real bugs: a freeze when a transcript write failed with requests waiting, permission requests left listed on a failed session, and a lost connection that left a dead session showing "ready". On the hold-back proposal, each vendor in turn caught a hole the other approved. Two reviews from the same model added little. Two agy reviews of the test-check hardening found the same three points, and on pull request 17 agy found nothing Claude hadn't. For a change that only edits documentation, a second review has caught nothing.

The test-first rule earned its keep through its proof, not its ordering. The useful part was seeing each check fail. An end-to-end test written first showed that the design had cancelling's steps in the wrong order, and a test written after its code was exposed as useless only when it passed against two broken copies. But reviewers found about eight weak tests that had all been written first, and seventeen tests passed before their code existed, because earlier work had built the behaviour. Each of those needed an overlay proof, and none found a bug.

Cami asked for the rules to be loosened where they cost more than they catch, and kept where they catch real problems.

## What Changes

1. **Reviews come in two tiers.** Most pull requests still need two reviews of the head commit, one by Claude and one by an agent from another vendor. A pull request that changes only documentation that sets no rule needs one review, by an agent other than its author. So does a commit added after a pull request's reviews that only ticks tasks or archives a change.
2. **Two reviews from the same vendor count as one.** A second Claude review never stands in for the outside vendor.
3. **Every check must be seen to fail, and the order is looser.** Every new or changed test or check must be seen to fail for the reason expected, before its change is committed. It may fail because the code it tests doesn't exist yet, or against a broken copy through `go test -overlay`. The failing output goes in the commit message. A unit test may be written alongside its code rather than strictly before it. End-to-end scenario tests are still written and seen to fail before the code they test.
4. `AGENTS.md`, `docs/testing.md` and `openspec/config.yaml` are changed to say so.

Spec reviews of a proposal are unchanged. They still take an outside-vendor review and an adversarial review before Cami reviews.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. This changes how the team works, not Chorale's behaviour.

## Impact

`AGENTS.md`, `docs/testing.md` and `openspec/config.yaml`. The team's own `TEAM.md`, outside the repo, and the lead's memory are brought into line after the merge.

This change isn't tied to a milestone in `docs/plan.md`. It applies to the work of every milestone.

## Out of scope

1. Any repository setting or ruleset. The required checks and the "Protect main" rule stay as they are.
2. The rule never to skip, disable or loosen a test, which stays as it is.
3. What counts as a weak test. Reviewers keep judging that, and the overlay proof keeps showing it.
