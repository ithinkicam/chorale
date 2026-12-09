# Chorale: state

## Where things stand

Milestone 0 is built and archived, in pull request 2. That covers the Go project, test layers 1 to 4, the empty session list and the too-small screen, `scripts/check-scenarios`, `make check`, continuous integration on macOS and Linux, and the code style guide in `docs/style.md`. The behaviour it built is in `openspec/specs/app-shell/spec.md`.

The `harden-repository` change is merged, in pull request 4. It added CodeQL, `govulncheck` in `make check`, dependency review, OpenSSF Scorecard, Dependabot with auto-merge for patch and minor updates, the "Required checks" ruleset, and the community files. Every setting, and the reasons for it, is in `docs/repository.md`. CodeQL, Scorecard and `check` run on `main`, and Dependabot reads its configuration.

Milestone 1, one Claude session, comes in three changes. The first, `add-prompt-editor`, is built: the prompt box is a real editor, with typing, moving by character, word and row, keyboard selection shown in inverse video, deleting, undo and redo, soft wrapping, bracketed paste, copy and cut through OSC 52, and the real terminal cursor at the insertion point. The keys are listed in `docs/keys.md`. It is archived, and its behaviour is in `openspec/specs/prompt-editor/spec.md`. With no agent yet, Enter keeps the prompt and says that no agent is connected.

The second change, `add-session-service`, is built and archived. `chorale serve` is a background service that runs one Claude Code session at a time through the `claude-agent-acp` adapter, on Cami's claude.ai subscription and only in a folder she has trusted. Clients reach it with JSON-RPC over a WebSocket on a Unix socket at `~/Library/Application Support/Chorale/serve.sock`. `chorale service install` makes it a launch agent that runs from its own copies, so the repo's drive needn't be mounted. Its behaviour is in `openspec/specs/session-service/spec.md`, and the README gives the commands to run it by hand or install it. The third change, `add-session-screen`, is built: the session screen joins the prompt box to the service. Run `chorale` in a project folder Claude Code has trusted, and the screen shows that folder's session, with the transcript, a permission box when the agent asks, queued prompts, cancel and stop, a bell for a permission request or a finished turn, and reconnecting when the service restarts. `--theme contrast` paints every cell black with fixed 24-bit colours, and `NO_COLOR` turns colour off even then. The keys are in the session screen's section of `docs/keys.md`, and the README's "Using Chorale" gives the commands. Until Cami's own checks and her first real task in it are recorded in the pull request, and the change is archived, it is not done.

## Next steps

1. Cami checks the session screen in her own terminal at her usual font size, as tasks 9.5 and 9.6 of `add-session-screen` describe, and does a real small task in it.
2. Propose the next change of milestone 1: the chorister sprite.

## Follow-ups from harden-repository

Remove each one from this list once it is done.

1. Dependabot's auto-merge hasn't worked yet: on pull requests 9 and 10 the token was refused when turning auto-merge on. The change `update-merge-and-dependency-rules`, now archived, holds the fix. The checks that follow it are in the "Workflow follow-up" section of its archived `tasks.md`: Cami checks the token's permissions, then the next Go or npm Dependabot pull request should merge on its own, and a `@dependabot recreate` should get a fresh approval.
2. The hold-back has three checks to make on live runs, listed at the end of its archived `tasks.md`, in `openspec/changes/archive/2026-12-03-hold-back-acp-dependencies/`. On the first Dependabot pull request of any kind, the `files` step's log lists its changed files. On the first update to `github.com/coder/acp-go-sdk`, it comes alone and the `decide` job's log shows `merge=false`. On the first update in the adapter's folder, the `files` step lists paths under `adapters/claude-agent-acp/` and the `decide` job shows `merge=false`.
3. `dependency-review.yml` allows GHSA-x3ff-w252-2g7j in `@stablelib/ed25519` 1.x, which `standardwebhooks` requires. Remove the exception once no version up to 2.0.2 of `@stablelib/ed25519` is left in the adapter's lockfile, which happens when `standardwebhooks` or the Anthropic SDK accepts a fixed version or the adapter stops bringing it in.
4. Dependabot doesn't update indirect Go modules, and `govulncheck` reports only code Chorale calls. When Scorecard's Vulnerabilities check names an advisory in an indirect module, raise that module by hand.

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
