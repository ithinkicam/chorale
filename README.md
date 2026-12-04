# Chorale

A voice-first terminal workbench for coding agents, built for low vision. Chorale runs Claude Code, Codex and Antigravity CLI sessions side by side on a Mac. You dictate prompts with local transcription. An iOS companion is planned.

Milestone 0, the project skeleton, is built: the test harness, `make check`, continuous integration and the first screen. So is the first part of milestone 1, the prompt editor: the prompt box works like a normal text box from the keyboard, with selection, undo, soft wrapping, paste and copy. The terminal app can't connect to an agent yet, but the background service can run Claude Code sessions, as "Running the service" describes. To set up a clone on your Mac, follow `docs/getting-started.md`. Then start here:

- `STATE.md` says where things stand and what's next.
- `docs/plan.md` is the roadmap.
- `docs/keys.md` lists every key the prompt box understands, and which keys depend on your terminal.
- `docs/testing.md` is the test standard. All development is test first, including the interface.
- `AGENTS.md` holds the working rules for every agent.
- `docs/repository.md` describes how the repo is set up on GitHub: the required checks, security scanning and Dependabot.
- `openspec/` holds the specs and changes. Chorale is built with OpenSpec, and the first change, now archived, is in `openspec/changes/archive/2026-11-22-add-project-skeleton/`.

## Running the service

`chorale serve` is Chorale's background service. It runs Claude Code sessions through the `claude-agent-acp` adapter and Claude Code's own `claude` command, and clients reach it on a socket at `~/Library/Application Support/Chorale/serve.sock`. The terminal app doesn't use it yet.

### Trust the project folder first

The service starts a session only in a folder Claude Code already trusts. Open Claude Code in the project folder once, with `claude`, and accept its question about trusting the folder. Then quit Claude Code.

### Run it by hand

From the repo, build `chorale` and install the pinned adapter:

```
make build
make adapters
```

Then start the service in a terminal tab:

```
./bin/chorale serve --adapter "$PWD/adapters/claude-agent-acp/node_modules/.bin/claude-agent-acp" --claude ~/.local/bin/claude
```

Both flags must be absolute paths. `--claude` names `~/.local/bin/claude`, the link Claude Code's installer keeps pointing at the current version, rather than whatever `claude` is on your `PATH`, which in `cmux` is a wrapper script. The service writes its log to `~/Library/Logs/Chorale/serve.log` and its transcripts under `~/Library/Application Support/Chorale/sessions/`. Press Control-C to stop it, which stops every running session first.

### Start it at login

`chorale service install` installs the service as a launch agent, so it starts when you log in. It copies `chorale` and the adapter into `~/Library/Application Support/Chorale/`, and the launch agent runs those copies, so the repo's drive doesn't need to be mounted. To see the launch agent it would write, without writing, copying or loading anything, add `--print`:

```
./bin/chorale service install --print --adapter "$PWD/adapters/claude-agent-acp/node_modules/.bin/claude-agent-acp" --claude ~/.local/bin/claude
```

To install it, run the same command without `--print`. Run it again after updating Chorale or the adapter, to refresh the copies:

```
./bin/chorale service install --adapter "$PWD/adapters/claude-agent-acp/node_modules/.bin/claude-agent-acp" --claude ~/.local/bin/claude
```

`launchd` restarts the service if it fails, and leaves it stopped if it stops cleanly. To remove the launch agent:

```
./bin/chorale service uninstall
```

Uninstalling leaves the copies and the transcripts in `~/Library/Application Support/Chorale/`. Remove that folder too if you want them gone. Both commands act only on your own account's home folder, and refuse to run when `HOME` is set to another folder.
