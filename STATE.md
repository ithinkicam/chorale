# Chorale: state

## Where things stand

Milestone 0 is built and archived, in pull request 2. That covers the Go project, test layers 1 to 4, the empty session list and the too-small screen, `scripts/check-scenarios`, `make check`, continuous integration on macOS and Linux, and the code style guide in `docs/style.md`. The behaviour it built is in `openspec/specs/app-shell/spec.md`.

The `harden-repository` change is merged, in pull request 4. It added CodeQL, `govulncheck` in `make check`, dependency review, OpenSSF Scorecard, Dependabot with auto-merge for patch and minor updates, the "Required checks" ruleset, and the community files. Every setting, and the reasons for it, is in `docs/repository.md`. CodeQL, Scorecard and `check` run on `main`, and Dependabot reads its configuration.

Milestone 1, one Claude session, comes in three changes. The first, `add-prompt-editor`, is built: the prompt box is a real editor, with typing, moving by character, word and row, keyboard selection shown in inverse video, deleting, undo and redo, soft wrapping, bracketed paste, copy and cut through OSC 52, and the real terminal cursor at the insertion point. The keys are listed in `docs/keys.md`. It is archived, and its behaviour is in `openspec/specs/prompt-editor/spec.md`. With no agent yet, Enter keeps the prompt and says that no agent is connected.

## Next steps

1. Cami types and edits a prompt in `cmux` at her usual font size and says whether it feels like a normal text box.
2. Propose the second change of milestone 1: the background service, `chorale serve`, and its connection to Claude Code.
3. Then the third change: the session screen, which joins the prompt box to the service, replaces the "no agent" message with a real send, and brings the high-contrast fixed-colour theme.

## Follow-ups from harden-repository

Remove each one from this list once it is done.

1. Dependabot's auto-merge hasn't worked yet: on pull requests 9 and 10 the token was refused when turning auto-merge on. The change `update-merge-and-dependency-rules`, now archived, holds the fix. The checks that follow it are in the "Workflow follow-up" section of its archived `tasks.md`: Cami checks the token's permissions, then the next Go or npm Dependabot pull request should merge on its own, and a `@dependabot recreate` should get a fresh approval.
2. Dependabot doesn't update indirect Go modules, and `govulncheck` reports only code Chorale calls. When Scorecard's Vulnerabilities check names an advisory in an indirect module, raise that module by hand.

## Open decisions

The open decisions are listed in `docs/plan.md`: whether the M4 sleeps, which terminal Cami uses, the speech engine, and where Inkling 2 Mini runs.

## How to verify

```
make check
openspec validate --strict --all
```

`make check` needs the network, because `make vulncheck` downloads the Go vulnerability database.

## Context to know

1. Both of Cami's Macs have 16 GB of memory: her M4 Mac mini and plex-server, the M1.
2. The choir theme is for characters and visuals only. Features use ordinary developer names.
3. Cami often listens to documents through text-to-speech, so write in full sentences and short paragraphs.
4. GitHub's `viewerCanMergeAsAdmin` field ignores ruleset bypasses, so it can't show whether Cami can merge. The merge menu on the desktop site can.
5. The auto-merge token never expires, by Cami's choice. If it is revoked, Dependabot's pull requests wait until a new one is stored.
