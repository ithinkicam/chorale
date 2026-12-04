# service-api Specification

## Purpose

The service API is how clients talk to `chorale serve`: the terminal app now, and the phone later. It is the service's own small protocol, not ACP passed through, so clients never depend on an agent's adapter.

The API is JSON-RPC 2.0, carried in WebSocket text messages. A client opens a WebSocket at the path `/v1` over the service's Unix socket. Each request gets one response. A method with nothing to return answers with the empty object `{}`. Events reach the client as JSON-RPC notifications with the method `session.event`, whose parameters are the event.

The methods take these parameters and return these results:

1. `service.status` takes none. It returns `version`, the version alone, such as "0.4.0", without the word "chorale" that `chorale --version` prints before it, and `api`, which is 1.
2. `session.start` takes `folder`, an absolute path. It returns `session`, the new session's identifier.
3. `session.list` takes none. It returns `sessions`, ordered newest first by creation time (with ties broken by session identifier), each with `session`, `folder`, `state` and `lastSeq`, or an empty array when there are none.
4. `session.prompt` takes `session` and `text`.
5. `session.cancel`, `session.stop` and `session.unsubscribe` each take `session`.
6. `session.subscribe` takes `session` and `after`, a required non-negative integer sequence number to start after.
7. `approvals.list` takes none. It returns `approvals`, ordered oldest first, each with `session`, `request`, `title` and `options`, where each option has `id`, `name` and `kind`, or an empty array when none are waiting. Each option's `kind` is the ACP permission option kind, typically "allow_once", "allow_always", "reject_once" or "reject_always".
8. `approvals.answer` takes `request` and `option`.

Every event has `seq`, `session`, `time` and `kind`, and these fields for its kind:

1. A `state` event has `state`, which is "starting", "ready", "working", "waiting for approval", "stopped" or "failed", and `message` when there is one to give. A "ready" event that follows "starting" also has `acpSession` and `adapterVersion`.
2. A `prompt`, `reply` or `thought` event has `text`.
3. A `tool_call` event has `toolCall`, `title`, `toolKind` and `status`, which is "pending", "in progress", "completed" or "failed". The `toolKind` is the ACP tool kind, such as "read", "edit", "delete", "move", "search", "execute", "think", "fetch", "switch_mode" or "other", and defaults to "other" when none was given.
4. A `plan` event has `entries`, each with `text` and `status`, which is "pending", "in progress" or "completed".
5. A `permission_request` event has `request`, `toolCall`, `title` and `options`, where each option has `id`, `name` and `kind` as in `approvals.list`.
6. A `permission_answered` event has `request` and `option`. A `permission_cancelled` or `permission_withdrawn` event has `request`.
7. A `turn_end` event has `reason`, which is "finished", "cancelled", "hit the token limit", "hit the turn limit", "refused" or "error", and `message` when the reason is "error".

The service's own errors use these codes, each with a message in plain words:

1. -32001 means no session has that identifier.
2. -32002 means the session is in the wrong state for the request, and the message names the state.
3. -32003 means a session is already running.
4. -32004 means no permission request has that identifier.
5. -32005 means the option isn't one of the request's.
6. -32006 means the request was already answered, cancelled or withdrawn.
7. -32007 means the project folder isn't an absolute path to a folder that exists.
8. -32008 means Claude Code hasn't trusted the project folder.
9. -32009 means the prompt is too long.

## Requirements

### Requirement: Connecting to the service

The service SHALL accept WebSocket connections at `/v1` on its socket, and SHALL refuse any other path with HTTP status 404. `service.status` SHALL return the version and the API version, as this spec's Purpose describes.

#### Scenario: Asking for the service's status

- **GIVEN** a running service built with the version "0.0.0-test"
- **WHEN** a client connects to `/v1` and calls `service.status`
- **THEN** the result has `version` equal to "0.0.0-test"
- **AND** `api` equal to 1

#### Scenario: Another path is refused

- **GIVEN** a running service
- **WHEN** a client asks to open a WebSocket at `/v2`
- **THEN** the service answers with HTTP status 404

### Requirement: Methods

The API SHALL offer exactly the methods listed in this spec's Purpose, with the parameters and results given there, and SHALL send events with the fields given there.

#### Scenario: Listing sessions

- **GIVEN** a running service with one ready session that has had 2 events
- **WHEN** a client calls `session.list`
- **THEN** the result holds one session, with its identifier, its project folder, the state "ready" and the last sequence number 2

### Requirement: Unknown methods and bad parameters

A request for any method not listed in this spec's Purpose SHALL fail with the JSON-RPC error code -32601. A request with missing, out-of-range or wrongly typed parameters SHALL fail with -32602, and a message naming the parameter.

#### Scenario: An unknown method

- **GIVEN** a client connected to a running service
- **WHEN** it calls `session.delete`
- **THEN** the response is an error with code -32601

#### Scenario: A missing parameter

- **GIVEN** a client connected to a running service
- **WHEN** it calls `session.prompt` without a session identifier
- **THEN** the response is an error with code -32602 whose message names the `session` parameter

#### Scenario: Subscribing without a sequence number

- **GIVEN** a client connected to a running service
- **WHEN** it calls `session.subscribe` with no `after` parameter
- **THEN** the response is an error with code -32602 whose message names the `after` parameter

#### Scenario: A negative sequence number

- **GIVEN** a client connected to a running service
- **WHEN** it calls `session.subscribe` with `after` equal to -1
- **THEN** the response is an error with code -32602 whose message names the `after` parameter

### Requirement: Errors say what went wrong

An error the service returns for a reason of its own SHALL carry the code this spec's Purpose gives for that reason, and a message in plain words that a client can show as it is.

#### Scenario: An unknown session

- **GIVEN** a client connected to a running service
- **WHEN** it calls `session.prompt` with a session identifier the service doesn't know
- **THEN** the response is an error with code -32001
- **AND** its message says no session has that identifier, and names it

#### Scenario: Wrong state error code

- **GIVEN** a running service with a working session
- **WHEN** a client calls `session.prompt` on that session
- **THEN** the response is an error with code -32002
- **AND** its message names the state "working"

#### Scenario: Second session error code

- **GIVEN** a running service with a ready session
- **WHEN** a client calls `session.start` for another session
- **THEN** the response is an error with code -32003 and a message in plain words

#### Scenario: Unknown permission request error code

- **GIVEN** a running service with a ready session
- **WHEN** a client calls `approvals.answer` with a request identifier the service does not know
- **THEN** the response is an error with code -32004 and a message in plain words

#### Scenario: Unknown permission option error code

- **GIVEN** a running service with a session waiting for approval
- **WHEN** a client calls `approvals.answer` with an option identifier the request does not have
- **THEN** the response is an error with code -32005 and a message in plain words

#### Scenario: Missing project folder error code

- **GIVEN** a client connected to a running service
- **WHEN** it calls `session.start` with a folder that does not exist
- **THEN** the response is an error with code -32007 and a message in plain words

#### Scenario: Untrusted project folder error code

- **GIVEN** a client connected to a running service and an existing folder that `.claude.json` does not trust
- **WHEN** it calls `session.start` with that folder
- **THEN** the response is an error with code -32008 and a message in plain words

#### Scenario: Prompt too long error code

- **GIVEN** a running service with a ready session
- **WHEN** a client sends a prompt of 1 MiB and one byte
- **THEN** the response is an error with code -32009 and a message in plain words

### Requirement: Replay and live events

`session.subscribe` SHALL first send every event of the session after the sequence number given, in order, then every new event as it happens, with none missed and none sent twice. Subscribing from 0 SHALL send the whole session. A client SHALL receive a session's events only while subscribed to it, and subscribing again SHALL start again from the number given.

#### Scenario: Reconnecting misses nothing

- **GIVEN** a client subscribed to a session, which has received events up to sequence number 4 and then disconnected
- **AND** the session has since had events 5 to 9
- **WHEN** the client reconnects and subscribes from 4
- **THEN** it receives events 5 to 9 in order
- **AND** then receives event 10 when it happens
- **AND** receives no event twice

#### Scenario: Events that happen during replay

- **GIVEN** a session with 200 events, whose fake agent is streaming more reply chunks
- **WHEN** a client subscribes from 0
- **THEN** the sequence numbers it receives run from 1 upwards with no gap and no repeat, past 200

#### Scenario: Unsubscribing stops the events

- **GIVEN** a client subscribed to a session whose fake agent replies in 5 chunks, one every 200 milliseconds
- **WHEN** the client unsubscribes after the first chunk
- **THEN** it receives no event of that session after the response to `session.unsubscribe`

#### Scenario: Subscribing again starts again

- **GIVEN** a client subscribed to a session that has had 6 events, which it has received
- **WHEN** the client subscribes to the same session from 3
- **THEN** it receives events 4 to 6 again, in order, and then new events once each

### Requirement: Several clients at once

The service SHALL accept several clients at once. Every client subscribed to a session SHALL receive the same events in the same order. When one client answers a permission request, every subscribed client SHALL receive the `permission_answered` event, and an answer from another client to the same request SHALL fail.

#### Scenario: Two clients see the same answer

- **GIVEN** two clients subscribed to a session with a permission request waiting
- **WHEN** the first client answers it
- **THEN** both clients receive the same `permission_answered` event with the same sequence number
- **AND** an answer from the second client fails with the error code -32006

### Requirement: A client leaving changes nothing

A client disconnecting SHALL NOT change any session. A session's turn, its permission requests and its transcript SHALL carry on as if the client were still there.

#### Scenario: The turn carries on after the client leaves

- **GIVEN** a client that sent a prompt to a session whose fake agent replies slowly in 5 chunks
- **WHEN** the client disconnects after the first chunk
- **THEN** the turn ends with the reason "finished"
- **AND** the session's transcript holds all 5 reply chunks

### Requirement: Message size

The service SHALL accept messages of up to 4 MiB. A larger message SHALL close that client's connection with the WebSocket status 1009, message too big, and SHALL change no session. The Go client SHALL accept messages of up to 8 MiB, so the event for the longest prompt allowed reaches it whole.

#### Scenario: A prompt of 10,000 lines

- **GIVEN** a ready session and a client subscribed to it
- **WHEN** the client sends a prompt of 10,000 lines of 50 characters each
- **THEN** the fake agent receives the whole prompt, unchanged
- **AND** the client receives the prompt event with the whole prompt, unchanged, and stays connected

#### Scenario: A message that is too big

- **GIVEN** a client connected to a running service with a ready session
- **WHEN** the client sends a 5 MiB message
- **THEN** the service closes that connection with status 1009
- **AND** the session is still ready, and another client can still connect
