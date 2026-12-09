# Chorale: state

## Where things stand

Chorale is paused while Cami tries herdr in its place. Nothing on `main` is broken, and `make check` passes there.

Cami asked whether Chorale should be built on top of herdr instead of from scratch. Herdr is a free, Apache-licensed workspace for coding agents, with a native Mac app, a background service called `herdr-core`, and a phone app for iPhone, iPad and Android. It already covers most of Chorale's remaining milestones. It runs Claude Code, Codex and other agents side by side, and marks each one as working, blocked or done. It keeps sessions running when the window closes, joins several machines over ssh or Tailscale, and lets agents drive each other. Its phone app lists every agent, opens its terminal, takes typed or dictated prompts, and connects over ssh with no account. Cami has tried Claude Code's own interface inside it and is fine with it, noisy as it is, so Chorale's own session screen is no longer needed for her eyes.

What Chorale built still works. Milestone 0, the repository hardening, the prompt editor, the session service and the session screen are all on `main`, with their behaviour in `openspec/specs/` and `docs/behaviour/session-screen.md`.

## Next steps

1. Cami uses herdr for real work, with the Herdr Mac app and `herdr-core` on her M4 and on plex-server, and the phone app.
2. Decide what, if anything, of Chorale's own ideas to build on top of herdr. The candidates are in the open decisions below.
3. Once that is decided, either retire this repository or cut it down to what is kept. Until then, nothing new is built here.

## Open decisions

**What to build on top of herdr, if anything.** Herdr plugins are any program, declared in a `herdr-plugin.toml` manifest, which can run on startup, on events, as actions or as panes, and can call the whole `herdr` command line. Candidates from Chorale's plan:

- The liturgical colour of the day as a herdr theme override, set by a startup plugin.
- The choristers. Herdr can show images in panes, but whether a plugin can put one in the sidebar isn't checked.
- Dictation on the Mac with Chorale's custom vocabulary, such as "Chorale" rather than "corral". Cami uses Wispr Flow now, and herdr's phone app has its own dictation.
- Terminal handoff for commands an agent can't run, such as `sudo`. Herdr's panes and command line may already be enough.

**What happens to the paused work.** The local branch `build-session-screen`, in the worktree `/Volumes/Drive 2/Dev/chorale-team/screen-build`, holds one commit of unfinished mouse-wheel scrolling. It isn't pushed. The removal of the contrast theme, which Cami approved, was never started. Both only matter if the session screen is kept.

**The OpenSpec change `add-session-screen`.** It was never archived, because tasks 9.5 and 9.6, Cami's own checks, ended in this pause. It lives in the `chorale-team/screen` worktree. Archive it as it stands, or leave it unarchived if the repository is retired.

## Housekeeping waiting on Cami

1. Dependabot pull requests 14, 15 and 18 are open.
2. Many old worktrees under `/Volumes/Drive 2/Dev/chorale-team/` can go, once the paused work is decided. Agents can't delete, so the lead gives Cami the commands.

## How to verify

```
make check
openspec validate --strict --all
```

`make check` needs the network, because `make vulncheck` downloads the Go vulnerability database.

## Context to know

1. Cami's Ghostty config sets `minimum-contrast = 7`, so the terminal already enforces 7 to 1 contrast on whatever runs inside it.
2. Ghostty's bell makes no sound by default. `bell-features = system,attention,title` turns on the macOS alert sound. Herdr has its own sounds for an agent that finishes or needs input, under `[ui.sound]` in its config.
3. Herdr's phone app works with `herdr-core`, which comes with the Herdr Mac app. The older terminal-only herdr isn't supported by the phone app.
4. Both of Cami's Macs have 16 GB of memory: her M4 Mac mini and plex-server, the M1.
5. Cami often listens to documents through text-to-speech, so write in full sentences and short paragraphs.
