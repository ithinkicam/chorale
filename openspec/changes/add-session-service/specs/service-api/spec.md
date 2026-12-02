# Spec Delta

## Purpose

The service API is how clients talk to `chorale serve`: the terminal app now, and the phone later. It is the service's own small protocol, not ACP passed through, so clients never depend on an agent's adapter.

The API is JSON-RPC 2.0, carried in WebSocket text messages. A client opens a WebSocket at the path `/v1` over the service's Unix socket. Each request gets one response. Events reach the client as JSON-RPC notifications with the method `session.event`.

Every event belongs to a session and carries that session's sequence number, which starts at 1 and goes up by exactly 1 for each event. An event's kind is one of: `state`, `prompt`, `reply`, `thought`, `tool_call`, `plan`, `permission_request`, `permission_answered`, `permission_cancelled`, `permission_withdrawn` and `turn_end`. Every `state` event gives the state as a word: starting, ready, working, waiting for approval, stopped or failed, and a failed state also carries a message in words.

## ADDED Requirements

### Requirement: Connecting to the service

The service SHALL accept WebSocket connections at `/v1` on its socket, and SHALL refuse any other path with HTTP status 404. `service.status` SHALL return the service's version, as `chorale --version` prints it, and the API version, which is 1.

#### Scenario: Asking for the service's status

- **GIVEN** a running service
- **WHEN** a client connects to `/v1` and calls `service.status`
- **THEN** the result has `version` equal to the version `chorale --version` prints
- **AND** `api` equal to 1

#### Scenario: Another path is refused

- **GIVEN** a running service
- **WHEN** a client asks to open a WebSocket at `/v2`
- **THEN** the service answers with HTTP status 404

### Requirement: Methods

The API SHALL offer exactly these methods: `service.status`, `session.start`, `session.list`, `session.prompt`, `session.cancel`, `session.stop`, `session.subscribe`, `session.unsubscribe`, `approvals.list` and `approvals.answer`. Their parameters and results are in `design.md`, and their behaviour is in the requirements of this spec and the `session-service` spec.

#### Scenario: Listing sessions

- **GIVEN** a running service with one ready session that has had 2 events
- **WHEN** a client calls `session.list`
- **THEN** the result holds one session, with its identifier, its project folder, the state "ready" and the last sequence number 2

### Requirement: Unknown methods and bad parameters

A request for any method not listed in "Methods" SHALL fail with the JSON-RPC error code -32601. A request with missing or wrongly typed parameters SHALL fail with -32602, and a message naming the parameter.

#### Scenario: An unknown method

- **GIVEN** a client connected to a running service
- **WHEN** it calls `session.delete`
- **THEN** the response is an error with code -32601

#### Scenario: A missing parameter

- **GIVEN** a client connected to a running service
- **WHEN** it calls `session.prompt` without a session identifier
- **THEN** the response is an error with code -32602 whose message names the session identifier parameter

### Requirement: Errors say what went wrong

An error the service returns for a reason of its own, such as an unknown session, a session in the wrong state, a session already running, an unknown permission request or an option it doesn't have, SHALL carry a JSON-RPC error code from -32000 to -32099 that is fixed for that reason, and a message in plain words that a client can show as it is.

#### Scenario: An unknown session

- **GIVEN** a client connected to a running service
- **WHEN** it calls `session.prompt` with a session identifier the service doesn't know
- **THEN** the response is an error with the code for an unknown session
- **AND** its message says no session has that identifier, and names it

### Requirement: Replay and live events

`session.subscribe` SHALL first send every event of the session whose sequence number is greater than the one given, in order, and then every new event as it happens, with no event missed and none sent twice. Subscribing from 0 SHALL send the whole session. A client SHALL receive a session's events only while it is subscribed to that session. Subscribing to a session the client is already subscribed to SHALL start again from the sequence number given.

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

### Requirement: Several clients at once

The service SHALL accept several clients at once. Every client subscribed to a session SHALL receive the same events in the same order. When one client answers a permission request, every subscribed client SHALL receive the `permission_answered` event, and an answer from another client to the same request SHALL fail.

#### Scenario: Two clients see the same answer

- **GIVEN** two clients subscribed to a session with a permission request waiting
- **WHEN** the first client answers it
- **THEN** both clients receive the same `permission_answered` event with the same sequence number
- **AND** an answer from the second client fails with the error for a request that was already answered

### Requirement: A client leaving changes nothing

A client disconnecting SHALL NOT change any session. A session's turn, its permission requests and its transcript SHALL carry on as if the client were still there.

#### Scenario: The turn carries on after the client leaves

- **GIVEN** a client that sent a prompt to a session whose fake agent replies slowly in 5 chunks
- **WHEN** the client disconnects after the first chunk
- **THEN** the turn ends with the reason "finished"
- **AND** the session's transcript holds all 5 reply chunks

### Requirement: Message size

The service SHALL accept messages of up to 4 MiB, so a prompt of 10,000 lines fits. A larger message SHALL close that client's connection with the WebSocket status 1009, message too big, and SHALL change no session.

#### Scenario: A prompt of 10,000 lines

- **GIVEN** a ready session
- **WHEN** a client sends a prompt of 10,000 lines of 50 characters each
- **THEN** the fake agent receives the whole prompt, unchanged

#### Scenario: A message that is too big

- **GIVEN** a client connected to a running service with a ready session
- **WHEN** the client sends a 5 MiB message
- **THEN** the service closes that connection with status 1009
- **AND** the session is still ready, and another client can still connect
