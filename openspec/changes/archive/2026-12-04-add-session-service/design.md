# Design: add the background service and its Claude Code session

## Context

Before this change, Chorale is one binary, `chorale`, which opens the terminal app or prints its version. It has no process that outlives the app, no agent connection, and no network or socket code. Test layers 1 to 4 exist. Layer 5, end-to-end tests with a scripted agent, is described in `docs/testing.md` and arrives here.

The facts this design relies on were checked against their sources. They are listed under "What was checked, and what wasn't" at the end, with what is still unconfirmed.

## Goals / Non-Goals

**Goals:**

1. Every behaviour in the specs is tested without a real Claude session, a login or the network.
2. All ACP code sits in one package, behind Chorale's own types, because the Go ACP library is pre-1.0 and its last release broke its API.
3. Nothing a client does, or fails to do, can stall a session or lose an event.
4. A Chorale session runs only on Cami's claude.ai subscription, and only in a folder she has trusted, and Chorale never changes her login.
5. The client API is the one the phone will use later, so it carries no assumption that the client is on the same Mac, apart from the transport.

**Non-Goals:**

1. Several sessions, resuming a session after a restart, and restarting a crashed adapter by itself. The proposal lists where each one goes.
2. A network listener of any kind.
3. Encrypting transcripts at rest. They are protected by file permissions, like Claude Code's own session files.

## Decisions

### One binary, with commands

`chorale serve` runs the service, and `chorale service install` and `chorale service uninstall` manage the launch agent. `chorale` with no command still opens the terminal app. One binary means one thing to build and update, and the version the service reports is the app's own. `cmd/chorale` dispatches on the first argument, and the existing `--version` flag keeps working.

`chorale serve` takes three flags:

1. `--adapter` is the absolute path of the adapter executable, and is required.
2. `--adapter-arg` can be given several times, and each one is passed to the adapter. Tests use it to give the fake agent its script. `service install` doesn't take it.
3. `--claude` is the absolute path of Cami's `claude` command, and is required.

The flags are required rather than guessed, because the right answers differ between a shell and `launchd`. In `cmux`, `claude` on the `PATH` is a `cmux` wrapper script, not the CLI itself, and under `launchd` the `PATH` is minimal. A missing or relative path exits with status 2 and names the flag, for `serve` and for `service install`, with or without `--print`. The README gives the exact command, with `--claude ~/.local/bin/claude`, the symlink Claude Code's installer keeps pointing at the current version.

### Packages

1. `internal/acpclient` holds every use of `github.com/coder/acp-go-sdk`. It starts the connection, sends `initialize`, `session/new`, the starting `session/set_mode`, `session/prompt` and `session/cancel`, and turns ACP's session updates and permission requests into Chorale's own types. Nothing else imports the library, so a library upgrade touches this package alone.
2. `internal/service` holds the session, its state machine, the permission requests, the event log with its sequence numbers, the transcript, the checks before a session starts, supervision of the adapter process, and the environment it gets.
3. `internal/api` holds the JSON-RPC types, the WebSocket server on the Unix socket, the peer checks, and a small Go client. The third change's session screen uses that client, and so do this change's end-to-end tests.
4. `internal/launchd` builds the launch agent's property list, copies the files it runs, and runs `launchctl` through a runner the tests replace.
5. `internal/fakeagent` is the scripted test agent, with its command in `internal/fakeagent/cmd/fakeagent`. Its purpose is testing, so review briefs name it.

### The Go ACP library

`github.com/coder/acp-go-sdk` is pinned at exactly v0.20.0, the current release. It provides both sides of the protocol, so the fake agent is built with the same library as the client. That gives the tests a real ACP peer, with the library's own message framing, rather than hand-written JSON.

The client sends `initialize` with client capabilities that offer nothing, with no `_meta`. The ACP library always writes `auth` and `fs`, so the message carries `{"auth":{},"fs":{}}` rather than `{}`. Under the schema's defaults that means the same: no terminal login and no file reading or writing. The adapter offers its terminal login only when `auth.terminal` is exactly true, and its gateway login only when `auth._meta.gateway` is. It offers no file system, terminal or login capability. Claude Code then reads and writes files and runs commands with its own tools, under its own permission rules and Cami's settings, as it does in a terminal. The adapter offers an "Anthropic Console (API usage billing)" login method when a client offers terminal login, including through `_meta`, which is one more reason to offer nothing. The client answers the file, terminal and elicitation methods with "method not found", as the library describes for a client without those capabilities.

When calling `session/new`, `internal/acpclient` passes a non-nil empty slice for `McpServers` so JSON encoding emits `[]` rather than `null`. When reading the `initialize` response, it guards against a nil `AgentInfo` and records `adapterVersion` as an empty string if `AgentInfo` is absent.

The service never sends `authenticate`, `logout`, `providers/set`, or any configuration change. The one exception is the starting mode, below. When `session/new` fails with ACP's "authentication required" error, the session fails and tells Cami to log in to Claude Code in a terminal.

### The adapter

The adapter is `@agentclientprotocol/claude-agent-acp`, Apache-2.0, released at 0.114.0 on 2026-12-01. It is pinned to an exact version in its own folder, `adapters/claude-agent-acp/`, with its own `package.json` and lockfile, installed with `npm ci --ignore-scripts` by a new `make adapters` target. Neither the adapter nor the Claude Agent SDK under it has an install script.

It has its own folder, rather than joining OpenSpec in the root `package.json`, for two reasons. The root `package.json` is for development tools, and the adapter is something Chorale runs. And the Agent SDK pulls in a platform package that carries its own copy of the Claude CLI, which continuous integration would otherwise download on every run for nothing. Continuous integration never installs `adapters/`. `npm audit signatures` is run there by hand, in task 1.3 and whenever the adapter is upgraded, not in continuous integration.

The adapter's folder has its own npm entry in `.github/dependabot.yml`, with no group, so each update comes in a pull request of its own. A 0.114 to 0.115 update counts as minor, and without the hold-back the auto-merge workflow would merge it on its own, with no test against the real adapter. The hold-back in question 4 reached `main` before this change, so the entry was added here, and every update that changes a file in the folder waits for Cami.

The alternative was the adapter's standalone release archive, which needs no Node. It was rejected because it comes as a download with no lockfile integrity check, no signature check and no Dependabot update. Node 22 or later is needed, and the repo already pins Node 26 in `.nvmrc`.

The service runs `adapters/claude-agent-acp/node_modules/.bin/claude-agent-acp`, whose first line finds `node` on the `PATH`. Once installed as a launch agent, it runs the copy described under "The launch agent".

The Claude Agent SDK under the adapter is licensed under Anthropic's own terms, not Apache-2.0. This change is the first to use Cami's subscription login through the Agent SDK, so the policy note at the end of `docs/plan.md` applies: Chorale is a personal tool, run by its only user on her own login.

### Which Claude Code the adapter runs

The adapter's own platform package carries a Claude CLI, but Chorale points it at Cami's installed one with `CLAUDE_CODE_EXECUTABLE`, so a session uses the same version, login and settings as Claude Code in her terminal. The adapter's README says a CLI named this way must be 2.1.328 or later, because the adapter sends a session's settings to it over standard input. Cami's is 2.1.334.

So the service runs `claude --version` before each session, in the adapter's environment, parses the version from its first line, and refuses an older one. The minimum is a constant next to the adapter's pinned version, and the task that upgrades the adapter checks the README again.

The service sets `CLAUDE_AGENT_ACP_PROTOCOL=v1`. The adapter serves ACP versions 1 and 2, and this makes it negotiate down to 1 even if a later library asked for 2.

### Starting a session, step by step

`session.start` checks two things at once, and fails at once if either is wrong: the folder is an absolute path to a folder that exists, and Claude Code has trusted it. Then it creates the session, writes the transcript's header, appends the "starting" state as event 1, and returns the session's identifier. A client can subscribe from 0 and watch the rest.

Everything else happens in the background, in this order:

1. The service runs `claude --version` and checks the version.
2. It runs `claude auth status --json` in the project folder, and checks the login.
3. It starts the adapter in the project folder, in its own process group.
4. It sends `initialize`, `session/new` and the starting `session/set_mode`, with one 30-second limit over all three.
5. It appends the "ready" state, which carries the ACP session identifier and the adapter's version, because neither is known until now.

A failure at any step appends a "failed" state with a message in words, and stops the adapter's process group if it started. The transcript's header holds only what is known when the session is created: its identifier, its project folder and the time. That is why the ACP session identifier lives on the "ready" event rather than in the header.

### The starting mode

When a session starts with no mode named, adapter 0.114.0 uses the `defaultMode` in Claude Code's settings, which can come from a project's own settings. With no `defaultMode`, it uses "auto" where that mode is available, and "default" otherwise. In ACP version 1, `session/new` can't name a starting mode; only `session/set_mode` can. So, following Cami's decision on question 6, the service sends one `session/set_mode` with the mode "auto" right after `session/new`, before the session is ready, and never sends another. In "auto", Claude Code's own classifier approves actions it judges safe and asks for confirmation on riskier ones, matching how Cami runs Claude Code in her terminal.

Where "auto" isn't available, such as on a model, plan, account or settings policy that does not support it, the service still sends that one `session/set_mode` with "auto" and sends no fallback mode change. If the adapter rejects `session/set_mode` with an error, the session fails with the adapter's message rather than falling back to "default" or another mode. What `@agentclientprotocol/claude-agent-acp` 0.114.0 itself does when `session/set_mode` asks for "auto" and "auto" isn't available, whether it returns a JSON-RPC error or falls back silently, is unconfirmed, because its README does not document that behaviour and its 0.114.0 error path was not checked in source.

This is the one exception to "the service sends no mode change". It changes nothing she chose: it sets the mode a session starts in, before anything runs.

### The login check

The plan names two variables to remove, `ANTHROPIC_API_KEY` and `OPENAI_API_KEY`. Claude Code's authentication documentation lists more ways off the subscription, in this order of precedence: the cloud provider switches such as `CLAUDE_CODE_USE_BEDROCK`, then `ANTHROPIC_AUTH_TOKEN`, then `ANTHROPIC_API_KEY`, then an `apiKeyHelper` script, then `CLAUDE_CODE_OAUTH_TOKEN`, then an Anthropic profile, all above the subscription login. Some of these come from settings files, which no environment list can reach.

So before each session the service runs `claude auth status --json` in the project folder, with the adapter's environment, and requires three fields: `loggedIn` true, `authMethod` "claude.ai" and `apiProvider` "firstParty". According to Claude Code's documentation, `claude auth status --json` exits with status 0 when logged in and exits with status 1 while still printing JSON (`loggedIn` false) when signed out. The service therefore checks for `exec.ExitError` and decodes standard output whenever valid JSON is present, rather than failing on exit status 1 alone.

If `loggedIn` is false, the service refuses the session as not logged in rather than returning a raw exit status 1 error. On Cami's Mac, `auth status` reports a dummy `ANTHROPIC_API_KEY` as "api_key", `ANTHROPIC_AUTH_TOKEN` as "oauth_token", `CLAUDE_CODE_USE_BEDROCK` as "third_party" with the provider "bedrock", and an `apiKeyHelper` in the project's settings as "api_key_helper". Each of those is refused. The field names and values are unconfirmed as a stable format, and the exact exit code when signed out on 2.1.334 is unconfirmed against Cami's binary. So the check is a small parser with its own unit tests, and the smoke test checks it against the real CLI.

Following Cami's decision on question 11, `claude --version` and `claude auth status --json` each get 15 seconds. A check that hasn't finished by then is stopped, and the session fails with a message in words naming it, such as "Claude Code's login check did not answer in 15 seconds." Either could hang, for example on a token refresh over a dead network, and without a limit the session would sit in "starting" with no message.

The check has a known gap. A key set in a project's `.claude/settings.json` `env` block didn't change what `auth status` reported, and any `env` block in a trusted project's `.claude/settings.local.json` or in user-level `~/.claude/settings.json` has the same blind spot. Whether a session in that folder would use the key is unconfirmed.

The design covers project settings through the trusted-folder check below, so untrusted repositories' `.claude/settings.json` and `.claude/settings.local.json` never run. User-level `~/.claude/settings.json` and settings in folders Cami has already trusted are her own files under her account, so keeping billing overrides out of them rests with her rather than untrusted repositories.

### The adapter's environment

Following Cami's decision on question 1, the environment for the adapter, and for the service's own `claude --version` and `claude auth status`, starts with the service's whole own environment and removes a named list of variables that can move Claude Code off her subscription, kept up to date by hand. The list starts with `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_PROFILE`, `OPENAI_API_KEY`, and the cloud provider switches Claude Code's documentation lists: `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`, `CLAUDE_CODE_USE_FOUNDRY`, `CLAUDE_CODE_USE_MANTLE`, `CLAUDE_CODE_USE_ANTHROPIC_AWS`, `CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD` and `CLAUDE_CODE_USE_GATEWAY`. The service then adds `CLAUDE_CODE_EXECUTABLE` and `CLAUDE_AGENT_ACP_PROTOCOL`.

Everything else in the service's environment passes through unchanged, so Claude's own commands keep ordinary variables such as `SSH_AUTH_SOCK`, `GH_TOKEN`, `GITHUB_TOKEN`, `TERM`, `EDITOR`, `CLAUDE_CONFIG_DIR`, `NODE_EXTRA_CA_CERTS`, proxy variables and `GOPATH`. The login check from question 2 is the second guard for anything the named list misses. The function that builds the environment is pure, so a unit test covers it with many inputs, and end-to-end tests read the environments the fake agent and the fake `claude` actually got.

The service never logs an environment, its own or the adapter's.

### Trusted folders

A session started through the Agent SDK never shows Claude Code's trust dialog. Claude Code's documentation, under "What runs before you trust a folder", says that in an untrusted folder an SDK session still uses the project's hooks, its `env` block and `apiKeyHelper`, and connects its `.mcp.json` servers without asking. A cloned repository could then run its own commands, or move the session onto someone else's API key, the moment the session starts.

So, following question 7's recommendation, the service refuses a session in a folder Claude Code hasn't trusted. It first resolves symbolic links on the project folder with `filepath.EvalSymlinks`, so a symbolic link inside a trusted parent pointing outside cannot inherit trust from that parent. It reads `projects` in `.claude.json` without writing the file. Following Cami's decision on question 12, that file is in `CLAUDE_CONFIG_DIR` when the service's environment sets it, because Claude Code then keeps its global config there, and in the service's `HOME` otherwise. The check normalizes each existing project key with `filepath.EvalSymlinks` (falling back to `filepath.Clean` when a stored path no longer exists) so paths through symbolic links such as `/tmp` and `/private/tmp` match.

The service then walks upward from the resolved project folder. At each folder, if `projects` lists it with `hasTrustDialogAccepted` true, the session is allowed. Otherwise, if `.git` exists in that folder via `os.Lstat`, whether as a directory, a regular file in a git worktree or submodule, or a symbolic link, trust stops at that repository root and the session is refused. That git-root rule was read from Claude Code 2.1.321's code and is unconfirmed for later versions and for symlinked worktrees, so its unit tests name it, and the smoke test checks one folder. Cami trusts a folder by opening Claude Code there once.

The check returns the resolved folder, and the service uses that folder, not the one the client gave, for the login check, the adapter's working folder and `session/new`. So a symbolic link changed between the check and the start can't move the session somewhere the check never looked. The session's listing and transcript header keep the folder as the client gave it.

### The socket and who can reach it

The service listens on `~/Library/Application Support/Chorale/serve.sock`. At every start it creates the folder if needed and sets it to 0700, even if it already existed with wider permissions, before it listens. Then it sets the socket to 0600.

Each connection's peer is read with the platform's own call, behind build tags, because `check (linux)` is a required check that nobody can bypass, and Linux has different calls. On macOS that is `LOCAL_PEERCRED` with `unix.GetsockoptXucred` for the user, and `LOCAL_PEERPID` for the process. On Linux it is `SO_PEERCRED` with `unix.GetsockoptUcred`, which carries both. A connection from another user is closed. Both files are built and tested on their own platform in continuous integration.

Following question 9's recommendation, a connection from the adapter or any process descended from it is closed too. The service walks the peer's parent chain, through `sysctl` on macOS and `/proc` on Linux, and refuses it if the adapter's process appears. Following Cami's decision on question 10, it also refuses a peer whose process group, read with `getpgid` on the peer's process identifier, is an adapter's process group. That keeps a command Claude runs, a hook, or a background job left running after its shell exits, from answering Cami's permission requests through the socket. A non-interactive shell leaves its background jobs in its own process group, so only a process that calls `setsid` or `setpgid` itself still gets past the check. Whether Claude's sandbox lets its commands reach the socket at all is unconfirmed.

macOS limits a socket path to 104 bytes including the final zero byte, so 103 usable, while Linux allows 107. The service checks the length itself, against 103 on both platforms, so the limit is the same everywhere and tested on both. Cami's path is about 65 bytes. A temporary folder from `t.TempDir()` can be longer than the limit, so the end-to-end tests make a short `HOME` under `/tmp`.

### One service at a time

At start, the service opens `serve.lock` in its folder and takes an exclusive `flock` without waiting. If another service holds it, the new one exits with "Another Chorale service is already running." Once it holds the lock, no other service can be running, so any `serve.sock` left behind is stale, and the service removes it and listens. The lock is taken before the socket is touched, so two services starting at once can't both remove and recreate it. The kernel releases the lock when the process ends, however it ends.

### The client API

The plan says the service exposes its own JSON-RPC API over WebSocket, and that the terminal app connects over a local Unix socket. So the transport is WebSocket, carried on the Unix socket: an HTTP server on the socket upgrades `/v1` to a WebSocket. The phone, later, reaches the same API over HTTPS through Tailscale Serve, with no change to the messages. The library is `github.com/coder/websocket`, pinned at v1.8.15. It is small, has no dependencies of its own, and its client can dial through a Unix socket with a custom dialer.

The alternative, JSON-RPC written straight onto the socket one line per message, would have meant a second framing later for the phone.

Each message is one JSON-RPC 2.0 object in one WebSocket text message. The methods, their parameters and results, the events and their fields, and the error codes are in the `service-api` spec's Purpose, so they stay in `openspec/specs/` after this change is archived.

JSON-RPC dispatch validates parameter presence, types and ranges before running method-specific lookups. `session.subscribe` decodes `after` as `*int64` so missing `after` is distinguished from `after: 0` and fails with -32602, and negative `after` fails with -32602 as well. `session.list` returns `sessions` ordered newest first by creation time (with ties broken by session identifier), serialized as `[]` rather than `null` when empty. `approvals.list` returns `approvals` ordered oldest first, serialized as `[]` rather than `null` when empty.

The library's read limit defaults to 32,768 bytes on both sides, so both are set. The service reads up to 4 MiB. A prompt's text may be up to 1 MiB, and a longer one is refused with -32009. That covers a 10,000-line prompt, about 500 KB, with room to spare. The Go client reads up to 8 MiB, because the prompt event it receives carries the whole prompt, and JSON escaping can make that several times longer than the text.

### Events and their numbers

Each session numbers its own events from 1. Appending an event, writing it to the transcript, and handing it to subscribers all happen under the session's lock, in that order, so the numbers are the order.

A `tool_call` update in ACP may leave out the title or the kind, such as an update that only changes the status. The service keeps the last title and kind it saw for each tool call and fills them in, defaulting `toolKind` to `"other"` if no kind was ever given, so every event can be read on its own.

ACP session updates that no event kind covers, such as the list of slash commands or the current mode, are left out of the events in this change, and counted in the service log. The session screen change adds any it needs.

### The state of a session

A session is "starting" until the adapter is ready, then "ready". A prompt makes it "working". While any permission request waits, it is "waiting for approval", and when the last one is answered it is "working" again, with a state event each time, unless the turn is being cancelled or the session is stopping. The end of a turn makes it "ready". A failure makes it "failed", and a stop makes it "stopped". Both are final, so no late startup step, prompt completion or transport error can overwrite them or emit `turn_end` after them.

A prompt is accepted only when the session is ready. A cancel is accepted when it is working or waiting for approval. A stop is accepted in any state except stopped and failed. Each refusal is error -32002, naming the state.

### Replay with no gap and no repeat

Every frame sent to a client, both JSON-RPC responses and `session.event` notifications, passes through that client's single outgoing queue, drained by a single writer goroutine, so `github.com/coder/websocket` never sees concurrent writes.

`session.subscribe` takes the session's lock, replaces any earlier subscription for that client, queues its `{}` response onto the client's queue, then queues every event after `after` onto that queue, and releases the lock. An event appended after that goes to the client's queue in the normal way. Because queuing the response, queuing the replay events and registering the subscriber happen under the same lock as appending, no event can fall between them, and none can be queued twice. Subscribing again starts from the new number after the `{}` response.

`session.unsubscribe` takes the session's lock, removes the client from the session's subscribers so no further events for that session can be queued, releases the lock, and queues its `{}` response onto the same FIFO outgoing queue. Any event queued before the lock was taken is sent before that response, and zero events for that session can follow it.

A session never waits for a client: adding a frame to a subscriber's queue never blocks on the socket. If a client's queue passes 10,000 live events, because the client has stopped reading, the service closes that connection. Replayed events don't count against the limit, because a long session can hold far more than 10,000 events, and subscribing from 0 must send all of them. The client reconnects and replays from its last number, so it loses nothing.

A live session keeps its events in memory. A session from an earlier run is listed from its transcript's header and last state, and its events are read from the file only when a client subscribes to it, so the service's memory doesn't grow with every transcript ever kept.

### Prompts, errors, cancelling and stopping

A prompt goes to the adapter with `session/prompt`. When that call ends normally while the session is active, its stop reason becomes the turn-end reason in words: "end_turn" becomes "finished", "max_tokens" becomes "hit the token limit", "max_turn_requests" becomes "hit the turn limit", "refusal" becomes "refused", and "cancelled" stays "cancelled". When it ends with a JSON-RPC error returned by a live adapter while the session is active, such as a usage limit or an expired login, the turn ends with the reason "error" and the adapter's message, and the session returns to ready. It doesn't fail, because the next prompt may work.

If the adapter crashes or `session.stop` runs while `session/prompt` is in flight, `conn.Prompt()` can return a transport error such as `io.EOF`, a closed pipe or context cancellation concurrently with `cmd.Wait()`. Transport errors from `conn.Prompt()` and any completion arriving after stopping has begun or after a final state never emit `turn_end` with reason `"error"` or transition to `"ready"`. Instead, the exit watcher (for an unexpected exit) or `session.stop` withdraws any waiting permission requests (`permission_withdrawn`) and writes the single final `"failed"` or `"stopped"` state. After an unexpected exit, the exit watcher also stops what is left of the adapter's process group, SIGTERM and then SIGKILL after 5 seconds, so commands Claude started don't keep running after Claude Code has gone. Cami chose this after the build found the gap.

`session.cancel`, `approvals.answer` and incoming permission requests coordinate under the session's lock. If `session.cancel` arrives while already cancelling, it returns `{}` without sending another `session/cancel`. Otherwise it sets the cancelling flag, releases the lock and sends `session/cancel`. It then takes the lock again and resolves every waiting request with ACP's cancelled outcome (`permission_cancelled`), keeping the session's state as "waiting for approval" until they are gone, without emitting a transient "working" state. This is the order ACP gives, `session/cancel` first and then the pending answers, so the agent knows the turn is cancelled before it reads the answer. Answering first would let it finish the turn as if nothing had happened.

Any concurrent `approvals.answer` arriving once the cancelling flag is set fails with -32006. A permission request arriving before `session/prompt` returns sees the cancelling flag and is answered with the cancelled outcome at once (`permission_cancelled`), so the turn can't hang waiting for an answer nobody will give. When `session/prompt` returns, the cancelling flag clears, `turn_end` is appended and the session becomes "ready".

When `session.stop` arrives in an active state (including "starting"), it takes the session's lock. If another `session.stop` has already set the internal stopping flag, it waits for that stop to finish and then fails with -32002 naming "stopped". Otherwise it sets the stopping flag, cancels the session's context (aborting any in-progress startup checks or ACP startup calls so they can never overwrite "stopped" with "ready" or "failed"), resolves any waiting permission requests (`permission_withdrawn`) and releases the lock.

Outside the lock, `session.stop` stops the adapter's process group if started (`SIGTERM`, up to 5 seconds, then `SIGKILL`), then takes the lock again to append the `"stopped"` state event and returns `{}`. While the stopping flag is set, `session.prompt` and `session.cancel` fail with -32002 naming the session's current state.

### Permission requests

The ACP library calls the client's permission method and waits for its return value. The service's implementation creates a pending request with its own identifier, appends a `permission_request` event, and waits on a channel for the answer. It uses no timer. The answer arrives from `approvals.answer`, which checks that the request exists and is still waiting, and that the option is one of its own, then sends the option on the channel and appends `permission_answered`. This is the same shape as Petal's permission flow, a request carrying a reply channel.

When the adapter exits or the session is stopped, each waiting request is resolved with the cancelled outcome so the waiting goroutine ends, and `permission_withdrawn` is appended.

### Supervising the adapter

The adapter starts in a new process group, with `Setpgid`, so stopping it reaches every process it started, such as the Claude CLI and the commands Claude runs. Stopping sends SIGTERM to the group, waits up to 5 seconds, then sends SIGKILL to the group. Petal's `internal/processgroup` takes the same approach. Chorale writes its own, a few lines, rather than copying it.

A goroutine waits on the adapter's exit. If the exit wasn't asked for, the session fails with the exit code or signal in the message.

Once the session is ready, the goroutine that started it waits for the ACP connection to close. When it closes, the goroutine waits up to a second for the adapter to exit, and leaves the final state to the exit watcher if it does, or to a stop already under way. Otherwise the session fails with "Chorale lost its connection to Claude Code." and the adapter's process group is stopped. So an adapter that closes its output and exits more than a second later fails with that message, not with its exit code. The adapter's standard error goes line by line into the service log, prefixed with the session identifier. Its standard output carries ACP and nothing else.

The process group's identifier is recorded in the service log when the adapter starts. If the service itself is killed, the adapter may outlive it. Whether it does, and whether the next start should stop it, is unconfirmed; this change only logs the identifier, so a person can find and stop the group.

The start timeout is 30 seconds from starting the process to the end of the starting `session/set_mode`. The Claude CLI's first start on a cold disk can take several seconds, so this leaves a wide margin and still fails well within a minute.

### Transcripts

Each session's transcript is `sessions/<session>/transcript.jsonl` in the service's folder. The folder is 0700 and the file 0600. The first line is the header: the session's identifier, its project folder and the time it was created. Every later line is one event, exactly as clients receive it. Each event is written with one write call before any subscriber gets it. The file is synced to disk after each `state` and `turn_end` event, rather than after every chunk, which would cost a disk sync per word of a reply.

If a write fails, such as on a full disk, the event isn't sent to clients. The session fails with a message saying the transcript couldn't be written, and its adapter is stopped, because a session whose record is incomplete shouldn't carry on. The failure message itself goes to clients and the log even though it can't be written to the file.

At start, the service reads each transcript's header and last state. A session whose last state is "stopped" or "failed" is listed with that state. Otherwise the service cuts the file back to the end of its last complete line, appends a "stopped" state with the message "The service restarted.", and lists the session as stopped. Cutting first means the appended line never joins a partial one, so a second restart reads the same file and appends nothing.

Transcripts are never deleted by Chorale in this change. See question 5.

### The launch agent

Both `chorale service install` (without `--print`) and `chorale service uninstall` act on the account they run as, and both refuse to run with status 1 when `HOME` isn't that account's home folder read from the user database. That means a test, which always uses a temporary `HOME`, can't reach the steps that write or remove the launch agent or run `launchctl`. `launchctl` is also run through a small runner that unit tests replace, so the commands it would run are checked without running them.

Following question 8's recommendation, `install` first copies what the service runs into the service's folder: the `chorale` binary (resolved from `os.Executable()` and written via a temporary file in `bin/`) to `bin/chorale`, and the adapter into `adapters/claude-agent-acp/`. The launch agent runs those copies. Cami's repo is on an external drive, which may not be mounted when she logs in, and a launch agent reading a removable volume may need a privacy permission, which is unconfirmed. Running copies also means a `git checkout` in the repo can't change what the service runs.

When `--adapter` ends with `node_modules/.bin/<name>`, its adapter root folder is the parent of `node_modules` three levels up, and the copied adapter path is `~/Library/Application Support/Chorale/adapters/claude-agent-acp/node_modules/.bin/<name>`.

`install` walks that root folder with `filepath.WalkDir` without following symbolic links and stages the copy into a temporary sibling directory under `adapters/`. It creates directories with permissions 0700, copies regular files with their mode bits, and recreates relative symbolic links whose resolved target stays inside the adapter root using `os.Symlink` with the original relative link target (so `node_modules/.bin/claude-agent-acp`'s link into `node_modules` stays intact). It refuses any absolute symbolic link or symbolic link pointing outside the adapter root.

Once the staging copy succeeds, `install` replaces `adapters/claude-agent-acp/`, so running `install` again removes stale files without breaking an earlier copy on failure. When `--adapter` does not end with `node_modules/.bin/<name>` (such as a standalone executable like `/opt/a/claude-agent-acp`), `install` copies that single executable (following a symlink if `--adapter` itself is one) via a temporary file into `adapters/claude-agent-acp/<basename>`, and the copied adapter path is `~/Library/Application Support/Chorale/adapters/claude-agent-acp/<basename>`. Because both path forms follow this rule from the `--adapter` string alone, `--print` computes the exact copied path without reading disk.

The launch agent's label is `com.github.ithinkicam.chorale`, after the repository, because Chorale has no domain of its own. Its property list has:

1. `ProgramArguments`, which is the copied binary `bin/chorale`, then `serve`, then `--adapter` with the copied adapter's path and `--claude` with the absolute path given.
2. `EnvironmentVariables`, with `PATH` and `LANG`. `PATH` is built, not copied from the shell, so `cmux`'s wrapper folder never ends up in it, and uses real absolute paths rather than `~`, because `launchd` does not expand `~`. `install` looks up `node` with `exec.LookPath("node")`; without `--print`, a missing `node` fails with status 1, while `--print` omits the `node` folder when `node` isn't on `PATH` so `--print` stays pure and exits 0. When found, `filepath.Dir(nodePath)` comes first in `PATH`, followed by `filepath.Join(home, ".local", "bin")`, `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`, `/bin`, `/usr/sbin` and `/sbin`, with duplicate entries removed. `LANG` is the shell's, or "en_US.UTF-8" if it has none, so Claude's commands don't run in the C locale.
3. `RunAtLoad` set to true, and `KeepAlive` with `SuccessfulExit` false, so `launchd` restarts the service only when it fails. A service stopped cleanly stays stopped.
4. `StandardOutPath` and `StandardErrorPath`, both set to `~/Library/Logs/Chorale/serve.log` under `home`.
5. `ProcessType` set to `Standard`. The `Background` class suits a service that mostly waits, but macOS can throttle it, and the adapter and the commands Claude runs do real work.

`install` ensures `~/Library/Logs/Chorale` exists with permissions 0700 and pre-creates `serve.log` with permissions 0600, writes the property list file, runs `launchctl bootout` for the label if it is already loaded, then `launchctl bootstrap gui/<uid>` with the file. `uninstall` runs `launchctl bootout gui/<uid>/com.github.ithinkicam.chorale` and removes the property list file, and leaves the copies and transcripts in place. `--print` builds the property list for the paths `install` would use under `HOME` and prints it, and copies, writes and runs nothing. The property list is built by a pure function and checked by a golden file.

The plan lists the launch agent as a step that needs Cami's go-ahead, so the code ships with this change, and installing it is hers. The service runs as a launch agent in her login session, never from ssh, which matters on plex-server later, for the reasons the plan gives.

### The service log

The service writes its own log lines, and the adapter's standard error, to `~/Library/Logs/Chorale/serve.log` under `HOME`. After checking the socket path length and taking `serve.lock`, `chorale serve` creates `~/Library/Logs/Chorale` if missing, sets its permissions to 0700 whether or not it existed, and opens `serve.log` for append with permissions 0600 (also setting its permissions to 0600 if it already existed). `install` creates that folder with 0700 and pre-creates `serve.log` with 0600 before loading the launch agent, so `launchd` opening `StandardOutPath` and `StandardErrorPath` on `serve.log` never creates it with wider permissions.

Routine log lines go only to `serve.log`, not to standard error, so lines are never written twice under `launchd`, while pre-lock startup errors and Go runtime panics still reach standard error. The service's own lines never hold prompt text, reply text or an environment. They hold start and stop, each connection's peer process, refused adapter-tree connections, each state change, adapter exits, ACP errors, and the count of updates left out of the events. The adapter's standard error is copied as it is, so the log can hold whatever the adapter writes there, and the transcript is the record of what was said.

### The fake agent and the fake `claude`

`internal/fakeagent` is an ACP agent built with the same library, driven by a script. The script is a JSON file whose path is the fake agent's only argument, given through `--adapter-arg`. Arguments are used rather than an environment variable so the script path stays outside the environment under test.

A script lists what to do at each step. The fake agent can answer or ignore `initialize`, answer `session/new` or `session/set_mode` with an error, and, for each prompt, send reply chunks, thoughts, tool calls and their updates, and plans. It can ask permission with given options and wait, answer a prompt with an error, start a child process that ignores SIGTERM, start a child that connects to the service's socket and answers a request, write to its standard error, pause, exit with a given code, or end the turn with a given stop reason.

The fake agent writes what it saw to a record folder named in the script: its environment, its working folder, its process identifier and its children's, and every ACP message it received, one per line. Tests read the record, so they check what really crossed the pipe.

The fake `claude` is a small Go program in `internal/fakeclaude`, built once per test run like the fake agent, and copied into each test's own temporary folder. It reads the version and the `auth status` JSON to report from a file in that folder, which the test writes, and records its own environment there. It is a compiled program rather than a shell script, because a shell adds variables of its own, such as `PWD`, `SHLVL` and `_`, which would alter the recorded environment and mask what the service actually passed through. Each test has its own copy and its own files, so tests running in parallel can't overwrite each other, and nothing is written into the repository.

### Code from Petal

Petal is MIT licensed. This change follows the shape of its process group handling and its permission flow, without copying code. If a later change copies Petal's code, that file keeps Petal's copyright and licence notice at the top, and the commit says which file it came from.

## Risks / Trade-offs

**The login check reads a format that isn't documented.** If a Claude Code release renames `authMethod` or its values, every session would fail until the parser is updated. That fails safe, and the message names what was found.

**`env` blocks in settings aren't caught by the login check.** Neither a project's `.claude/settings.json` or `.claude/settings.local.json` `env` block nor Cami's `~/.claude/settings.json` `env` block changed what `auth status` reported in testing. The trusted-folder check covers untrusted projects so their settings never run, while `~/.claude/settings.json` and trusted project settings are under Cami's own control.

**A process can detach itself out of the adapter's tree** and then answer a permission request through the socket. Whether Claude's commands can reach the socket at all depends on her sandbox settings, which is unconfirmed.

**The adapter changes fast.** It released 0.114.0 on 2026-12-01, its minor versions can break, and it bundles the Claude Agent SDK, which changes too. Mitigation: an exact pin, the by-hand smoke test on every upgrade, no Dependabot entry until the hold-back is in place, and question 4.

**The Go ACP library is pre-1.0.** Mitigation: an exact pin, one package, and interface assertions on every optional interface the client implements, as the library's README advises, so a changed method fails the build rather than turning into "method not found".

**A client can't tell a permission request is waiting unless it is connected.** With no client connected, a request waits with no time limit, and nothing makes a sound. That is right for this change, which has no screen. The third change adds the prompt on screen with its sound, and the phone adds notifications in milestone 6.

**`launchd` restarts a service that fails at start in a loop.** The adapter runs only when a session starts, so a wrong adapter path doesn't stop the service starting. Only a broken service folder would, and `launchd` throttles restarts to one every 10 seconds by default.

**No automatic restart of a crashed adapter.** Cami has to start a new session after a crash. That is deliberate: a restarted adapter would begin a fresh Claude session with no memory of the old one, and doing that silently would be more confusing than saying it stopped.

## Migration Plan

Nothing changes for an existing user. `chorale` with no command behaves as before. The service runs only when started by hand or by the launch agent, which Cami installs herself. Rolling back is `chorale service uninstall`, then removing `~/Library/Application Support/Chorale` if she wants the copies and transcripts gone.

## Cami's decisions

Cami approved the change and answered the first nine questions below. She answered questions 10 to 12 after the code review, and question 13 after the fourth review. The specs, design and tasks follow her choices, and the original options remain here for the record.

**1. How much of the environment Claude Code gets.** The plan says to remove `ANTHROPIC_API_KEY` and `OPENAI_API_KEY`. Claude Code also moves off her subscription with `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_PROFILE`, the cloud provider switches, and others its documentation lists, and the list grows.

1. The first option removes only the two the plan names.
2. The second removes a longer named list, kept up to date by hand.
3. The third passes only a short allowed list and drops everything else. This was the lead's recommendation. Its cost is that Claude's own commands lose what the list drops: `SSH_AUTH_SOCK`, so `git` over SSH can't reach her key agent; `GH_TOKEN` and `GITHUB_TOKEN`; `TERM` and `EDITOR`; `CLAUDE_CONFIG_DIR`; `NODE_EXTRA_CA_CERTS`; proxy settings; and tool settings such as `GOPATH`. A variable she needs can be added to the list later.

**Decision:** Cami chose the second option, removing a named list of variables that can move Claude Code off her subscription and keeping the list up to date by hand. The list starts with `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_PROFILE`, `OPENAI_API_KEY`, and the cloud provider switches Claude Code's documentation lists (`CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`, `CLAUDE_CODE_USE_FOUNDRY`, `CLAUDE_CODE_USE_MANTLE`, `CLAUDE_CODE_USE_ANTHROPIC_AWS`, `CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD` and `CLAUDE_CODE_USE_GATEWAY`). The login check from question 2 is the second guard for anything the list misses.

**2. Checking the login before each session.** Settings files can move Claude Code off her subscription through an `apiKeyHelper` (which `auth status` reports) or an `env` block (which `auth status` didn't report in testing, and which the trusted-folder check covers for untrusted projects), neither of which an environment list can reach.

1. The first option relies on the allow-list and the smoke test alone.
2. The second runs `claude auth status` before each session, in the project folder and with the adapter's environment, and refuses anything that isn't a claude.ai subscription. This is recommended, and what the specs say. Its output format isn't documented, so a Claude Code release could break it, though it would break by refusing sessions, not by letting one through.

**Decision:** Cami chose the second option, the recommended one.

**3. When the launch agent is installed.** The plan lists it as a step that needs her go-ahead.

1. The first option ships `chorale service install`, and Cami runs it when she is ready. Until then, `chorale serve` runs by hand in a terminal tab. This is recommended.
2. The second installs it as part of finishing this change.
3. The third leaves `launchd` out until the session screen change, when there is something to use the service for.

**Decision:** Cami chose the first option, the recommended one.

**4. Holding the adapter and the ACP library back from auto-merge.** Both are below version 1, so their minor updates can break, and Dependabot's auto-merge takes minor updates to Go modules and npm on its own.

1. The first option adds `@agentclientprotocol/claude-agent-acp` and `github.com/coder/acp-go-sdk` to the held-back list in the auto-merge workflow, and adds the ACP library to the Go group's `exclude-patterns` in `.github/dependabot.yml`, so its updates don't hold up the rest of the group. This is recommended, as a small tooling change of its own, and the adapter's Dependabot entry waits for it.
2. The second leaves them on auto-merge and relies on the tests. The fake agent can't catch a change in the real adapter.

**Decision:** Cami chose the first option, the recommended one.

**5. Keeping transcripts.** Transcripts hold her prompts, Claude's replies and the titles of commands it ran, in plain text, readable only by her account. Claude Code keeps its own session files the same way.

1. The first option keeps them until she deletes them. This is recommended for this change. Milestone 3, which adds transcript search, can add a way to clear old ones.
2. The second deletes them after a fixed number of days.

**Decision:** Cami chose the first option, the recommended one.

**6. The mode a session starts in.** With no mode named, the adapter starts in the `defaultMode` from Claude Code's settings, which a project's own settings can set, and otherwise in "auto" where that mode is available. The Claude review reports that Claude Code in her terminal, from version 2.1.283, also starts in "auto" when nothing is set, which is unconfirmed. ACP version 1 can name a starting mode only through one `session/set_mode` after the session is created.

1. The first option sends nothing and lets the settings decide. A project could then start sessions in a mode that asks for less.
2. The second sets "default" at the start of every session, so Claude Code asks before every tool that changes anything, and every such request reaches her through Chorale. This was the lead's recommendation for milestone 1. It is the one mode change the service ever sends, made before the session is ready. It asks more often than her terminal does.
3. The third sets "auto" at the start, to match her terminal, so Claude Code's own classifier approves what it judges safe.

**Decision:** Cami chose the third option, setting "auto" with one `session/set_mode` before the session is ready and sending no other mode change.

**7. Folders Claude Code hasn't trusted.** A session started through the Agent SDK skips Claude Code's trust dialog, so in an untrusted folder the project's hooks, `env` block, `apiKeyHelper` and MCP servers would run at once.

1. The first option refuses a session in a folder Claude Code hasn't trusted, read from `~/.claude.json`. She trusts a folder by opening Claude Code there once. This is recommended, and what the specs say.
2. The second loads only her user settings and ignores the project's, if the adapter allows it, which is unconfirmed.
3. The third accepts the risk.

**Decision:** Cami chose the first option, the recommended one.

**8. Where the installed service runs from.** The repo is on her external drive, which may not be mounted when she logs in, and a launch agent reading a removable volume may need a privacy permission.

1. The first option has `install` copy the binary and the adapter into `~/Library/Application Support/Chorale/`, and the launch agent runs the copies. This is recommended, and what the specs say. Running `install` again updates them.
2. The second runs them from the repo, which breaks when the drive isn't mounted and changes with every `git checkout`.

**Decision:** Cami chose the first option, the recommended one.

**9. Other programs answering permission requests.** Any process running as her could connect to the socket and answer a permission request, including a command Claude itself runs.

1. The first option refuses a connection from the adapter or any process descended from it. This is recommended, and what the specs say. A process that detaches itself escapes the check.
2. The second accepts any process running as her.

**Decision:** Cami chose the first option, the recommended one.

**10. The peer's process group.** The code review found that a command Claude runs in the background, such as `nohup some-client &`, is handed to `launchd` once its shell exits, and so passes the check on the adapter's process tree.

**Decision:** Cami chose to refuse a peer whose process group is the adapter's process group too. Only a process that calls `setsid` or `setpgid` itself still gets past, and the design says so.

**11. A time limit on the checks before a session.** The code review found that `claude --version` and `claude auth status --json` had no time limit, so a check that hung would leave the session in "starting" with no message.

**Decision:** Cami chose a limit of 15 seconds for each. The session fails with a message in words naming the check.

**12. Claude Code's config folder.** The code review found that the trusted-folder check always read `.claude.json` under `HOME`, though Claude Code reads it from `CLAUDE_CONFIG_DIR` when that is set, and that the session ran in the folder as given rather than the one the check resolved.

**Decision:** Cami chose to read `.claude.json` from `CLAUDE_CONFIG_DIR` when the service's environment sets it, and to use the resolved folder for the login check, the adapter's working folder and `session/new`.

**13. A lost connection to a running adapter.** The fourth code review's testing found that the ACP library queues at most 1,024 notifications from the adapter, and closes the connection when an adapter sends faster than the service handles them. The adapter keeps running, so no exit comes, and the session would stay "working" for good.

**Decision:** Cami chose to treat it like an unexpected exit. The session fails with the message "Chorale lost its connection to Claude Code.", waiting requests are withdrawn, and the adapter's process group is stopped with SIGTERM, then SIGKILL after 5 seconds. When the adapter exits as its connection closes, or a stop is under way, that path writes the final state instead.

## Test strategy

The service is tested at two layers from `docs/testing.md`, with no real Claude session.

Unit tests, layer 1, cover the pure parts and isolated components:

1. Building the adapter environment, checking that every named billing and cloud-provider variable is removed, ordinary variables such as `SSH_AUTH_SOCK` pass through unchanged, and service-added variables are set.
2. Parsing `claude --version` and comparing versions, and parsing `claude auth status --json`, including non-zero exit codes when JSON is printed.
3. The trusted-folder rule against `.claude.json` files in a temporary folder, covering parent inheritance, `.git` folders and `.git` worktree files, and symbolic links.
4. The session state machine and race rules for overlapping `session/prompt`, `session.cancel`, `session.stop` and unexpected adapter exits.
5. Mapping ACP updates and stop reasons to events, and `internal/acpclient` tested against the fake agent over in-memory pipes with real library framing.
6. The event log's numbering, replay under concurrent appends, single-queue FIFO ordering for `session.subscribe` and `session.unsubscribe` with the race detector, and closing an overflowing client queue.
7. The transcript writer, a failed write failing the session, and reading back and cutting a partial last line.
8. JSON-RPC parameter validation and empty-array serialization in `internal/api`.
9. The socket path length, platform peer checks behind build tags, descent checks with fake process tables, and `flock` lock contention.
10. Copying the adapter folder with relative symbolic links, expanding `PATH` without `~`, building the launch agent property list against a golden file, and checking `launchctl` calls through a replaced runner.

End-to-end tests, layer 5, live in `e2e/` and run with `make e2e`. Each builds `chorale` and the fake agent fresh, makes a short temporary `HOME` under `/tmp` with a `.claude.json` that trusts its project folders, starts `chorale serve` with the fake agent and the fake `claude`, and talks to it through `internal/api`'s client. They read the fake agent's record folder, the fake `claude`'s recorded environment, the transcript files, the service log, the folder's and the socket's permissions, exit codes and standard error.

By requirement:

1. Every requirement in the `session-service` spec, apart from the two checked by hand, is covered by end-to-end tests named after its scenarios, with unit tests underneath.
2. Every requirement in the `service-api` spec is covered by end-to-end tests through the Go client. "Another path is refused" and "A message that is too big" use a raw WebSocket client, because the Go client never makes those requests.
3. Installing the launch agent, and a real Claude Code session, are checked by hand, as the specs say, because they need Cami's login session and her Claude login.

The waits in these tests, such as "within 10 seconds", are upper bounds: each test polls for the condition and fails only when the bound passes. Most tests finish in under a second. Five take longer by design. "The adapter never answers" waits for the 30-second start timeout. "A permission request waits and is answered" waits 3 seconds to show nothing answers by itself. "The adapter exits unexpectedly" waits 5 seconds to show nothing restarts. "Stopping a session stops its child processes" and "SIGTERM stops the adapter and removes the socket" each wait for the 5-second SIGKILL grace period.

## What was checked, and what wasn't

Checked against the sources:

1. `@agentclientprotocol/claude-agent-acp` 0.114.0 is on npm, Apache-2.0, needs Node 22 or later, and has no install script. Its README says `CLAUDE_CODE_EXECUTABLE` names the CLI to use, that it must be 2.1.328 or later, and that `CLAUDE_AGENT_ACP_PROTOCOL=v1` limits it to protocol version 1.
2. In the adapter's code, a version 1 session loads the user, project and local settings. Its starting mode comes from an explicit mode, then a resumed session's mode, then the settings' `defaultMode`, then "auto" where available. `session/new` passes no explicit mode, and `session/set_mode` changes the mode.
3. `github.com/coder/acp-go-sdk` is at v0.20.0, released on 2026-11-18, and implements both the client and the agent side.
4. ACP version 1's schema defines `initialize`, `authenticate`, `session/new`, `session/set_mode`, `session/prompt` and `session/cancel` from the client, `session/update` and `session/request_permission` from the agent, `ToolKind` values (`read`, `edit`, `delete`, `move`, `search`, `execute`, `think`, `fetch`, `switch_mode` and `other`) and `PermissionOptionKind` values (`allow_once`, `allow_always`, `reject_once` and `reject_always`).
5. `github.com/coder/websocket` is at v1.8.15, and its read limit defaults to 32,768 bytes.
6. Claude Code's documentation gives the order of credentials quoted above, says `ANTHROPIC_API_KEY` is used instead of a subscription "even if you are logged in", and documents that `claude auth status` exits with code 0 when logged in and code 1 when logged out.
7. `golang.org/x/sys` v0.50.0, already in `go.mod`, has `LOCAL_PEERCRED`, `LOCAL_PEERPID` and `GetsockoptXucred` for macOS, and `SO_PEERCRED` and `GetsockoptUcred` for Linux, whose `Ucred` holds the process identifier.
8. On Cami's Mac, `claude` is 2.1.334 at `~/.local/bin/claude`, `claude` on the `PATH` in `cmux` is a wrapper script, and Node is 26.13.1. `claude auth status --json` reports `loggedIn`, `authMethod` and `apiProvider`, and reports the dummy credentials as described under "The login check". `~/.claude.json` records trust under `projects`, keyed by absolute path, as `hasTrustDialogAccepted`. In this repo's worktrees `.git` is a regular file, and on macOS `/tmp` is a symbolic link to `/private/tmp`.
9. Claude Code's documentation lists the cloud provider switches `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`, `CLAUDE_CODE_USE_FOUNDRY`, `CLAUDE_CODE_USE_MANTLE`, `CLAUDE_CODE_USE_ANTHROPIC_AWS`, `CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD` and `CLAUDE_CODE_USE_GATEWAY`.
10. The smoke test with the real adapter 0.114.0 and Claude Code 2.1.334, run by Cami in a trusted scratch folder, `~/chorale-smoke`, in three runs. The login check passed, so `claude auth status` reported a claude.ai subscription. The adapter worked with client capabilities that offer nothing. Each session was ready between 0.9 and 1.2 seconds after `session.start`, far inside the 30-second limit, and "auto" was set without an error. No update burst came near the library's queue of 1,024. The adapter's other update kinds, such as `usage_update` and `available_commands_update`, were left out and counted, as designed.
11. In "auto" mode, Claude Code approved a read-only `ls` and a write to `/tmp` by itself, so neither raised a permission request. A prompt to delete a file with `rm` did. The request for `rm` offered two options, "Yes" with the kind `allow_once` and "No" with `reject_once`. The client answered "No", the session went from "waiting for approval" back to "working", Claude reported that it hadn't deleted the file, and the turn ended "finished". The file was still there. Whether a command needs approval is auto mode's choice, so a later Claude Code release may allow `rm` by itself, as it does `ls`. The smoke test's prompt then needs a command auto mode still sends for approval.
12. The launch agent, checked by hand on Cami's Mac with her go-ahead. `chorale service install` copied `chorale` and the adapter into `~/Library/Application Support/Chorale/`, and the launch agent it wrote runs only those copies. The service it started answered `service.status` and held nothing open on the repo's drive. Then the launch agent was unloaded with `launchctl bootout`, the repo's drive was unmounted with `diskutil unmount force`, because the lead's session had its working folder there, and the launch agent was loaded again with `launchctl bootstrap`. The service started from the copies and answered `service.status`. Loading it again stood in for logging out and back in, because a logout would have ended the lead's session. It doesn't test the conditions at login, such as when volumes mount. After `chorale service uninstall`, the launch agent's file was gone, it was no longer loaded, and the service no longer answered.

Unconfirmed:

1. That `claude auth status`'s fields and values are stable across Claude Code releases, and the exact exit code when signed out on Cami's 2.1.334 binary.
2. Whether a key in an untrusted project's `.claude/settings.json` or `.claude/settings.local.json` `env` block, or in user-level `~/.claude/settings.json` `env`, would be used by a session, since `auth status` didn't report a project `env` block.
3. That trust still stops at a git repository's root (including `.git` worktree files) in Claude Code 2.1.334, as it did in 2.1.321's code, and how 2.1.334 normalizes symlinked project keys in `~/.claude.json`.
4. Which permission options the adapter offers for tools other than a shell command, beyond the two the smoke test saw. ACP version 1 defines `allow_once`, `allow_always`, `reject_once` and `reject_always`, and the service passes on whatever arrives.
5. Whether stopping the adapter's process group reaches every command Claude runs, or whether Claude Code starts some in a group of their own.
6. Whether Claude's sandbox lets its commands reach the service's socket.
7. Whether a launch agent reading a removable volume needs a privacy permission.
8. Whether the adapter outlives a killed service.
9. That Claude Code in a terminal starts in "auto" from version 2.1.283 when no mode is set, as the Claude review reports.
10. The exact `node_modules/.bin/claude-agent-acp` symbolic link layout in `@agentclientprotocol/claude-agent-acp` 0.114.0 before `make adapters` runs, and exact field types on `github.com/coder/acp-go-sdk` v0.20.0 (`InitializeResponse.AgentInfo` and `NewSessionRequest.McpServers`) before `go.mod` is updated.
11. What `@agentclientprotocol/claude-agent-acp` 0.114.0 does when "auto" isn't available for the model, plan, account or settings, whether it returns a JSON-RPC error or falls back silently. Its README does not document that case. On Cami's account "auto" is available.
