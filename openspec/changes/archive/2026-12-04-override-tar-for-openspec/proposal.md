## Why

Main has 17 open Dependabot alerts, 16 of them high, all in `tar` 7.5.23. OpenSpec 2.1.1 pins `skills` at exactly 1.8.1, which needs `tar` 7.x, so Dependabot can't move it. OpenSpec 2.2.0, in Dependabot's pull request 14, still pins `skills` 1.8.1. Every advisory but one is fixed only in `tar` 8.0.0 or later.

The `update-merge-and-dependency-rules` change left these advisories open on purpose, because clearing them needs a major `tar` upgrade underneath OpenSpec. Cami chose to clear them with an override instead, now that the list has grown to 17 alerts.

`skills` uses `tar` in one place, through `tar.x` and `tar.ReadEntry`, to unpack a skill it downloads as an archive. OpenSpec installs its own skills from a folder it writes locally, so that code doesn't run in this repo, though `tar` is loaded with `skills` on every OpenSpec command. With `skills`' exact options, `tar` 8.0.2 unpacked a test archive and refused an entry that tried to leave its folder, and `make specs`, `openspec list` and `openspec validate --strict --all` work as before.

The override pins `tar` at exactly 8.0.2, the first release that fixes every advisory, rather than the newest. 8.1.2 was less than a day old, inside the repo's seven-day cooldown. 8.0.2 was published on 2026-11-28, so the pull request merges no earlier than 06:01 UTC on 2026-12-05, when it is seven days old.

## What Changes

1. `package.json` gains an override that pins `tar` at exactly 8.0.2, beside the `cross-spawn` one, and `package-lock.json` is regenerated.
2. `docs/repository.md` describes the override, when to check it again, and when to remove it, in place of the paragraph that kept the advisories.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. This changes a development tool's dependencies, not Chorale's behaviour.

## Impact

`package.json`, `package-lock.json` and `docs/repository.md`. Nothing Chorale builds or runs uses `tar`. If a later OpenSpec release breaks with `tar` 8, the override comes out and the question goes back to Cami.
