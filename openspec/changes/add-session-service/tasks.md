# Tasks

Every behaviour task below comes in a pair: first the failing test, then the code. Run each test after writing it and confirm it fails for the expected reason before writing the code. Tick a test-writing task once its tests fail for that reason. Tick a code task once its tests pass and `make test`, `make e2e` and `make lint` pass.

Every scenario has a test named after it, as `docs/testing.md` describes, and that test asserts the scenario's THEN clauses directly. Unit tests are named after what they check. End-to-end tests start the real `chorale serve` against the fake agent, with a short temporary `HOME` under `/tmp`, as `design.md` describes under "Test strategy".

## 1. Groundwork

- [ ] 1.1 Check that Cami's answers to "Questions for Cami" are recorded in `design.md`, and stop if they aren't. If an answer differs from the recommendation, update the specs and this task list to match, and run `openspec validate --strict --all`, before any test is written. Verify by reading the recorded answers back against the specs
- [ ] 1.2 Add `github.com/coder/acp-go-sdk` at exactly v0.20.0 and `github.com/coder/websocket` at exactly v1.8.15 to `go.mod`, and make `golang.org/x/sys` a direct dependency. Verify `go mod verify` and `make vulncheck` pass, and `go.mod` names those exact versions
- [ ] 1.3 Add `adapters/claude-agent-acp/package.json`, pinning `@agentclientprotocol/claude-agent-acp` at an exact version, and its lockfile, written with `npm install --ignore-scripts`. Add a `make adapters` target that runs `npm ci --ignore-scripts` there, and add the folder to `.github/dependabot.yml` as a second npm entry with the same cooldown and grouping as the first. Verify `make adapters` installs it, `npm audit signatures` passes in the folder, `actionlint` and `make lint` pass, and no install script ran. Recheck the adapter's README for the minimum Claude Code version and record it in the commit
- [ ] 1.4 Write unit tests for the fake agent's script reader: each step in `design.md` under "The fake agent" parses, and an unknown step is an error. Run them and confirm they fail because the package doesn't exist
- [ ] 1.5 Build `internal/fakeagent` and its command on the ACP library's agent side, with every script step and the record folder, and verify the tests from 1.4 pass. Add a unit test that drives it over in-memory pipes with the library's client side through one prompt, one permission request and one exit, and checks the record folder
- [ ] 1.6 Add an end-to-end helper in `e2e/` that builds `chorale` and the fake agent, makes a short `HOME` under `/tmp`, writes a fake `claude` that prints a given version, starts `chorale serve` with them, and connects a client. Write a unit test that the helper's `HOME` path leaves room under the 103-byte socket limit. Run it and confirm it fails because the helper doesn't exist, then write the helper and verify it passes

## 2. The service starts and stops

- [ ] 2.1 Write unit tests for the peer identifier check, with a matching and a different user identifier, and for reading the socket's state: answering, refused, and missing. Run them and confirm they fail
- [ ] 2.2 Implement the peer check and the socket probe, and verify the tests from 2.1 pass
- [ ] 2.3 Write end-to-end tests for "The service listens on its socket", "A socket path that is too long", "A second service is refused", "A stale socket is replaced" and "Asking for the service's status". Run them and confirm they fail because `chorale serve` doesn't exist
- [ ] 2.4 Add the `serve` command and its flags to `cmd/chorale`, the service folder and socket with their permissions, the lock file, the socket probe, and the WebSocket server at `/v1` with `service.status`. Verify the tests from 2.3 pass, and that `chorale` with no command and `chorale --version` behave as before
- [ ] 2.5 Write end-to-end tests for "Another path is refused", "An unknown method" and "A missing parameter", using a raw WebSocket client where the scenario needs one. Run them and confirm they fail
- [ ] 2.6 Implement the JSON-RPC dispatch, the -32601 and -32602 errors with the parameter named, and the 404 for other paths. Verify the tests from 2.5 pass

## 3. Starting a session

- [ ] 3.1 Write unit tests for the environment allow-list, with an environment holding every allowed variable, several `LC_` variables, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, three `CLAUDE_CODE_USE_` variables and unrelated ones, and checking the two variables the service sets. Write unit tests for parsing `claude --version` output and comparing it with 2.1.328, including a missing file and unparseable output. Run them and confirm they fail
- [ ] 3.2 Implement the allow-list and the version check, and verify the tests from 3.1 pass
- [ ] 3.3 Write unit tests for the session state machine: every allowed change between starting, ready, working, waiting for approval, stopped and failed, and a request in each state that must be refused. Run them and confirm they fail
- [ ] 3.4 Implement the state machine, and verify the tests from 3.3 pass
- [ ] 3.5 Write end-to-end tests for "Starting a session in a project folder", "A folder that does not exist", "A second session is refused", "A failed session can be replaced", "The adapter is told which Claude Code to run", "Claude Code is too old", "Claude Code is missing", "Only allowed variables reach the adapter", "Keys that switch billing never reach the adapter" and "Listing sessions". Run them and confirm they fail
- [ ] 3.6 Implement `internal/acpclient`'s start, `initialize` asking for version 1 with no file system or terminal capabilities, and `session/new`. Implement `session.start` and `session.list`, the process group, the version check before starting, the environment, the -32003 and -32007 errors, and state events. Verify the tests from 3.5 pass

## 4. Prompts, events and replay

- [ ] 4.1 Write unit tests for turning ACP session updates into events: reply and thought chunks, a tool call and an update without a title, a plan, each tool call status and each stop reason in words, and an update kind that is left out and counted. Run them and confirm they fail
- [ ] 4.2 Implement the mapping in `internal/acpclient`, with interface assertions on every optional library interface the client implements, and verify the tests from 4.1 pass
- [ ] 4.3 Write unit tests for the event log: numbering from 1 with no gap, subscribing from a number while another goroutine appends, with no gap and no repeat, run with the race detector, and a client queue that passes 10,000 events being closed. Run them and confirm they fail
- [ ] 4.4 Implement the event log, the subscriber queues and their limit, and verify the tests from 4.3 pass under `go test -race`
- [ ] 4.5 Write end-to-end tests for "A prompt and its streamed reply", "A prompt while working is refused", "A tool call and its completion", "An unknown session", "Reconnecting misses nothing", "Events that happen during replay", "The turn carries on after the client leaves", "A prompt of 10,000 lines" and "A message that is too big". Run them and confirm they fail
- [ ] 4.6 Implement `session.prompt`, `session.subscribe` and `session.unsubscribe`, the -32001 and -32002 errors, and the 4 MiB read limit with status 1009. Verify the tests from 4.5 pass

## 5. Permission requests and cancelling

- [ ] 5.1 Write end-to-end tests for "A permission request waits and is answered", "An option the request does not have", "A request answered twice", "Two clients see the same answer" and "Cancelling a turn with a request waiting". Run them and confirm they fail
- [ ] 5.2 Implement the pending requests with their reply channels, `approvals.list`, `approvals.answer`, the -32004 to -32006 errors, `session.cancel` with the cancelled outcome for each waiting request, and the permission events. Verify the tests from 5.1 pass

## 6. Supervising and stopping

- [ ] 6.1 Write end-to-end tests for "The adapter exits unexpectedly", "The adapter never answers", "Stopping a session stops its child processes" and "SIGTERM stops the adapter and removes the socket". Each checks the fake agent's and its child's process identifiers from the record folder. Run them and confirm they fail
- [ ] 6.2 Implement the exit watcher, the 30-second start timeout, `session.stop` with SIGTERM then SIGKILL to the group after 5 seconds, withdrawing waiting requests, the adapter's standard error into the log, and the service's own SIGTERM and SIGINT handling. Adapt Petal's `internal/processgroup` with its licence notice kept, and name the source file in the commit. Verify the tests from 6.1 pass

## 7. Transcripts

- [ ] 7.1 Write unit tests for the transcript: the header line, one line per event, the permissions of the file and its folder, syncing after state and turn-end events, and reading back a file whose last line is cut off. Run them and confirm they fail
- [ ] 7.2 Implement the transcript writer and reader, and verify the tests from 7.1 pass
- [ ] 7.3 Write end-to-end tests for "The transcript matches what the client saw", "Transcripts survive a restart" and "A cut-off transcript is still read". Run them and confirm they fail
- [ ] 7.4 Write each event to the transcript before handing it to subscribers, read transcripts at start, list earlier sessions as stopped, and append the "The service restarted." state where a transcript has no final state. Verify the tests from 7.3 pass

## 8. The launch agent

- [ ] 8.1 Write a unit test that builds the launch agent's property list for fixed paths and compares it with a golden file, and an end-to-end test for "Printing the launch agent". Run them and confirm they fail
- [ ] 8.2 Implement `internal/launchd` and the `service install` and `service uninstall` commands, with `--print`, and verify the tests from 8.1 pass. Write the golden file with `make golden` and read it in the diff before committing. No test runs `launchctl`

## 9. Documents and the checks by hand

- [ ] 9.1 Update `docs/testing.md` to say layer 5 exists, how the fake agent is scripted and where its record goes, and that the service's end-to-end tests run in `make e2e`. Add a section to `README.md` on running `chorale serve` by hand, with the exact `--adapter` and `--claude` flags, and on `chorale service install` and `uninstall`. Verify each command in them runs as written, and md-check reports nothing
- [ ] 9.2 With Cami, run the scenario "A smoke test against the real adapter" with a small client in the scratchpad, never committed. Record in `design.md` under "What was checked, and what wasn't" whether the adapter worked with no file system or terminal capabilities, the options it offered for a permission request, and how long the session took to start. Verify by reading the record back to Cami
- [ ] 9.3 Only once Cami says to, she runs "Installing and removing the launch agent". Record the result in the pull request. Verify by her report

## 10. Finish

- [ ] 10.1 Run `make check` and `openspec validate --strict --all`, and verify both pass, with every scenario in this change covered except the two checked by hand, which the scenario check lists
- [ ] 10.2 Update `STATE.md`: the service is built, how to run it, and that the third change, the session screen, is next. Verify it names the third change

## Workflow follow-up

- Archive the change once every task is done and `make check` passes.
- If Cami chooses to hold the adapter and the ACP library back from auto-merge, that goes in its own tooling change to the auto-merge workflow, not in this one.
