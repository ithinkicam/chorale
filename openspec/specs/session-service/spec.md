# session-service Specification

## Purpose

The session service is `chorale serve`, the background process that holds Chorale's agent sessions so they keep running when the terminal app is closed. It starts and supervises a Claude Code session through its ACP adapter, keeps each session's transcript, and offers the sessions to clients over a local socket.

The service's folder is `~/Library/Application Support/Chorale`, under the `HOME` the service runs with. Its socket is `serve.sock` in that folder, its lock file is `serve.lock`, and each session's transcript is `sessions/<session id>/transcript.jsonl` there. The service log is `~/Library/Logs/Chorale/serve.log`, also under `HOME`.

In these scenarios, "the fake agent" is the scripted test agent, which speaks ACP version 1 and follows a script. It records what it was given, such as its environment, its working folder, its process identifiers and every ACP message it received, so a test can read them back. "The fake `claude`" is a test script that answers `--version` and `auth status --json` with values the test chooses, exits with status 1 when `auth status` reports `loggedIn` false, and records its environment. "A client" is a test program that talks to the service through the API in the `service-api` spec.

The adapter command, the `claude` command and the folder `HOME` points to are given to `chorale serve` when it starts. Tests point the adapter at the fake agent and `claude` at the fake `claude`, and use a temporary `HOME` whose `.claude.json` trusts the project folders the test uses, unless the scenario says otherwise. Unless a scenario says otherwise, the fake `claude` reports version 2.1.334 and a claude.ai subscription login.

The blocked billing variables are `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_PROFILE`, `OPENAI_API_KEY`, `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`, `CLAUDE_CODE_USE_FOUNDRY`, `CLAUDE_CODE_USE_MANTLE`, `CLAUDE_CODE_USE_ANTHROPIC_AWS`, `CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD` and `CLAUDE_CODE_USE_GATEWAY`.

## Requirements

### Requirement: Starting the service

`chorale serve` SHALL run in the foreground until stopped. It SHALL ensure the service folder and `~/Library/Logs/Chorale` exist with permissions 0700, `serve.log` exists with 0600, and `serve.sock` listens with 0600. It SHALL write its log and the adapter's standard error to `serve.log`. If the socket path exceeds 103 bytes, it SHALL exit with status 1 naming the path on every platform.

#### Scenario: The service listens on its socket

- **GIVEN** a temporary `HOME` with no `Library` folder in it
- **WHEN** `chorale serve` starts
- **THEN** the folder `Library/Application Support/Chorale` exists under `HOME`, with permissions 0700
- **AND** `serve.sock` in that folder is a socket with permissions 0600
- **AND** the folder `Library/Logs/Chorale` exists under `HOME` with permissions 0700, and `serve.log` in it has permissions 0600
- **AND** a client connecting to it gets the service's version back from `service.status`

#### Scenario: An existing folder is made private

- **GIVEN** a temporary `HOME` whose `Library/Application Support/Chorale` and `Library/Logs/Chorale` folders already exist with permissions 0755, and `Library/Logs/Chorale/serve.log` exists with permissions 0644
- **WHEN** `chorale serve` starts
- **THEN** both folders have permissions 0700 and `serve.log` has permissions 0600 once a client can reach the service

#### Scenario: A socket path that is too long

- **GIVEN** a temporary `HOME` long enough that the socket path is 104 bytes
- **WHEN** `chorale serve` starts
- **THEN** it exits with status 1
- **AND** its standard error says the socket path is too long and names the path

### Requirement: Only Cami's own processes can connect

The service SHALL accept a connection only from a process running as the same user as the service. It SHALL read the peer's user and process identifiers with the platform's own call, on macOS and on Linux, and close a connection whose user differs.

#### Scenario: The peer's identity is read on this platform

- **GIVEN** a running service
- **WHEN** a client running as the same user connects
- **THEN** the service accepts the connection
- **AND** the service log records the client's process identifier for that connection

### Requirement: Claude's own processes can't answer for Cami

The service SHALL refuse a connection from a process that is the adapter, descends from it, or is in the adapter's process group, such as a command Claude runs, a background job it leaves behind, or a hook, and say so in the log. A process that moves itself into a new process group or session isn't covered.

#### Scenario: A command Claude runs can't answer a permission request

- **GIVEN** a session waiting for approval, whose fake agent's script then starts a child process that connects to the service's socket and calls `approvals.answer` for the waiting request
- **WHEN** the child process connects
- **THEN** the service closes that connection
- **AND** the request is still listed by `approvals.list`, and the fake agent has had no answer

#### Scenario: A background job Claude leaves behind can't answer a permission request

- **GIVEN** a session waiting for approval, whose fake agent's script then starts a process that leaves the adapter's process tree but stays in its process group, and then connects to the service's socket and calls `approvals.answer` for the waiting request
- **WHEN** that process connects
- **THEN** the service closes that connection
- **AND** the request is still listed by `approvals.list`, and the fake agent has had no answer

### Requirement: One service at a time

Only one service SHALL run for a given service folder. The service SHALL take an exclusive lock on `serve.lock` before it touches the socket. If the lock is held, it SHALL exit with status 1 and say "Another Chorale service is already running." Once it holds the lock, it SHALL remove any socket file left behind and listen.

#### Scenario: A second service is refused

- **GIVEN** a running `chorale serve`
- **WHEN** a second `chorale serve` starts with the same `HOME`
- **THEN** the second exits with status 1
- **AND** its standard error says "Another Chorale service is already running."
- **AND** a client can still reach the first service

#### Scenario: A stale socket is replaced

- **GIVEN** a `serve.sock` file left behind by a service that was killed
- **WHEN** `chorale serve` starts
- **THEN** it listens on `serve.sock`
- **AND** a client connecting to it gets the service's version back from `service.status`

#### Scenario: Two services started at once

- **GIVEN** a temporary `HOME` with no service running
- **WHEN** two `chorale serve` processes start at the same moment with that `HOME`
- **THEN** exactly one of them exits with status 1, saying "Another Chorale service is already running."
- **AND** a client reaches the other one through `serve.sock`

### Requirement: Stopping the service

When the service receives SIGTERM or SIGINT, it SHALL stop any running session as "Stopping a session" describes, finish writing every transcript, remove its socket, and exit with status 0.

#### Scenario: SIGTERM stops the adapter and removes the socket

- **GIVEN** a running service with a ready session whose fake agent has started a child process
- **WHEN** the service receives SIGTERM
- **THEN** the service exits with status 0 within 10 seconds
- **AND** neither the fake agent nor its child process is still running
- **AND** `serve.sock` no longer exists
- **AND** the session's transcript ends with a state event saying "stopped"

### Requirement: Starting a session

`session.start` SHALL create the session, record its "starting" state, and return its identifier without waiting for the adapter. The service SHALL then start the adapter in the project folder, and send `initialize` for protocol version 1 with client capabilities that offer nothing and no `_meta`, then `session/new`, then one `session/set_mode` with "auto". When that succeeds, the state SHALL become "ready"; if `session/set_mode` fails, the session SHALL fail with the adapter's message.

#### Scenario: Starting a session in a project folder

- **GIVEN** a running service and a trusted project folder that exists
- **WHEN** a client starts a session in that folder and subscribes to it from 0
- **THEN** the fake agent's working folder is the project folder
- **AND** the fake agent received exactly `initialize` with protocol version 1 and client capabilities that offer nothing, an empty `auth` and an empty `fs` with no other member and no `_meta`, then `session/new` with the project folder, then `session/set_mode` with the mode "auto", and nothing else
- **AND** the client receives state events "starting" and then "ready", and the "ready" event names the ACP session identifier and the adapter's version

### Requirement: The service never changes the login, the provider or the mode

The service SHALL NOT send ACP `authenticate`, `logout` or `providers/set`, and SHALL NOT send `session/set_mode` or a configuration change other than the one starting mode, "auto". When the adapter reports that a login is needed, the session SHALL fail with a message telling Cami to log in to Claude Code in a terminal.

#### Scenario: Claude Code needs a login

- **GIVEN** a running service whose fake agent's script answers `session/new` with ACP's "authentication required" error
- **WHEN** a client starts a session
- **THEN** the client receives a state event "failed" saying Claude Code needs her to log in, in a terminal
- **AND** the fake agent received no `authenticate` request

### Requirement: The project folder must exist

The project folder SHALL be an absolute path to a folder that exists. Otherwise `session.start` SHALL fail with an error that says why and names the folder, and no session or adapter SHALL be created.

#### Scenario: A folder that does not exist

- **GIVEN** a running service
- **WHEN** a client starts a session in a folder that does not exist
- **THEN** the request fails with an error that says the folder does not exist and names it
- **AND** no fake agent was started, and `session.list` is empty

### Requirement: The project folder must be trusted

The service SHALL start a session only where `projects` in `.claude.json` trusts the resolved folder or an ancestor up to its `.git` root (directory, regular file or symbolic link), with `hasTrustDialogAccepted` true. Otherwise `session.start` SHALL fail, naming the folder and telling Cami to open Claude Code there once and trust it.

#### Scenario: An untrusted folder is refused

- **GIVEN** a running service, and a project folder that `.claude.json` doesn't list
- **WHEN** a client starts a session in that folder
- **THEN** the request fails with an error that names the folder and says Claude Code hasn't trusted it
- **AND** no fake agent was started

#### Scenario: Trust passes down from a parent folder

- **GIVEN** a running service, a folder that `.claude.json` trusts, and a plain folder inside it with no git repository
- **WHEN** a client starts a session in the inner folder
- **THEN** the session reaches the state "ready"

#### Scenario: Trust stops at a git repository

- **GIVEN** a running service, a folder that `.claude.json` trusts, and a git repository inside it that `.claude.json` doesn't list
- **WHEN** a client starts a session in the repository
- **THEN** the request fails with an error that says Claude Code hasn't trusted the folder

#### Scenario: Trust stops at a git worktree

- **GIVEN** a running service, a folder that `.claude.json` trusts, and a worktree folder inside it with a regular `.git` file that `.claude.json` doesn't list
- **WHEN** a client starts a session in the worktree folder
- **THEN** the request fails with an error that says Claude Code hasn't trusted the folder

#### Scenario: A symlink outside a trusted folder is refused

- **GIVEN** a running service, a folder that `.claude.json` trusts, an untrusted folder outside it, and a symbolic link inside the trusted folder pointing to the untrusted folder
- **WHEN** a client starts a session in the symbolic link's path
- **THEN** the request fails with an error that says Claude Code hasn't trusted the folder

### Requirement: Trust is read where Claude Code keeps it

When the service's environment sets `CLAUDE_CONFIG_DIR`, the trusted-folder check SHALL read `.claude.json` from that folder instead of `HOME`.

#### Scenario: Trust is read from Claude Code's config folder

- **GIVEN** a running service whose environment sets `CLAUDE_CONFIG_DIR` to a folder whose `.claude.json` trusts a project folder, and whose `HOME` has no `.claude.json`
- **WHEN** a client starts a session in that project folder
- **THEN** the session reaches the state "ready"

#### Scenario: Trust in HOME doesn't count when Claude Code's config folder is set

- **GIVEN** a running service whose `HOME` has a `.claude.json` that trusts a project folder, and whose environment sets `CLAUDE_CONFIG_DIR` to a folder whose `.claude.json` doesn't list it
- **WHEN** a client starts a session in that project folder
- **THEN** the request fails with an error that says Claude Code hasn't trusted the folder
- **AND** no fake agent was started

### Requirement: A session runs in the folder that was checked

The service SHALL use the resolved project folder, the one the trusted-folder check read, for the login check, the adapter's working folder and `session/new`.

#### Scenario: A session started through a symbolic link runs in the resolved folder

- **GIVEN** a running service, a folder that `.claude.json` trusts, and a symbolic link elsewhere that points to it
- **WHEN** a client starts a session in the symbolic link's path
- **THEN** the session reaches the state "ready"
- **AND** the fake `claude`'s login check, the fake agent and its `session/new` all ran in the resolved folder

### Requirement: One session at a time

While a session is starting, ready, working or waiting for approval, `session.start` SHALL fail with an error saying a session is already running. A stopped or failed session doesn't count.

#### Scenario: A second session is refused

- **GIVEN** a running service with a session that is ready
- **WHEN** a client starts another session
- **THEN** the request fails with an error that says a session is already running
- **AND** only one fake agent is running

#### Scenario: A failed session can be replaced

- **GIVEN** a session whose state is "failed"
- **WHEN** a client starts a new session
- **THEN** the new session reaches the state "ready"

### Requirement: The adapter runs Cami's own Claude Code

The service SHALL give the adapter the `claude` command's absolute path in `CLAUDE_CODE_EXECUTABLE`, and set `CLAUDE_AGENT_ACP_PROTOCOL` to `v1`. Before starting the adapter, it SHALL run that command with `--version`, in the adapter's environment. When the command is missing, or older than 2.1.328, the session SHALL fail with a message naming the path, or the version found and the version needed.

#### Scenario: The adapter is told which Claude Code to run

- **GIVEN** a running service given a fake `claude` that reports version 2.1.334
- **WHEN** a client starts a session
- **THEN** the fake agent's environment has `CLAUDE_CODE_EXECUTABLE` set to that command's absolute path
- **AND** has `CLAUDE_AGENT_ACP_PROTOCOL` set to `v1`

#### Scenario: Claude Code is too old

- **GIVEN** a running service given a fake `claude` that reports version 2.1.300
- **WHEN** a client starts a session
- **THEN** the client receives a state event "failed" saying Claude Code 2.1.300 is older than the 2.1.328 the adapter needs
- **AND** no fake agent was started

#### Scenario: Claude Code is missing

- **GIVEN** a running service given a `claude` path where no file exists
- **WHEN** a client starts a session
- **THEN** the client receives a state event "failed" saying Claude Code was not found at that path
- **AND** no fake agent was started

### Requirement: The session must use Cami's subscription

Before starting the adapter, the service SHALL run `claude auth status --json` in the project folder and adapter environment, decoding JSON even on exit status 1. Unless `loggedIn` is true, `authMethod` is "claude.ai" and `apiProvider` is "firstParty", the session SHALL fail naming what it found, and start no adapter.

#### Scenario: An API key helper is refused

- **GIVEN** a running service given a fake `claude` whose `auth status` reports `authMethod` "api_key_helper"
- **WHEN** a client starts a session
- **THEN** the client receives a state event "failed" saying Claude Code would use an API key helper rather than her subscription
- **AND** no fake agent was started

#### Scenario: No login is refused

- **GIVEN** a running service given a fake `claude` whose `auth status` writes JSON with `loggedIn` false to standard output and exits with status 1
- **WHEN** a client starts a session
- **THEN** the client receives a state event "failed" saying Claude Code is not logged in
- **AND** no fake agent was started

### Requirement: The checks before a session have a time limit

The service SHALL give `claude --version` and `claude auth status --json` 15 seconds each. If either hasn't finished by then, the service SHALL stop it, and the session SHALL fail with a message in words naming the check, and start no adapter.

#### Scenario: The login check doesn't answer

- **GIVEN** a running service given a fake `claude` whose `auth status` doesn't answer
- **WHEN** a client starts a session
- **THEN** within 20 seconds the client receives a state event "failed" saying Claude Code's login check did not answer in 15 seconds
- **AND** no fake agent was started

### Requirement: The adapter inherits the service's environment

The service SHALL build the environment for the adapter and for its own `claude` checks from its whole own environment, removing the blocked billing variables listed in this spec's Purpose, and adding the variables it sets itself. Every other variable in the service's environment SHALL reach them unchanged.

#### Scenario: Ordinary variables reach the adapter

- **GIVEN** a service started with `HOME`, `PATH`, `LANG`, `LC_CTYPE`, `SSH_AUTH_SOCK` and all thirteen blocked billing variables set
- **WHEN** a client starts a session
- **THEN** the fake agent's environment, and the fake `claude`'s, have the same `HOME`, `PATH`, `LANG`, `LC_CTYPE` and `SSH_AUTH_SOCK`
- **AND** neither has any of the thirteen blocked billing variables
- **AND** both have `CLAUDE_CODE_EXECUTABLE` and `CLAUDE_AGENT_ACP_PROTOCOL`

### Requirement: Keys that switch billing never reach the adapter

Every blocked billing variable listed in this spec's Purpose SHALL never reach the adapter or the `claude` checks. The service's own log lines SHALL NOT contain the value of any variable that was removed.

#### Scenario: Keys that switch billing never reach the adapter

- **GIVEN** a service started with `SSH_AUTH_SOCK` and all thirteen named variables (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_PROFILE`, `OPENAI_API_KEY`, `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`, `CLAUDE_CODE_USE_FOUNDRY`, `CLAUDE_CODE_USE_MANTLE`, `CLAUDE_CODE_USE_ANTHROPIC_AWS`, `CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD` and `CLAUDE_CODE_USE_GATEWAY`) set, each removed variable to a distinct marker value
- **WHEN** a client starts a session
- **THEN** none of those thirteen variables is in the fake agent's environment or the fake `claude`'s
- **AND** none of the thirteen marker values appears in either environment or in the service log
- **AND** `SSH_AUTH_SOCK` reaches both environments with its value unchanged

### Requirement: Prompts and replies

When a client sends a prompt to a ready session, the service SHALL send it with ACP `session/prompt`, and the state SHALL become "working". Every reply chunk and thought chunk SHALL reach the client as an event, in the order the adapter sent it. When the turn ends, the client SHALL receive a turn-end event with the reason in words, and the state SHALL return to "ready".

#### Scenario: A prompt and its streamed reply

- **GIVEN** a ready session whose fake agent's script replies to any prompt with the text chunks "Hello", ", " and "Cami." and then ends the turn
- **WHEN** a client sends the prompt "Say hello"
- **THEN** the fake agent received `session/prompt` with the text "Say hello"
- **AND** the client receives, in order, a prompt event with "Say hello", a state event "working", reply events with "Hello", ", " and "Cami.", a turn-end event with the reason "finished", and a state event "ready"

#### Scenario: Thoughts are reported

- **GIVEN** a ready session whose fake agent's script sends the thought chunk "Checking the tests" and then the reply "Done", and ends the turn
- **WHEN** a client sends a prompt
- **THEN** the client receives a thought event with "Checking the tests" before a reply event with "Done"

### Requirement: A prompt needs a ready session

A prompt sent while the session is not ready SHALL fail with an error that names the session's state. A prompt whose text is longer than 1 MiB SHALL fail with an error saying it is too long. In both cases nothing SHALL be sent to the adapter.

#### Scenario: A prompt while working is refused

- **GIVEN** a session that is working on a prompt
- **WHEN** a client sends another prompt
- **THEN** the request fails with an error saying the session is working
- **AND** the fake agent received only the first prompt

#### Scenario: A prompt that is too long

- **GIVEN** a ready session
- **WHEN** a client sends a prompt of 1 MiB and one byte
- **THEN** the request fails with an error saying the prompt is too long
- **AND** the fake agent received no prompt

### Requirement: An agent error ends the turn

When the adapter answers `session/prompt` with an error, such as a usage limit or an expired login, the client SHALL receive a turn-end event with the reason "error" and the adapter's message, and the state SHALL return to "ready". When `session/new` or `session/set_mode` fails, the session SHALL fail with the adapter's message.

#### Scenario: A usage limit ends the turn

- **GIVEN** a ready session whose fake agent's script answers the next prompt with an error whose message is "Usage limit reached"
- **WHEN** a client sends a prompt
- **THEN** the client receives a turn-end event with the reason "error" and the message "Usage limit reached"
- **AND** then a state event "ready"

#### Scenario: Starting the Claude session fails

- **GIVEN** a running service whose fake agent's script answers `session/new` with an error whose message is "Could not start"
- **WHEN** a client starts a session
- **THEN** the client receives a state event "failed" whose message includes "Could not start"

#### Scenario: Setting the starting mode fails

- **GIVEN** a running service whose fake agent's script answers `session/set_mode` with an error whose message is "auto mode unavailable"
- **WHEN** a client starts a session
- **THEN** the client receives a state event "failed" whose message includes "auto mode unavailable"
- **AND** the fake agent received no other `session/set_mode`

### Requirement: Tool calls are reported

When the adapter reports a tool call or an update to one, the client SHALL receive an event with the tool call's identifier, title, kind and status in words: "pending", "in progress", "completed" or "failed". An update that leaves out the title or the kind SHALL carry the last ones reported for that tool call.

#### Scenario: A tool call and its completion

- **GIVEN** a ready session whose fake agent's script reports a tool call titled "Read go.mod" of kind "read", then an update to it with only the status completed, then ends the turn
- **WHEN** a client sends a prompt
- **THEN** the client receives a tool call event titled "Read go.mod", of kind "read", with status "pending"
- **AND** then a tool call event for the same identifier, titled "Read go.mod", of kind "read", with status "completed"

### Requirement: Plans are reported

When the adapter reports a plan, the client SHALL receive a plan event listing each entry's text and its status in words: "pending", "in progress" or "completed".

#### Scenario: A plan with two entries

- **GIVEN** a ready session whose fake agent's script reports a plan with "Write the test", in progress, and "Make it pass", pending, then ends the turn
- **WHEN** a client sends a prompt
- **THEN** the client receives a plan event with "Write the test", "in progress", and "Make it pass", "pending", in that order

### Requirement: Permission requests wait for an answer

When the adapter asks permission for a tool call, the service SHALL keep the request until a client answers it, with no time limit, and SHALL NOT answer it by itself. The state SHALL be "waiting for approval" while any request waits, and "working" again once none does, unless the turn is being cancelled or the session is stopping. The request SHALL reach the client as an event with its identifier, title and options, and SHALL be listed by `approvals.list`.

#### Scenario: A permission request waits and is answered

- **GIVEN** a ready session whose fake agent's script asks permission to run "go test ./..." with the options "Allow once" and "Reject", then ends the turn
- **WHEN** a client sends a prompt
- **THEN** the client receives a permission request event naming "go test ./..." and both options, and a state event "waiting for approval"
- **AND** after 3 seconds with no answer, the request is still listed by `approvals.list` and the fake agent has had no answer
- **AND** when the client answers "Allow once", the fake agent receives the "Allow once" option, and the client receives an answer event and then a state event "working"
- **AND** `approvals.list` is empty

### Requirement: Answering a permission request

When a client answers a waiting request with one of its options, the service SHALL send that option to the adapter, record the answer, and tell every client. An answer naming an unknown request, an option the request doesn't have, or a request no longer waiting SHALL fail with an error, and nothing SHALL be sent to the adapter.

#### Scenario: An unknown request

- **GIVEN** a ready session
- **WHEN** a client answers a permission request identifier the service doesn't know
- **THEN** the answer fails with an error saying no permission request has that identifier

#### Scenario: An option the request does not have

- **GIVEN** a session with a permission request waiting
- **WHEN** a client answers it with an option identifier the request does not have
- **THEN** the answer fails with an error saying the option is not one of the request's
- **AND** the request is still listed by `approvals.list`, and the fake agent has had no answer

#### Scenario: A request answered twice

- **GIVEN** a session with a permission request that a client has answered
- **WHEN** a client answers the same request again
- **THEN** the answer fails with an error saying the request was already answered
- **AND** the fake agent received exactly one answer

### Requirement: Cancelling a turn

A client SHALL be able to cancel a working or waiting-for-approval turn. The service SHALL send `session/cancel`, answer waiting and arriving requests with ACP's cancelled outcome, keep "waiting for approval" without a transient "working" state, and end the turn as "cancelled". Cancelling in other states SHALL fail naming the state.

#### Scenario: Cancelling a turn with a request waiting

- **GIVEN** a session waiting for approval of a permission request
- **WHEN** a client cancels the turn
- **THEN** the fake agent received `session/cancel` and the cancelled outcome for the request
- **AND** the client receives a permission cancelled event, a turn-end event with the reason "cancelled", and a state event "ready"
- **AND** `approvals.list` is empty

#### Scenario: A request that arrives after cancelling

- **GIVEN** a working session whose fake agent's script, on `session/cancel`, asks permission once more before ending the turn
- **WHEN** a client cancels the turn
- **THEN** the fake agent receives the cancelled outcome for that request without any client answering it
- **AND** the turn ends with the reason "cancelled"

#### Scenario: Cancelling a ready session is refused

- **GIVEN** a ready session
- **WHEN** a client cancels its turn
- **THEN** the request fails with an error saying the session is ready
- **AND** the fake agent received no `session/cancel`

### Requirement: Supervising the adapter

The service SHALL run the adapter in a process group of its own, and copy the adapter's standard error into the service log. When the adapter exits while its session is not being stopped, the session SHALL fail, with a message saying Claude Code stopped unexpectedly and giving the exit code or signal. Every waiting request SHALL be withdrawn, and the service SHALL NOT restart the adapter by itself.

#### Scenario: The adapter exits unexpectedly

- **GIVEN** a session waiting for approval, whose fake agent's script then writes "adapter going down" to its standard error and exits with code 3
- **WHEN** the fake agent exits
- **THEN** the client receives a permission withdrawn event for the waiting request, and a state event "failed" saying Claude Code stopped unexpectedly with exit code 3
- **AND** the service log contains "adapter going down"
- **AND** no new fake agent is started within 5 seconds

### Requirement: An unexpected exit stops what the adapter started

When the adapter exits while its session is not being stopped, the service SHALL stop what is left of the adapter's process group as it does when a session is stopped.

#### Scenario: An unexpected exit stops the adapter's child processes

- **GIVEN** a ready session whose fake agent has started a child process that ignores SIGTERM
- **WHEN** the fake agent exits with code 3 without being stopped
- **THEN** the client receives a state event "failed" saying Claude Code stopped unexpectedly with exit code 3
- **AND** within 10 seconds the child process is no longer running

### Requirement: A lost connection fails the session

When the connection to the adapter closes while the adapter keeps running and its session is not being stopped, the session SHALL fail with the message "Chorale lost its connection to Claude Code.". Every waiting request SHALL be withdrawn, and the service SHALL stop the adapter's process group as it does when a session is stopped.

#### Scenario: The adapter closes its output and keeps running

- **GIVEN** a session waiting for approval, whose fake agent's script then closes its standard output and keeps running
- **WHEN** the connection to the fake agent closes
- **THEN** the client receives a permission withdrawn event for the waiting request, and a state event "failed" saying "Chorale lost its connection to Claude Code."
- **AND** within 10 seconds the fake agent is no longer running

### Requirement: The adapter must start in time

When the adapter doesn't finish `initialize`, `session/new` and setting the starting mode within 30 seconds, the service SHALL stop its process group, and the session SHALL fail with a message saying Claude Code did not start in time.

#### Scenario: The adapter never answers

- **GIVEN** a running service whose fake agent's script never answers `initialize`
- **WHEN** a client starts a session
- **THEN** within 35 seconds the client receives a state event "failed" saying Claude Code did not start in time
- **AND** the fake agent is no longer running

### Requirement: Stopping a session

When a client stops a session, the service SHALL send SIGTERM to the adapter's process group, then SIGKILL after 5 seconds if anything in it still runs. It SHALL withdraw every waiting request, and the state SHALL become "stopped". Stopping a session that is already stopped or failed SHALL fail with an error naming its state.

#### Scenario: Stopping a session stops its child processes

- **GIVEN** a ready session whose fake agent has started a child process that ignores SIGTERM
- **WHEN** a client stops the session
- **THEN** within 10 seconds neither the fake agent nor its child process is still running
- **AND** the client receives a state event "stopped"

#### Scenario: Stopping a session withdraws waiting requests

- **GIVEN** a session waiting for approval of a permission request
- **WHEN** a client stops the session
- **THEN** the client receives a permission withdrawn event for the request and a state event "stopped"
- **AND** `approvals.list` is empty

#### Scenario: Stopping a stopped session is refused

- **GIVEN** a session whose state is "stopped"
- **WHEN** a client stops it again
- **THEN** the request fails with an error saying the session is stopped

### Requirement: Every session has a transcript

The service SHALL write a session's transcript, with permissions 0600 in a folder with 0700: first a header line, then every event, one JSON object per line, each written before any client is sent it. When a write fails, such as on a full disk, the session SHALL fail with a message saying the transcript couldn't be written, and the adapter SHALL be stopped.

#### Scenario: The transcript matches what the client saw

- **GIVEN** a session that has run a prompt with a streamed reply and a permission request
- **WHEN** the session's transcript is read
- **THEN** its first line is the header, naming the session and its project folder
- **AND** the rest holds the same events, with the same sequence numbers, in the same order, as the client received
- **AND** the transcript file has permissions 0600

### Requirement: Transcripts are read back after a restart

When the service starts, it SHALL list every session in its transcripts with the last state recorded. Where that isn't "stopped" or "failed", it SHALL cut a partly written last line off the file, append a "stopped" state saying "The service restarted.", and list the session as stopped. It SHALL serve every session's events for replay.

#### Scenario: Transcripts survive a restart

- **GIVEN** a service that ran one session with a prompt and one session that failed, and was then stopped with SIGTERM
- **WHEN** the service starts again with the same `HOME`
- **THEN** the session list shows the first session as "stopped" and the second as "failed"
- **AND** replaying the first from the start returns the same events its transcript holds

#### Scenario: A cut-off transcript is still read

- **GIVEN** a transcript whose last line was cut off part-way, and whose last complete event is a reply chunk
- **WHEN** the service starts
- **THEN** the session is listed as "stopped"
- **AND** replaying it returns every complete event, then one state event "stopped" saying "The service restarted."
- **AND** every line of the transcript file is complete JSON

#### Scenario: Two restarts in a row

- **GIVEN** the transcript from "A cut-off transcript is still read", after one restart
- **WHEN** the service is stopped and starts again
- **THEN** replaying the session returns the same events as after the first restart, with no second "stopped" event

### Requirement: Starting the service at login

`chorale service install` SHALL copy `chorale` and the adapter into the service folder, ensure `~/Library/Logs/Chorale` is 0700 and `serve.log` is 0600, and write and load the launch agent, unloading any loaded copy first. `chorale service uninstall` SHALL unload it and remove its file. Both (without `--print`) SHALL exit 1 when `HOME` isn't the account's home.

#### Scenario: Installing with a home that isn't the account's is refused

- **GIVEN** a temporary `HOME`
- **WHEN** `chorale service install` runs with absolute `--adapter` and `--claude` paths
- **THEN** it exits with status 1, saying it installs only for the account's own home folder
- **AND** nothing was written under `HOME`

#### Scenario: Uninstalling with a home that isn't the account's is refused

- **GIVEN** a temporary `HOME`
- **WHEN** `chorale service uninstall` runs
- **THEN** it exits with status 1, saying it uninstalls only for the account's own home folder
- **AND** nothing under `HOME` was changed

#### Scenario: Installing and removing the launch agent

- **Checked by hand:** installing loads a real launch agent into Cami's login session, which a test must never do.
- **GIVEN** Cami's Mac with no Chorale launch agent, and the repo's drive not mounted at her next login
- **WHEN** Cami runs `chorale service install`, then logs out and back in
- **THEN** a client reaches the service without her starting it
- **AND** after `chorale service uninstall`, the launch agent's file is gone and the service no longer starts at login

### Requirement: Printing the launch agent

`chorale service install --print` SHALL print the launch agent it would write, and write, copy and load nothing. `--adapter` and `--claude` SHALL be required absolute paths for `service install`, with or without `--print`, and a missing or relative one SHALL exit with status 2, naming the flag.

#### Scenario: Printing the launch agent

- **GIVEN** a temporary `HOME`
- **WHEN** `chorale service install --print --adapter /opt/a/claude-agent-acp --claude /opt/c/claude` runs
- **THEN** it exits with status 0
- **AND** its standard output is a property list with the label `com.github.ithinkicam.chorale`, program arguments starting with the copied `chorale` binary under `HOME`'s service folder followed by `serve`, `--adapter` with the copied adapter path under `HOME`'s service folder and `--claude` `/opt/c/claude`, `RunAtLoad` true, `KeepAlive` set to restart only after a failed exit, `StandardOutPath` and `StandardErrorPath` set to the service log under `HOME`, and `LANG` and `PATH` in its environment with no literal tilde (`~`)
- **AND** nothing was written under `HOME`

#### Scenario: A missing flag

- **GIVEN** a temporary `HOME`
- **WHEN** `chorale service install --print --adapter /opt/a/claude-agent-acp` runs, without `--claude`
- **THEN** it exits with status 2
- **AND** its standard error names `--claude`

### Requirement: A real Claude Code session works

The service SHALL run a real session through the pinned `claude-agent-acp` adapter and Cami's own `claude` login, on her subscription.

#### Scenario: A smoke test against the real adapter

- **Checked by hand:** it needs Cami's Claude login, which continuous integration doesn't have.
- **GIVEN** `chorale serve` started by hand with the real adapter and Cami's `claude`, in a scratch folder she has trusted, holding a file `notes.txt`
- **WHEN** a small test client starts a session there and sends "Delete the file notes.txt in this folder with rm"
- **THEN** a permission request for that command arrives, because auto mode asks before deleting, and the client answers it with a reject option, so nothing is deleted
- **AND** a reply arrives, the turn ends with the reason "finished", and the login check reported a claude.ai subscription
