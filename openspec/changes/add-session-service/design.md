# Design: add the background service and its Claude Code session

## Context

Before this change, Chorale is one binary, `chorale`, which opens the terminal app or prints its version. It has no process that outlives the app, no agent connection, and no network or socket code. Test layers 1 to 4 exist. Layer 5, end-to-end tests with a scripted agent, is described in `docs/testing.md` and arrives here.

The facts this design relies on were checked against their sources while it was drafted. They are listed under "What was checked, and what wasn't" at the end, with what is still unconfirmed.

## Goals / Non-Goals

**Goals:**

1. Every behaviour in the specs is tested without a real Claude session, a login or the network.
2. All ACP code sits in one package, behind Chorale's own types, because the Go ACP library is pre-1.0 and its last release broke its API.
3. Nothing a client does, or fails to do, can stall a session or lose an event.
4. A key left in a shell can never move Cami's Claude Code use onto paid API billing through Chorale.
5. The client API is the one the phone will use later, so it carries no assumption that the client is on the same Mac, apart from the transport.

**Non-Goals:**

1. Several sessions, resuming a session after a restart, and restarting a crashed adapter by itself. The proposal lists where each one goes.
2. A network listener of any kind.
3. Encrypting transcripts at rest. They are protected by file permissions, like Claude Code's own session files.

## Decisions

### One binary, with commands

`chorale serve` runs the service, and `chorale service install` and `chorale service uninstall` manage the launch agent. `chorale` with no command still opens the terminal app. One binary means one thing to build, sign and update, and the version the service reports is the app's own. `cmd/chorale` dispatches on the first argument; the existing `--version` flag keeps working.

`chorale serve` takes these flags:

1. `--adapter`, the absolute path of the adapter executable. Required.
2. `--adapter-arg`, repeated, for arguments to the adapter. Tests use it to give the fake agent its script.
3. `--claude`, the absolute path of Cami's `claude` command. Required.

The flags are required rather than guessed, because the right answers differ between a shell and `launchd`. In `cmux`, `claude` on the `PATH` is a `cmux` wrapper script, not the CLI itself, and under `launchd` the `PATH` is minimal. `chorale service install` takes the same flags and writes them into the launch agent as absolute paths. The README gives the exact command, with `--claude ~/.local/bin/claude`, the symlink Claude Code's installer keeps pointing at the current version.

### Packages

1. `internal/acpclient` holds every use of `github.com/coder/acp-go-sdk`: starting the connection, `initialize`, `session/new`, `session/prompt`, `session/cancel`, and turning ACP's session updates and permission requests into Chorale's own types. Nothing else imports the library. A library upgrade touches this package alone.
2. `internal/service` holds the session, its state machine, the permission requests, the event log with its sequence numbers, the transcript, supervision of the adapter process, and the environment it gets.
3. `internal/api` holds the JSON-RPC types, the WebSocket server on the Unix socket, and a small Go client. The third change's session screen uses that client, and so do this change's end-to-end tests.
4. `internal/launchd` builds the launch agent's property list and runs `launchctl`.
5. `internal/fakeagent` is the scripted test agent, with its command in `internal/fakeagent/cmd/fakeagent`. Its purpose is testing, so review briefs name it.

### The Go ACP library

`github.com/coder/acp-go-sdk` is pinned at exactly v0.20.0, the current release. It provides both sides of the protocol, so the fake agent is built with the same library as the client. That gives the tests a real ACP peer, with the library's own message framing, rather than hand-written JSON.

The client advertises no file system or terminal capabilities. Claude Code then reads and writes files and runs commands with its own tools, under its own permission rules and Cami's own settings, exactly as it does in a terminal. Confining file access to the project with `os.OpenRoot`, as Petal does, matters once Chorale serves files to an agent, which this change doesn't. The client answers the file, terminal and elicitation methods with "method not found", as the library's documentation describes for a client without those capabilities.

### The adapter

The adapter is `@agentclientprotocol/claude-agent-acp`, Apache-2.0, at 0.114.0 when this was drafted. It is pinned to an exact version in its own folder, `adapters/claude-agent-acp/`, with its own `package.json` and lockfile, installed with `npm ci --ignore-scripts` by a new `make adapters` target. Neither the adapter nor the Claude Agent SDK under it has an install script.

It has its own folder, rather than joining OpenSpec in the root `package.json`, for two reasons. The root `package.json` is for development tools, and the adapter is something Chorale runs. And the Agent SDK pulls in a platform package that carries its own copy of the Claude CLI, which continuous integration would otherwise download on every run for nothing. Dependabot gets a second npm entry for the new folder, so the adapter is still watched, and `npm audit signatures` runs there too.

The alternative was the adapter's standalone release archive, which needs no Node. It was rejected because it comes as a download with no lockfile integrity check, no signature check and no Dependabot update. Node 22 or later is needed, and the repo already pins Node 26 in `.nvmrc`.

The service runs `adapters/claude-agent-acp/node_modules/.bin/claude-agent-acp`, whose first line finds `node` on the `PATH`. So the `PATH` the service gets must reach Node. `chorale service install` records the `PATH` of the shell it runs in, which does.

### Which Claude Code the adapter runs

The adapter's own platform package carries a Claude CLI, but Chorale points it at Cami's installed one with `CLAUDE_CODE_EXECUTABLE`, so a session uses the same version, login and settings as Claude Code in her terminal. The adapter's README says a CLI named this way must be 2.1.328 or later, because the adapter sends a session's settings to it over standard input. Cami's is 2.1.334.

So the service runs `claude --version` before each session, parses the version from its first line, and refuses an older one, as the spec says. The minimum is a constant next to the adapter's pinned version, and the task that upgrades the adapter checks the README again.

The service sets `CLAUDE_AGENT_ACP_PROTOCOL=v1`. The adapter serves ACP versions 1 and 2, and this makes it negotiate down to 1 even if a later library asked for 2.

The adapter loads Claude Code's user, project and local settings, so Cami's `CLAUDE.md` files, hooks and permission rules apply in a Chorale session as they do in her terminal.

### The adapter's environment

The plan names two variables to remove, `ANTHROPIC_API_KEY` and `OPENAI_API_KEY`. Claude Code's authentication documentation lists more that change where its requests go and who pays. In its order of precedence, the cloud provider switches such as `CLAUDE_CODE_USE_BEDROCK` come first, then `ANTHROPIC_AUTH_TOKEN`, then `ANTHROPIC_API_KEY`, then an `apiKeyHelper` script, all above the subscription login. `ANTHROPIC_BASE_URL` sends requests to another endpoint. The documentation also says that with `ANTHROPIC_API_KEY` set, a non-interactive session uses the key "always", without asking.

A list of variables to remove would have to keep up with Claude Code's. So the specs, following the recommendation under "Questions for Cami", build the adapter's environment from a short list of allowed variables instead: `HOME`, `USER`, `LOGNAME`, `SHELL`, `PATH`, `TMPDIR`, `LANG` and the `LC_` family, plus `CLAUDE_CODE_EXECUTABLE` and `CLAUDE_AGENT_ACP_PROTOCOL`, which the service sets. Everything else is dropped. The function that builds the environment is pure, so a unit test covers it with many inputs, and an end-to-end test reads the environment the fake agent actually got.

The allow-list can't reach two other routes. Claude Code's `settings.json` can set environment variables and an `apiKeyHelper` of its own, and the adapter loads those settings. Chorale doesn't read or change Cami's settings. A risk below covers this.

The service never logs an environment, its own or the adapter's.

### The socket and who can reach it

The service listens on `~/Library/Application Support/Chorale/serve.sock`. It creates the folder with permissions 0700 before listening, so the socket is never reachable by another user, even for an instant, and then sets the socket to 0600. On each connection it reads the peer's user identifier with `LOCAL_PEERCRED`, through `golang.org/x/sys/unix`, and closes the connection if it isn't the service's own. A unit test covers the comparison with a fake identifier, because no test can run as a second user.

macOS limits a socket path to 104 bytes including the final zero byte, so 103 usable. Cami's path is about 65 bytes. A temporary folder from `t.TempDir()` can be longer than the limit, so the end-to-end tests make a short `HOME` under `/tmp`, and one test checks the error for a long path.

One service at a time: at start, the service tries to connect to an existing socket. If a service answers, it exits with the message in the spec. If the connection is refused, the socket is stale, and the service removes it and listens. Two services starting at the same instant could both find the socket stale. A lock file in the same folder, held with `flock` for the service's lifetime, closes that gap: the second service fails to take the lock and exits with the same message.

### The client API

The plan says the service exposes its own JSON-RPC API over WebSocket, and that the terminal app connects over a local Unix socket. So the transport is WebSocket, carried on the Unix socket: an HTTP server on the socket upgrades `/v1` to a WebSocket. The phone, later, reaches the same API over HTTPS through Tailscale Serve, with no change to the messages. The library is `github.com/coder/websocket`, ISC licensed, pinned at v1.8.15. It is small, has no dependencies of its own, and its client can dial through a Unix socket with a custom dialer.

The alternative, JSON-RPC written straight onto the socket one line per message, would have meant a second framing later for the phone.

Each message is one JSON-RPC 2.0 object in one WebSocket text message. The read limit is 4 MiB, so the largest prompt the editor handles comfortably, about 500 KB for 10,000 lines, fits with room to spare.

The methods, with their parameters and results:

1. `service.status`, no parameters. Returns `version` and `api`, which is 1.
2. `session.start`, with `folder`. Returns `session`, the new session's identifier. The identifier is 16 random bytes in hexadecimal, made by the service, and separate from ACP's own session identifier, which the transcript records.
3. `session.list`, no parameters. Returns `sessions`, each with `session`, `folder`, `state` and `lastSeq`.
4. `session.prompt`, with `session` and `text`. Returns nothing once the prompt is accepted. The reply arrives as events.
5. `session.cancel`, with `session`.
6. `session.stop`, with `session`.
7. `session.subscribe`, with `session` and `after`, a sequence number.
8. `session.unsubscribe`, with `session`.
9. `approvals.list`, no parameters. Returns `approvals`, each with `session`, `request`, `title` and `options`, and each option with `id`, `name` and `kind`.
10. `approvals.answer`, with `request` and `option`.

The service's own error codes, each with a message in words:

1. -32001, unknown session.
2. -32002, the session is in the wrong state for the request. The message names the state.
3. -32003, a session is already running.
4. -32004, unknown permission request.
5. -32005, the option isn't one of the request's.
6. -32006, the request was already answered or withdrawn.
7. -32007, the project folder isn't an absolute path to a folder that exists.

### Events and their numbers

Every event is one JSON object with `seq`, `session`, `time` and `kind`, and the fields for its kind:

1. `state`: `state`, one of "starting", "ready", "working", "waiting for approval", "stopped" or "failed", and `message` when it failed.
2. `prompt`: `text`.
3. `reply` and `thought`: `text`, one chunk.
4. `tool_call`: `toolCall`, `title`, `toolKind` and `status`. ACP's statuses become "pending", "in progress", "completed" and "failed". A tool call update without a title carries the last title seen for that tool call, so every event can be read on its own.
5. `plan`: `entries`, each with its text and status in words.
6. `permission_request`: `request`, `toolCall`, `title` and `options`.
7. `permission_answered`: `request` and `option`.
8. `permission_cancelled` and `permission_withdrawn`: `request`.
9. `turn_end`: `reason`. ACP's stop reasons become "finished", "cancelled", "hit the token limit", "hit the turn limit" and "refused".

ACP session updates that none of these covers, such as the list of slash commands or the current mode, are left out of the events in this change, and counted in the service log. The session screen change adds any it needs.

Each session numbers its own events from 1. Appending an event, writing it to the transcript, and handing it to subscribers all happen under the session's lock, in that order, so the numbers are the order.

### Replay with no gap and no repeat

A session keeps all its events in memory for the life of the service. One session's transcript is small, and milestone 3 can revisit this when there are many.

`session.subscribe` takes the session's lock, queues every event after the given number for that client, registers the client as a subscriber, and releases the lock. An event appended after that goes to the client's queue in the normal way. Because the copy and the registration happen under the same lock as appending, no event can fall between them, and none can be queued twice.

Each client has one outgoing queue, drained by its own writer. A session never waits for a client: handing an event to a subscriber only adds it to the queue. If a client's queue passes 10,000 events, because the client has stopped reading, the service closes that connection. The client reconnects and replays from its last number, so it loses nothing. That keeps a stuck client from holding memory without limit or slowing a session.

### Permission requests

The ACP library calls the client's permission method and waits for its return value. The service's implementation creates a pending request with its own identifier, appends a `permission_request` event, and waits on a channel for the answer. It uses no timer. The answer arrives from `approvals.answer`, which checks that the request is still waiting and that the option is one of its own, then sends the option on the channel and appends `permission_answered`. This is the same shape as Petal's permission flow, a request carrying a reply channel.

Cancelling a turn answers each waiting request with ACP's cancelled outcome, as the protocol requires of a client, and appends `permission_cancelled`. When the adapter exits or the session is stopped, each waiting request is resolved with the cancelled outcome so the waiting goroutine ends, and `permission_withdrawn` is appended.

### Supervising the adapter

The adapter starts in a new process group, with `Setpgid`, so stopping it reaches every process it started, such as the Claude CLI and the commands Claude runs. Stopping sends SIGTERM to the group, waits up to 5 seconds, then sends SIGKILL to the group. Petal's `internal/processgroup` does the same, and Chorale adapts it, keeping its MIT licence notice in the file.

A goroutine waits on the adapter's exit. If the exit wasn't asked for, the session fails with the exit code or signal in the message. The adapter's standard error goes line by line to the service log, prefixed with the session identifier. Its standard output carries ACP and nothing else.

The start timeout is 30 seconds from starting the process to the end of `session/new`. The Claude CLI's first start on a cold disk can take several seconds, so this leaves a wide margin and still fails well within a minute.

### Transcripts

Each session's transcript is `sessions/<session>/transcript.jsonl` in the service's folder: one event per line, exactly as clients receive it. The folder is 0700 and the file 0600. The file is opened for appending, and each event is written with one write call before any subscriber gets it. The file is synced to disk after each `state` and `turn_end` event, rather than after every chunk, which would cost a disk sync per word of a reply. A crash can lose at most the chunks since the last sync, and a cut-off last line is skipped when the transcript is read back.

The first line of the transcript is the session's header: its identifier, its project folder, the ACP session identifier, and the adapter's version, as reported in `initialize`. It is not an event and has no sequence number.

At start, the service reads every transcript, and lists each session as stopped. If a transcript's last event isn't a `state` event saying "stopped" or "failed", the service appends one saying "stopped", with the message "The service restarted.", so a reader of the file sees the session ended.

Transcripts are never deleted by Chorale in this change. See "Questions for Cami".

### The launch agent

The launch agent's label is `com.github.ithinkicam.chorale`, after the repository, because Chorale has no domain of its own. Its property list has:

1. `ProgramArguments`: the absolute path of the `chorale` binary, `serve`, and the `--adapter` and `--claude` flags with absolute paths.
2. `EnvironmentVariables`: `PATH`, as recorded at install.
3. `RunAtLoad` true, and `KeepAlive` with `SuccessfulExit` false, so `launchd` restarts the service only when it fails. A service stopped cleanly stays stopped.
4. `StandardOutPath` and `StandardErrorPath`: the service log.
5. `ProcessType` `Standard`. The `Background` class suits a service that mostly waits, but macOS can throttle it, and a session's adapter and the commands Claude runs do real work.

`chorale service install` writes the file and runs `launchctl bootstrap gui/<uid> <file>`. `chorale service uninstall` runs `launchctl bootout gui/<uid>/com.github.ithinkicam.chorale` and removes the file. The property list is built by a pure function and checked by a golden file. Installing for real is never done by a test. The plan lists the launch agent as a step that needs Cami's go-ahead, so the code ships with this change, and installing it is hers.

The service runs as a launch agent in Cami's login session, never from ssh, which matters on plex-server later for the reasons the plan gives.

### The service log

The service writes its own log lines, and the adapter's standard error, to standard error. Under `launchd` that goes to `~/Library/Logs/Chorale/serve.log`, and `chorale service install` creates the folder. The log never holds prompt text, reply text or an environment. It holds start and stop, each state change, adapter exits, ACP errors, and the count of updates left out of the events. The transcript is the record of what was said.

### The fake agent

`internal/fakeagent` is an ACP agent built with the same library, driven by a script. The script is a JSON file whose path is the fake agent's only argument, given through `--adapter-arg`. Arguments are used rather than the environment, because the service's allow-list would strip a variable.

A script lists what to do at each step: answer or ignore `initialize`, and for each prompt, send reply chunks, thoughts, tool calls and their updates, ask permission with given options and wait, start a child process that ignores SIGTERM, pause, exit with a given code, or end the turn with a given stop reason.

The fake agent writes what it saw to a record folder named in the script: its environment, its working folder, its process identifier and its child's, and every ACP message it received, one per line. Tests read the record. So a test can check "the fake agent received `session/cancel`" or "its environment has no `ANTHROPIC_API_KEY`" against what really crossed the pipe.

The fake `claude` for the version check is a tiny shell script in `testdata`, which prints a version given by the test.

### Code from Petal

Petal is MIT licensed. This change adapts its process group handling, and follows the shape of its permission flow without copying code. Any file that adapts Petal's code keeps Petal's copyright and licence notice at the top, and the commit says which file it came from.

## Risks / Trade-offs

**Cami's Claude Code settings could still route around her subscription.** The allow-list keeps variables out of the adapter's environment, but Claude Code's `settings.json` can set `env` values and an `apiKeyHelper`, and the adapter loads those settings. Mitigation: the by-hand smoke test runs with a dummy `ANTHROPIC_API_KEY` in the service's shell, and the session must still work. A check of what the adapter reports about the login in use is listed under "Questions for Cami".

**The adapter changes fast.** It released 0.114.0 the day before this was drafted, its minor versions can break, and it bundles the Claude Agent SDK, which changes too. Mitigation: an exact pin, the by-hand smoke test on every upgrade, and the question under "Questions for Cami" about holding it back from auto-merge.

**The Go ACP library is pre-1.0.** Mitigation: an exact pin, one package, and interface assertions on every optional interface the client implements, as the library's README advises, so a changed method fails the build rather than turning into "method not found".

**A client can't tell a permission request is waiting unless it is connected.** With no client connected, a request waits with no time limit, and nothing makes a sound. That is right for this change, which has no screen. The third change adds the prompt on screen with its sound, and the phone adds notifications in milestone 6.

**Events are kept in memory.** One long session holds every chunk of its replies in memory. At one session this is small. Milestone 3 brings many sessions and transcript search, and can move replay to read from the file.

**`launchd` restarts a service that fails at start in a loop.** If the adapter path is wrong, the service itself still starts, because the adapter runs only when a session starts. Only a broken socket folder would fail at start, and `launchd` throttles restarts to one every 10 seconds by default.

**No automatic restart of a crashed adapter.** Cami has to start a new session after a crash. That is deliberate: a restarted adapter would begin a fresh Claude session with no memory of the old one, and doing that silently would be more confusing than saying it stopped.

## Migration Plan

Nothing changes for an existing user. `chorale` with no command behaves as before. The service runs only when started by hand or by the launch agent, which Cami installs herself. Rolling back is `chorale service uninstall`, then removing `~/Library/Application Support/Chorale` if she wants the transcripts gone.

## Questions for Cami

The specs follow the recommendation in each question. A different answer changes the specs named in it.

**1. How much of the environment the adapter gets.** The plan says to remove `ANTHROPIC_API_KEY` and `OPENAI_API_KEY`. Claude Code also moves off her subscription with `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, the cloud provider switches, and other variables its documentation lists, and the list grows.

1. Remove only the two the plan names.
2. Remove a longer named list, kept up to date by hand.
3. Pass only a short allowed list, and drop everything else. Recommended, and what the specs say. The cost is that a variable she relies on in her shell, such as a proxy setting, wouldn't reach Claude Code in Chorale until it is added to the list.

**2. Checking the login.** Claude Code's settings file can set an API key helper that Chorale can't see. The adapter has code that reports which account is signed in, but whether it reaches a version 1 client is unconfirmed.

1. Do nothing more, and rely on the allow-list and the smoke test. Recommended for this change.
2. Add a task to read the adapter's login report at session start and refuse a session that isn't on her subscription, if the report exists.

**3. When the launch agent is installed.** The plan lists it as a step that needs her go-ahead.

1. This change ships `chorale service install`, and Cami runs it when she is ready. Until then, `chorale serve` runs by hand in a terminal tab. Recommended.
2. Install it as part of finishing this change.
3. Leave `launchd` out until the session screen change, when there is something to use the service for.

**4. Holding the adapter and the ACP library back from auto-merge.** Both are below version 1, so their minor updates can break, and Dependabot's auto-merge takes minor updates to Go modules and npm on its own. Holding them back means the lead merges their updates by hand, after the smoke test.

1. Add `@agentclientprotocol/claude-agent-acp` and `github.com/coder/acp-go-sdk` to the held-back list in the auto-merge workflow. Recommended. That edits the merge policy, so it would go in its own small tooling change.
2. Leave them on auto-merge, and rely on the tests. The fake agent can't catch a change in the real adapter.

**5. Keeping transcripts.** Transcripts hold her prompts, Claude's replies and the titles of commands it ran, in plain text, readable only by her account. Claude Code keeps its own session files the same way.

1. Keep them until she deletes them. Recommended for this change. Milestone 3, which adds transcript search, can add a way to clear old ones.
2. Delete them after a fixed number of days.

**6. Permission mode.** The adapter loads her Claude Code settings, including a default permission mode if she has set one, such as accepting edits without asking.

1. Follow her Claude Code settings, so Chorale behaves as Claude Code does in her terminal. Recommended.
2. Always start in Claude Code's default mode, so every permission request reaches her in Chorale, whatever her settings say.

## Test strategy

The service is tested at two layers from `docs/testing.md`, with no real Claude session.

Unit tests, layer 1, cover the pure parts: the environment allow-list, parsing `claude --version` and comparing versions, the state machine, the mapping from ACP updates and stop reasons to events, the event log's numbering and replay under concurrent appends, a client queue that overflows, reading a transcript with a cut-off last line, the peer identifier check, and the launch agent's property list against a golden file. `internal/acpclient` is tested against the fake agent over in-memory pipes, so the ACP mapping is checked against the real library's framing.

End-to-end tests, layer 5, live in `e2e/` and run with `make e2e`. Each builds `chorale` and the fake agent fresh, makes a short temporary `HOME` under `/tmp`, starts `chorale serve` with the fake agent and a fake `claude`, and talks to it through `internal/api`'s client. They read the fake agent's record folder, the transcript files, the socket's permissions, exit codes and standard error.

By requirement:

1. Starting the service, one service at a time, stopping the service, and every requirement about sessions, the adapter, permission requests, cancelling, supervising, stopping a session and transcripts: end-to-end tests, each named after its scenario, with unit tests underneath.
2. The adapter's environment: a unit test of the allow-list with many inputs, and the end-to-end tests named in the spec.
3. Every requirement in the `service-api` spec: end-to-end tests through the Go client, and for "Another path is refused" and "A message that is too big", a raw WebSocket client, because the Go client never makes those requests.
4. Printing the launch agent: an end-to-end test running `chorale service install --print` with a temporary `HOME`, plus the golden file.
5. Installing the launch agent, and a real Claude Code session: checked by hand, as the specs say, because they need Cami's login session and her Claude login.

The waits in these tests, such as "within 10 seconds", are upper bounds: each test polls for the condition and fails only when the bound passes. The scenario "The adapter never answers" waits for the real 30-second timeout once. Every other test finishes in well under a second.

## What was checked, and what wasn't

Checked on 2026-12-02 against the sources:

1. `@agentclientprotocol/claude-agent-acp` is at 0.114.0 on npm, Apache-2.0, needs Node 22 or later, and has no install script. Its README says `CLAUDE_CODE_EXECUTABLE` names the CLI to use, that it must be 2.1.328 or later, and that `CLAUDE_AGENT_ACP_PROTOCOL=v1` limits it to protocol version 1. Its code reads `CLAUDE_CODE_EXECUTABLE`, and loads the user, project and local settings.
2. `github.com/coder/acp-go-sdk` is at v0.20.0, from 2026-11-18, and implements both the client and the agent side.
3. ACP version 1's methods, from the protocol's schema at release v1.35.0, include `initialize`, `session/new`, `session/prompt` and `session/cancel` from the client, and `session/update` and `session/request_permission` from the agent.
4. `github.com/coder/websocket` is at v1.8.15.
5. Claude Code's documentation gives the order of credentials quoted above, and says `ANTHROPIC_API_KEY` is used instead of a subscription "even if you are logged in".
6. Cami's `claude` is 2.1.334, at `~/.local/bin/claude`, and `claude` on the `PATH` in `cmux` is a wrapper script. Her Node is 26.13.1.

Unconfirmed:

1. That the adapter works fully when the client advertises no file system or terminal capabilities. Its code reads files through the client only when the client offers to. The smoke test confirms it.
2. That the adapter reports the signed-in account to a version 1 client, which question 2 depends on.
3. Which permission option kinds the adapter offers for a typical Claude Code tool. ACP version 1 defines allow once, allow always, reject once and reject always. The service passes on whatever options arrive.
4. That an Agent SDK session uses `ANTHROPIC_API_KEY` without asking, as the documentation says of non-interactive mode. The documentation doesn't say so of the SDK directly. The allow-list makes the answer not matter for Chorale.
5. How long the Claude CLI takes to start on Cami's Mac through the adapter, against the 30-second start timeout. The smoke test measures it.
