## 1. The exception

- [x] 1.1 In `.github/workflows/dependency-review.yml`, give the `dependency-review-action` step `allow-ghsas: GHSA-x3ff-w252-2g7j`, with a comment naming the package, the path it comes in by, and why it can't be reached. Verify on pull request 19: the check failed on that advisory before the change, and passes after it
- [x] 1.2 In `docs/repository.md`, say under the security workflows that `dependency-review` allows that one advisory, and why. Verify the writing check is clean
- [x] 1.3 Add a follow-up to `STATE.md`: remove the exception once no version up to 2.0.2 of `@stablelib/ed25519` is left in the adapter's lockfile, which happens when `standardwebhooks` or the Anthropic SDK accepts a fixed version or the adapter stops bringing it in. Verify `make check` and `openspec validate --strict --all` pass
