# Spec Delta

## Purpose

The session service is `chorale serve`, the background process that holds Chorale's agent sessions so they keep running when the terminal app is closed. It starts and supervises a Claude Code session through its ACP adapter, keeps each session's transcript, and offers the sessions to clients over a local socket.

The service's folder is `~/Library/Application Support/Chorale`, under the `HOME` the service runs with. Its socket is `serve.sock` in that folder, and each session's transcript is `sessions/<session id>/transcript.jsonl` there. The service log is `~/Library/Logs/Chorale/serve.log`.

In these scenarios, "the fake agent" is the scripted test agent, which speaks ACP version 1 and follows a script. It records what it was given, such as its environment, its working folder and every ACP message it received, so a test can read them back. "A client" is a test program that talks to the service through the API in the `service-api` spec. Starting a session, sending a prompt and answering a permission request all happen through that API.

The adapter command, the `claude` command and the folder `HOME` points to are given to `chorale serve` when it starts. Tests point the adapter command at the fake agent and use a temporary `HOME`.

## ADDED Requirements

### Requirement: Starting the service

`chorale serve` SHALL run the service in the foreground until it is stopped. It SHALL create the service's folder if it is missing, readable and writable only by its owner, and listen on the socket there, which SHALL also be readable and writable only by its owner. It SHALL accept connections only from processes running as the same user as the service. When the socket path is longer than macOS allows, 103 bytes, the service SHALL exit with status 1 and say so, naming the path.

#### Scenario: The service listens on its socket

- **GIVEN** a temporary `HOME` with no `Library` folder in it
- **WHEN** `chorale serve` starts
- **THEN** the folder `Library/Application Support/Chorale` exists under `HOME`, with permissions 0700
- **AND** `serve.sock` in that folder is a socket with permissions 0600
- **AND** a client connecting to it gets the service's version back from `service.status`

#### Scenario: A socket path that is too long

- **GIVEN** a temporary `HOME` whose path is 120 bytes long
- **WHEN** `chorale serve` starts
- **THEN** it exits with status 1
- **AND** its standard error says the socket path is too long and names the path

### Requirement: One service at a time

Only one service SHALL run for a given service folder. When another service is already listening on the socket, `chorale serve` SHALL exit with status 1 and say "Another Chorale service is already running." When the socket file exists but nothing is listening on it, the service SHALL replace it and start.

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

### Requirement: Stopping the service

When the service receives SIGTERM or SIGINT, it SHALL stop any running session as "Stopping a session" describes, finish writing every transcript, remove its socket, and exit with status 0.

#### Scenario: SIGTERM stops the adapter and removes the socket

- **GIVEN** a running service with a session whose fake agent has started a child process
- **WHEN** the service receives SIGTERM
- **THEN** the service exits with status 0 within 10 seconds
- **AND** neither the fake agent nor its child process is still running
- **AND** `serve.sock` no longer exists
- **AND** the session's transcript ends with a state event saying "stopped"

### Requirement: Starting a session

When a client asks to start a session in a project folder, the service SHALL start the adapter with that folder as its working folder, send ACP `initialize` asking for protocol version 1, and then `session/new` with that folder. It SHALL advertise no file system or terminal capabilities to the adapter. The session's state SHALL be "starting" until `session/new` succeeds, and "ready" after.

#### Scenario: Starting a session in a project folder

- **GIVEN** a running service and a project folder that exists
- **WHEN** a client starts a session in that folder
- **THEN** the fake agent's working folder is the project folder
- **AND** the fake agent received `initialize` with protocol version 1 and no file system or terminal capabilities, then `session/new` with the project folder
- **AND** the client receives state events "starting" and then "ready"

### Requirement: The project folder must exist

The project folder SHALL be an absolute path to a folder that exists. Otherwise the request to start a session SHALL fail with an error that says why and names the folder, and no adapter SHALL be started.

#### Scenario: A folder that does not exist

- **GIVEN** a running service
- **WHEN** a client starts a session in a folder that does not exist
- **THEN** the request fails with an error that says the folder does not exist and names it
- **AND** no fake agent was started

### Requirement: One session at a time

While a session is starting, ready, working or waiting for approval, a request to start another SHALL fail with an error saying a session is already running. A stopped or failed session doesn't count.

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

The service SHALL give the adapter the absolute path of the `claude` command it was given, in `CLAUDE_CODE_EXECUTABLE`, and SHALL set `CLAUDE_AGENT_ACP_PROTOCOL` to `v1`. Before starting the adapter, the service SHALL run that `claude` command with `--version`. When the command is missing, or its version is older than 2.1.328, the session SHALL fail with a message that names the path, or the version found and the version needed, and no adapter SHALL be started.

#### Scenario: The adapter is told which Claude Code to run

- **GIVEN** a running service given a `claude` command that reports version 2.1.334
- **WHEN** a client starts a session
- **THEN** the fake agent's environment has `CLAUDE_CODE_EXECUTABLE` set to that command's absolute path
- **AND** has `CLAUDE_AGENT_ACP_PROTOCOL` set to `v1`

#### Scenario: Claude Code is too old

- **GIVEN** a running service given a `claude` command that reports version 2.1.300
- **WHEN** a client starts a session
- **THEN** the client receives a state event "failed" saying Claude Code 2.1.300 is older than the 2.1.328 the adapter needs
- **AND** no fake agent was started

#### Scenario: Claude Code is missing

- **GIVEN** a running service given a `claude` path where no file exists
- **WHEN** a client starts a session
- **THEN** the client receives a state event "failed" saying Claude Code was not found at that path
- **AND** no fake agent was started

### Requirement: The adapter gets a clean environment

The service SHALL build the adapter's environment from a fixed list of allowed variables, taken from its own environment, plus the variables it sets itself. The allowed variables are `HOME`, `USER`, `LOGNAME`, `SHELL`, `PATH`, `TMPDIR`, `LANG` and every variable starting with `LC_`. No other variable SHALL reach the adapter.

#### Scenario: Only allowed variables reach the adapter

- **GIVEN** a service started with `HOME`, `PATH`, `LANG`, `LC_CTYPE` and an unrelated variable `CHORALE_TEST_EXTRA` set
- **WHEN** a client starts a session
- **THEN** the fake agent's environment has the same `HOME`, `PATH`, `LANG` and `LC_CTYPE`
- **AND** does not have `CHORALE_TEST_EXTRA`
- **AND** every variable in it is either on the allowed list or one the service sets itself

### Requirement: Keys that switch billing never reach the adapter

`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL` and every variable starting with `CLAUDE_CODE_USE_` SHALL never reach the adapter, whatever the service's own environment holds. The service log SHALL NOT contain the value of any variable that was left out.

#### Scenario: Keys that switch billing never reach the adapter

- **GIVEN** a service started with `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL` and `CLAUDE_CODE_USE_BEDROCK` set, each to a distinct marker value
- **WHEN** a client starts a session
- **THEN** none of those five variables is in the fake agent's environment
- **AND** none of the five marker values appears anywhere in the fake agent's environment or in the service log

### Requirement: Prompts and replies

When a client sends a prompt to a ready session, the service SHALL send it to the adapter with ACP `session/prompt`, and the session's state SHALL be "working" until the prompt's turn ends. Every reply chunk, thought chunk, tool call and plan the adapter sends during the turn SHALL reach the client as an event, in the order the adapter sent it. When the turn ends, the client SHALL receive an event saying so, with the reason in words, and the state SHALL return to "ready".

#### Scenario: A prompt and its streamed reply

- **GIVEN** a ready session whose fake agent's script replies to any prompt with the text chunks "Hello", ", " and "Cami." and then ends the turn
- **WHEN** a client sends the prompt "Say hello"
- **THEN** the fake agent received `session/prompt` with the text "Say hello"
- **AND** the client receives, in order, a prompt event with "Say hello", a state event "working", reply events with "Hello", ", " and "Cami.", a turn-end event with the reason "finished", and a state event "ready"

### Requirement: A prompt needs a ready session

A prompt sent while the session is not ready SHALL fail with an error that names the session's state, and nothing SHALL be sent to the adapter.

#### Scenario: A prompt while working is refused

- **GIVEN** a session that is working on a prompt
- **WHEN** a client sends another prompt
- **THEN** the request fails with an error saying the session is working
- **AND** the fake agent received only the first prompt

### Requirement: Tool calls are reported

When the adapter reports a tool call or an update to one, the client SHALL receive an event with the tool call's identifier, its title, its kind and its status in words, such as "pending", "in progress", "completed" or "failed".

#### Scenario: A tool call and its completion

- **GIVEN** a ready session whose fake agent's script reports a tool call titled "Read go.mod" of kind "read", then updates it to completed, then ends the turn
- **WHEN** a client sends a prompt
- **THEN** the client receives a tool call event titled "Read go.mod", of kind "read", with status "pending"
- **AND** then a tool call event for the same identifier with status "completed"

### Requirement: Permission requests wait for an answer

When the adapter asks permission for a tool call, the service SHALL keep the request until a client answers it, with no time limit, and SHALL NOT answer it by itself. The session's state SHALL be "waiting for approval" while any request is unanswered. The request SHALL reach the client as an event with its own identifier, the tool call's title, and each option's identifier, name and kind, and SHALL be listed by `approvals.list` until it is answered.

#### Scenario: A permission request waits and is answered

- **GIVEN** a ready session whose fake agent's script asks permission to run "go test ./..." with the options "Allow once" and "Reject", then ends the turn
- **WHEN** a client sends a prompt
- **THEN** the client receives a permission request event naming "go test ./..." and both options
- **AND** the state is "waiting for approval"
- **AND** after 3 seconds with no answer, the request is still listed by `approvals.list` and the fake agent has had no answer
- **AND** when the client answers "Allow once", the fake agent receives the "Allow once" option, the client receives an answer event, and `approvals.list` is empty

### Requirement: Answering a permission request

When a client answers a waiting request with one of its options, the service SHALL send that option to the adapter, record the answer, and tell every client. An answer naming an option the request doesn't have, or a request that is already answered, SHALL fail with an error, and nothing SHALL be sent to the adapter.

#### Scenario: An option the request does not have

- **GIVEN** a session with a permission request waiting
- **WHEN** a client answers it with an option identifier the request does not have
- **THEN** the answer fails with an error saying the option is not one of the request's
- **AND** the request is still listed by `approvals.list`
- **AND** the fake agent has had no answer

#### Scenario: A request answered twice

- **GIVEN** a session with a permission request that a client has answered
- **WHEN** a client answers the same request again
- **THEN** the answer fails with an error saying the request was already answered
- **AND** the fake agent received exactly one answer

### Requirement: Cancelling a turn

When a client cancels a working session's turn, the service SHALL send ACP `session/cancel`, answer every waiting permission request for the session with the protocol's cancelled outcome, and tell every client those requests were cancelled. When the adapter ends the turn, the client SHALL receive a turn-end event with the reason "cancelled", and the state SHALL return to "ready". Cancelling a session that is not working SHALL fail with an error that names its state.

#### Scenario: Cancelling a turn with a request waiting

- **GIVEN** a session waiting for approval of a permission request
- **WHEN** a client cancels the turn
- **THEN** the fake agent received `session/cancel` and the cancelled outcome for the request
- **AND** the client receives an event saying the request was cancelled, a turn-end event with the reason "cancelled", and a state event "ready"
- **AND** `approvals.list` is empty

### Requirement: Supervising the adapter

The service SHALL run the adapter in a process group of its own, and send the adapter's standard error to the service log. When the adapter exits while its session is not being stopped, the session's state SHALL become "failed", with a message saying Claude Code stopped unexpectedly and giving the exit code or signal. Every waiting permission request SHALL be withdrawn and every client told. The service SHALL NOT restart the adapter by itself.

#### Scenario: The adapter exits unexpectedly

- **GIVEN** a working session whose fake agent's script exits with code 3 in the middle of a turn
- **WHEN** the fake agent exits
- **THEN** the client receives a state event "failed" saying Claude Code stopped unexpectedly with exit code 3
- **AND** no new fake agent is started within 5 seconds

### Requirement: The adapter must start in time

When the adapter doesn't answer `initialize` and `session/new` within 30 seconds, the service SHALL stop its process group, and the state SHALL become "failed" with a message saying Claude Code did not start in time.

#### Scenario: The adapter never answers

- **GIVEN** a running service whose fake agent's script never answers `initialize`
- **WHEN** a client starts a session
- **THEN** within 35 seconds the client receives a state event "failed" saying Claude Code did not start in time
- **AND** the fake agent is no longer running

### Requirement: Stopping a session

When a client stops a session, the service SHALL send SIGTERM to the adapter's whole process group, and SIGKILL to it if anything in it is still running after 5 seconds. It SHALL withdraw every waiting permission request, and the session's state SHALL become "stopped". A stopped or failed session stays in the session list, with its transcript, until the service restarts.

#### Scenario: Stopping a session stops its child processes

- **GIVEN** a ready session whose fake agent has started a child process that ignores SIGTERM
- **WHEN** a client stops the session
- **THEN** within 10 seconds neither the fake agent nor its child process is still running
- **AND** the client receives a state event "stopped"

### Requirement: Every session has a transcript

The service SHALL write every event of a session, in order, to the session's transcript file, one JSON object per line, each carrying the event's sequence number. The file and its folder SHALL be readable and writable only by their owner. Each event SHALL be written before any client is sent it.

#### Scenario: The transcript matches what the client saw

- **GIVEN** a session that has run a prompt with a streamed reply and a permission request
- **WHEN** the session's transcript is read
- **THEN** it holds the same events, with the same sequence numbers, in the same order, as the client received
- **AND** the transcript file has permissions 0600

### Requirement: Transcripts are read back after a restart

When the service starts, it SHALL read the transcripts in its folder, list each earlier session as "stopped", and serve its events for replay. A transcript whose last line is incomplete SHALL be read up to its last complete line.

#### Scenario: Transcripts survive a restart

- **GIVEN** a service that ran a session with one prompt and was then stopped with SIGTERM
- **WHEN** the service starts again with the same `HOME`
- **THEN** the session list shows the earlier session with the state "stopped"
- **AND** replaying it from the start returns the same events the transcript holds

#### Scenario: A cut-off transcript is still read

- **GIVEN** a transcript whose last line was cut off part-way
- **WHEN** the service starts
- **THEN** the session is listed as "stopped"
- **AND** replaying it returns every event up to the last complete line

### Requirement: Starting the service at login

`chorale service install` SHALL write a launch agent to `~/Library/LaunchAgents/com.github.ithinkicam.chorale.plist` and load it with `launchctl`. The launch agent runs the absolute path of the `chorale` binary with `serve` at login, restarts it only after a failed exit, sends its output to the service log, and records the adapter command, the `claude` command and `PATH` as absolute values. `chorale service uninstall` SHALL unload the launch agent and remove its file.

#### Scenario: Installing and removing the launch agent

- **Checked by hand:** installing loads a real launch agent into Cami's login session, which a test must never do.
- **GIVEN** Cami's Mac with no Chorale launch agent
- **WHEN** Cami runs `chorale service install`, then logs out and back in
- **THEN** a client reaches the service without her starting it
- **AND** after `chorale service uninstall`, the file is gone and the service no longer starts at login

### Requirement: Printing the launch agent

`chorale service install --print` SHALL print the launch agent to standard output, and write and load nothing.

#### Scenario: Printing the launch agent

- **GIVEN** a temporary `HOME`
- **WHEN** `chorale service install --print` runs
- **THEN** it exits with status 0
- **AND** its standard output is a property list with the label `com.github.ithinkicam.chorale`, program arguments starting with the absolute path of the `chorale` binary followed by `serve`, `RunAtLoad` true, and `KeepAlive` set to restart only after a failed exit
- **AND** nothing was written under `HOME`

### Requirement: A real Claude Code session works

The service SHALL run a real session through the pinned `claude-agent-acp` adapter and Cami's own `claude` login, with no API key.

#### Scenario: A smoke test against the real adapter

- **Checked by hand:** it needs Cami's Claude login, which continuous integration doesn't have.
- **GIVEN** `chorale serve` started from a shell where `ANTHROPIC_API_KEY` is set to a dummy value, with the real adapter and Cami's `claude`
- **WHEN** a small test client starts a session in a scratch folder and sends "Reply with the word ready"
- **THEN** a reply containing "ready" arrives, and the turn ends with the reason "finished"
- **AND** the session ran on her subscription: a dummy API key would have made it fail
