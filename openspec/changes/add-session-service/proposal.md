# Proposal: add the background service and its Claude Code session

## Why

Chorale's sessions have to outlive the terminal app, and later be reachable from the phone, so they live in a background service rather than inside the app. This change builds that service, `chorale serve`, with one Claude Code session behind it, so the third change only has to join the prompt box to it.

This is the second of three changes that make up milestone 1, "one Claude session", in `docs/plan.md`. The first, the keyboard prompt editor, is merged. The third adds the session screen, which shows the session in the terminal app and sends what is typed in the prompt box.

## What Changes

- A new command, `chorale serve`, runs the service in the foreground. It listens on a Unix socket in a folder only Cami can open, and refuses to start when another service is already running. It accepts connections only from Cami's own processes, and refuses Claude's own commands, so they can't answer her permission requests.
- The service starts one Claude Code session on request, in a project folder the client names, and only in a folder Claude Code has trusted, because a session started this way skips Claude Code's trust dialog. It runs `claude-agent-acp`, the adapter from the `agentclientprotocol` organisation, and speaks version 1 of the Agent Client Protocol to it over the adapter's standard input and output. A second session is refused while one is running.
- The adapter runs with Cami's own installed `claude` command and her existing login. The service gives it the service's own environment except a named list of variables that can move Claude Code off her subscription, starting with `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_PROFILE`, `OPENAI_API_KEY` and the cloud provider switches Claude Code's documentation lists, kept up to date by hand. Before each session, it asks `claude auth status` which login the session would use, and refuses anything but her claude.ai subscription. It never logs in, changes provider or changes mode on her behalf, apart from setting the mode a session starts in to "auto".
- The service supervises the adapter. It runs it in its own process group, notices when it exits, says why in words, and stops the whole group when the session or the service stops.
- Every session has a transcript on disk: each prompt, each piece of the reply, each tool call, each permission request and its answer, and each change of state, in order and numbered. The transcript survives a restart of the service.
- Clients talk to the service through its own JSON-RPC 2.0 API, carried over WebSocket on the Unix socket. It can report the service's version, start, list and stop the session, send a prompt, cancel a turn, stream updates, list the permission requests waiting for an answer, answer one, and replay everything after a given number, so a client that reconnects misses nothing.
- Permission requests from Claude Code wait for a client to answer them. The service never answers one by itself, except to report it cancelled when the turn is cancelled, as the protocol requires.
- Every session state is a word in the API: starting, ready, working, waiting for approval, stopped or failed.
- A new command, `chorale service install`, copies the binary and the adapter into Chorale's own folder and writes a `launchd` launch agent that starts that copy at login, so the service doesn't depend on the repo's external drive. `chorale service uninstall` removes it. Installing it is Cami's step, run by hand, never by a test or a build.
- A scripted fake agent, which speaks ACP from a script, and a fake `claude` command let every behaviour be tested without a real Claude session or a login.

## Capabilities

### New Capabilities

- `session-service`: the background service itself. It covers starting and stopping `chorale serve`, the socket and who can reach it, starting and supervising the Claude Code adapter and its environment, session states, permission requests, the transcript, and the launch agent.
- `service-api`: the protocol clients use to talk to the service. It covers the connection, the methods, the update stream with its numbering, replay after a reconnect, and the errors a client can get back.

### Modified Capabilities

None. The terminal app's behaviour doesn't change in this change. `chorale` with no command still opens the app, and `chorale --version` still prints the version.

## Out of scope

1. The session screen in the terminal app, the real send from the prompt box, the permission prompt on screen with its sound, and the high-contrast theme. These are the third change of milestone 1.
2. Several sessions at once, Codex, Antigravity CLI, local models, session names chosen by a model, and transcript search. These are milestone 3.
3. Chorale's built-in MCP server, terminal handoff, and agents handing work to each other. These are milestone 4.
4. Any network listener, pairing between Macs, and Tailscale. These are milestones 5 and 6. In this change the service listens only on the local Unix socket.
5. Resuming a session after the service restarts. The transcript is kept and can be read, but the session itself ends with the service. Resuming through the protocol's `session/load` can come later.
6. Restarting the adapter automatically after a crash. The service reports the exit and leaves restarting to the client, so a crash never repeats work unasked.
7. ACP version 2. The adapter serves both, and the service asks for version 1.
8. Letting the adapter read and write files or run commands through Chorale. Claude Code uses its own tools and its own permission rules, as it does in a terminal.

## Impact

1. New packages: one for all ACP code, one for the service's sessions, supervision and transcripts, one for the client API with a small Go client the terminal app will use, and one for the launch agent.
2. `cmd/chorale` gains the `serve` and `service` commands.
3. A scripted fake agent for tests, built from the same Go ACP library.
4. New test layer 5 from `docs/testing.md`, end-to-end tests that run the real service against the fake agent, and a by-hand smoke test against the real adapter.
5. New Go dependencies, each pinned to an exact version: `github.com/coder/acp-go-sdk` v0.20.0 and `github.com/coder/websocket` v1.8.15.
6. A new npm dependency, `@agentclientprotocol/claude-agent-acp`, pinned to an exact version in a folder of its own, `adapters/claude-agent-acp/`, installed by a new `make adapters` target. It needs Node 22 or later. It joins Dependabot only once the hold-back that question 4 in `design.md` recommends is on `main`.
7. Files outside the repo, written only when the service runs or Cami installs it: the socket, the transcripts and the installed copies under `~/Library/Application Support/Chorale/`, a log under `~/Library/Logs/Chorale/`, and the launch agent under `~/Library/LaunchAgents/`.
