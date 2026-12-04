## Why

Main has 17 open Dependabot alerts, 16 of them high, all in `tar` 7.5.23. OpenSpec 2.1.1 pins `skills` at exactly 1.8.1, which needs `tar` 7.x, so Dependabot can't move it. OpenSpec 2.2.0, in Dependabot's pull request 14, still pins `skills` 1.8.1. Every advisory but one is fixed only in `tar` 8.0.0 or later.

The `update-merge-and-dependency-rules` change left these advisories open on purpose, because clearing them needs a major `tar` upgrade underneath OpenSpec. Cami chose to clear them with an override instead, now that the list has grown to 17 alerts.

`skills` calls `tar` in one place, `tar.x`, to unpack a skill it downloads as an archive. OpenSpec installs its own skills from a folder it writes locally, so that call doesn't run in this repo. With `tar` 8.1.2, `tar.x` still exists, and `make specs`, `openspec list` and `openspec validate --strict --all` work as before.

## What Changes

1. `package.json` gains an override that raises `tar` to `^8.1.2`, beside the `cross-spawn` one, and `package-lock.json` is regenerated.
2. `docs/repository.md` describes the override, and when to remove it, in place of the paragraph that kept the advisories.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. This changes a development tool's dependencies, not Chorale's behaviour.

## Impact

`package.json`, `package-lock.json` and `docs/repository.md`. Nothing Chorale builds or runs uses `tar`. If a later OpenSpec release breaks with `tar` 8, the override comes out and the question goes back to Cami.
