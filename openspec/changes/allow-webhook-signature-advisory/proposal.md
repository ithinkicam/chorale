## Why

The required `dependency-review` check fails pull request 19, which adds the Claude Code adapter. The adapter's lockfile brings in `@stablelib/ed25519` 1.0.3, which has a moderate advisory, GHSA-x3ff-w252-2g7j: an Ed25519 signature can be altered and still verify. Every version up to 2.0.2 is affected, and no patched version exists.

The package comes in through `@anthropic-ai/claude-agent-sdk`, then `@anthropic-ai/sdk`, then `standardwebhooks`. The SDK uses `standardwebhooks` only in its beta webhooks resource, to verify the signatures of webhooks it receives. Chorale and the adapter never receive webhooks, so the flaw can't be reached. Cami chose to allow this one advisory rather than wait for a patch.

## What Changes

1. `dependency-review.yml` allows GHSA-x3ff-w252-2g7j alone, through the action's `allow-ghsas` input, with the reason in a comment beside it.
2. `docs/repository.md` says the check allows that one advisory, and why.
3. `STATE.md` gains a follow-up: remove the exception once a patched version exists or the adapter no longer brings the package in.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. This changes a repository check, not Chorale's behaviour.

## Impact

The workflow file `.github/workflows/dependency-review.yml`, `docs/repository.md` and `STATE.md`. Every other advisory still fails the check, at any severity. The lead's token can't push a workflow file, so Cami pushes the commit that changes it.
