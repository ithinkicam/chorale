# Proposal: update the merge and dependency rules

## Why

Four things in the repository setup no longer match how Chorale is built. Cami now acts as product owner, and an agent lead merges our own pull requests on two agreeing agent reviews, but `AGENTS.md` still says Cami merges them. Dependabot's auto-merge has never merged anything, because its token is refused when it turns on auto-merge. Updates to GitHub Actions change workflow files, which would need the token to hold the Workflows permission, and Cami chose to hold those updates back instead. And a critical security alert on `cross-spawn` can't close on its own, because the OpenSpec tool pins the vulnerable version.

## What Changes

- `AGENTS.md` describes the team: Cami as product owner, an agent lead, builders and reviewers. For our own pull requests, two agent reviews are posted as comments, at least one from another vendor. When both agree the pull request is ready and neither asks for changes, and every required check passes, the lead merges it with Cami's admin bypass. Cami still approves contributors' pull requests, major updates and updates to held-back dependencies.
- The `decide` job in `.github/workflows/dependabot-auto-merge.yml` holds back every GitHub Actions update, so the auto-merge token never needs the Workflows permission. The lead merges an Actions patch or minor update by hand once its checks pass, and brings Cami a summary for a major one.
- `docs/repository.md` says that GitHub Actions updates are held back and why, that the token deliberately lacks the Workflows permission, and what the token's refusal looks like in the `merge` job's log. `.github/dependabot.yml`'s header comment says the same in one line.
- `package.json` gains an npm `overrides` entry that raises `cross-spawn` to 7.1.0, the fixed version, and `package-lock.json` is regenerated to match. This clears Dependabot alert 1. The flaw is a command injection on Windows only, reached only through the OpenSpec dev tool, so the practical risk was low, but an open critical alert hides the next real one.

Outside the repo, Cami checks the auto-merge token's permissions on GitHub. Its documented permissions already include Contents, read and write, which turning on auto-merge needs, so the stored token most likely differs from the documented one.

## Capabilities

### New Capabilities

None. This is a tooling and process change, so `.openspec.yaml` sets `skip_specs: true`. Nothing about how Chorale behaves for its user changes.

### Modified Capabilities

None.

## Impact

- `AGENTS.md`, the "Pull requests" section, and `docs/repository.md`, the sections "Merging", "Auto-merge for Dependabot", "The auto-merge token" and "Updates that wait for Cami".
- `.github/workflows/dependabot-auto-merge.yml` and the comment in `.github/dependabot.yml`.
- `package.json` and `package-lock.json`.
- No Go code, specs or tests of Chorale change.
