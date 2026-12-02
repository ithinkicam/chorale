# Tasks

Every behaviour task below comes in a pair: first the failing test, then the code. Run each test after writing it and confirm it fails for the expected reason before writing the code. Tick a test-writing task once its tests fail for that reason. Tick a code task once its tests pass and `make test`, `make e2e` and `make lint` pass.

Every scenario has a test named after it, as `docs/testing.md` describes, and that test asserts the scenario's THEN clauses directly. Unit tests are named after what they check. End-to-end tests start the real `chorale serve` against the fake agent and the fake `claude`, with a short temporary `HOME` under `/tmp`, as `design.md` describes under "Test strategy".

The pure parts of the service are built and unit-tested first, in groups 2 and 3, so that each end-to-end group after them needs only code that already exists.

## 1. Groundwork

- [ ] 1.1 Check that Cami's answers to "Questions for Cami" are recorded in `design.md`, and stop if they aren't. If an answer differs from the recommendation, update the specs and this task list to match, and run `openspec validate --strict --all`, before any test is written. Verify by reading the recorded answers back against the specs
- [ ] 1.2 Add `github.com/coder/acp-go-sdk` at exactly v0.20.0 and `github.com/coder/websocket` at exactly v1.8.15 to `go.mod`, and make `golang.org/x/sys` a direct dependency. Verify `go mod verify` and `make vulncheck` pass, and `go.mod` names those exact versions
- [ ] 1.3 Add `adapters/claude-agent-acp/package.json`, pinning `@agentclientprotocol/claude-agent-acp` at an exact version, and its lockfile, written with `npm install --ignore-scripts`. Add a `make adapters` target that runs `npm ci --ignore-scripts` there. Don't add the folder to `.github/dependabot.yml` unless the hold-back from question 4 is already on `main`. Verify `make adapters` installs it, `npm audit signatures` passes in the folder when run by hand, and no install script ran. Recheck the adapter's README for the minimum Claude Code version and record it in the commit
- [ ] 1.4 Write unit tests for the fake agent: its script reader, where each step in `design.md` under "The fake agent and the fake `claude`" parses and an unknown step is an error, and a test that drives it over in-memory pipes with the library's client side through one prompt, one permission request and one exit, and checks the record folder. Run them and confirm they fail because the package doesn't exist
- [ ] 1.5 Build `internal/fakeagent` and its command on the ACP library's agent side, with every script step and the record folder, and verify the tests from 1.4 pass
- [ ] 1.6 Write unit tests for an end-to-end helper in `e2e/`: its `HOME` path leaves room under the 103-byte socket limit, its `.claude.json` trusts the folders given, and its fake `claude` script reports the version and `auth status` JSON written next to it and records its environment. Run them and confirm they fail because the helper doesn't exist
- [ ] 1.7 Write the helper and the fake `claude` script in `testdata`, with the helper building `chorale` and the fake agent, starting `chorale serve` with them and connecting a client. Verify the tests from 1.6 pass

## 2. The checks before a session

- [ ] 2.1 Write unit tests for the environment allow-list, with an environment holding every allowed variable, several `LC_` variables, every variable named in "Keys that switch billing never reach the adapter", three `CLAUDE_CODE_USE_` variables and unrelated ones such as `SSH_AUTH_SOCK`, checking the two variables the service sets. Run them and confirm they fail
- [ ] 2.2 Implement the allow-list, and verify the tests from 2.1 pass
- [ ] 2.3 Write unit tests for parsing `claude --version` and comparing it with 2.1.328, including a missing file and unparseable output, and for deciding on `claude auth status --json`: a claude.ai subscription passes, and "api_key", "oauth_token", "api_key_helper", "third_party", `loggedIn` false, a missing field and output that isn't JSON each fail with a message naming what was found. Run them and confirm they fail
- [ ] 2.4 Implement the version and login checks, run in the adapter's environment and, for the login, in the project folder. Verify the tests from 2.3 pass
- [ ] 2.5 Write unit tests for the trusted-folder rule against `.claude.json` files in a temporary folder: a listed folder, a folder inside a listed one, a git repository inside a listed folder, a missing file, an entry with `hasTrustDialogAccepted` false, and a path given with a trailing slash. Run them and confirm they fail
- [ ] 2.6 Implement the rule, reading the file and never writing it, and verify the tests from 2.5 pass

## 3. The session core

- [ ] 3.1 Write unit tests for the session state machine as `design.md` describes under "The state of a session": every allowed change, the move between working and waiting for approval as requests come and go, the cancelling window, and each request refused in each state with the state named. Run them and confirm they fail
- [ ] 3.2 Implement the state machine, and verify the tests from 3.1 pass
- [ ] 3.3 Write unit tests for the event log: numbering from 1 with no gap, subscribing from a number while another goroutine appends, with no gap and no repeat, run with the race detector, subscribing again from an earlier number, unsubscribing, and a client queue that passes 10,000 events being closed. Run them and confirm they fail
- [ ] 3.4 Implement the event log, the subscriber queues and their limit, and verify the tests from 3.3 pass under `go test -race`
- [ ] 3.5 Write unit tests for the transcript: the header line, one line per event written before it is handed on, the permissions of the file and its folder, syncing after state and turn-end events, a failed write reported to the caller, listing a transcript from its header and last state without reading its events, cutting a partial last line before appending, and two restarts in a row appending only once. Run them and confirm they fail
- [ ] 3.6 Implement the transcript writer and reader, and verify the tests from 3.5 pass
- [ ] 3.7 Write unit tests for `internal/acpclient` against the fake agent over in-memory pipes: `initialize` with capabilities exactly `{}`, `session/new`, one `session/set_mode` to "default", no `authenticate`, reply and thought chunks, a tool call and a status-only update keeping its title and kind, a plan, each stop reason in words, a prompt answered with an error, "authentication required" from `session/new`, and an update kind that is left out and counted. Run them and confirm they fail
- [ ] 3.8 Implement `internal/acpclient`, with interface assertions on every optional library interface the client implements, and verify the tests from 3.7 pass
- [ ] 3.9 Write unit tests for the socket's path length against 103 bytes, the peer user check and the descent check with fake process tables, each platform's peer call under its own build tag, and the `flock` lock refusing a second holder. Run them and confirm they fail, on macOS and in continuous integration on Linux
- [ ] 3.10 Implement them, with the macOS and Linux peer calls in separate files behind build tags, and verify the tests from 3.9 pass on both platforms

## 4. The service starts and stops

- [ ] 4.1 Write end-to-end tests for "The service listens on its socket", "An existing folder is made private", "A socket path that is too long", "The peer's identity is read on this platform", "A second service is refused", "A stale socket is replaced", "Two services started at once", "Asking for the service's status", "Another path is refused", "An unknown method" and "A missing parameter". Run them and confirm they fail because `chorale serve` doesn't exist
- [ ] 4.2 Add the `serve` command and its flags to `cmd/chorale`, the service folder and socket with their permissions, the lock, the peer checks, the WebSocket server at `/v1`, and JSON-RPC dispatch with every method's parameters as the `service-api` spec gives them, wired to the session core from group 3. Verify the tests from 4.1 pass, and that `chorale` with no command and `chorale --version` behave as before

## 5. Starting a session

- [ ] 5.1 Write end-to-end tests for "Starting a session in a project folder", "Claude Code needs a login", "A folder that does not exist", "An untrusted folder is refused", "Trust passes down from a parent folder", "Trust stops at a git repository", "A second session is refused", "A failed session can be replaced", "The adapter is told which Claude Code to run", "Claude Code is too old", "Claude Code is missing", "An API key helper is refused", "No login is refused", "Only allowed variables reach the adapter", "Keys that switch billing never reach the adapter", "Starting the Claude session fails", "A command Claude runs can't answer a permission request" and "Listing sessions". Run them and confirm they fail
- [ ] 5.2 Implement `session.start` and `session.list` as `design.md` describes under "Starting a session, step by step": the immediate checks, the header and the "starting" event, then the version check, the login check, the adapter in its process group with its environment, and the "ready" event with the ACP session identifier and the adapter's version. Verify the tests from 5.1 pass

## 6. Prompts, events and replay

- [ ] 6.1 Write end-to-end tests for "A prompt and its streamed reply", "Thoughts are reported", "A prompt while working is refused", "A prompt that is too long", "A usage limit ends the turn", "A tool call and its completion", "A plan with two entries", "An unknown session", "Reconnecting misses nothing", "Events that happen during replay", "Unsubscribing stops the events", "Subscribing again starts again", "The turn carries on after the client leaves", "A prompt of 10,000 lines" and "A message that is too big". Run them and confirm they fail
- [ ] 6.2 Implement `session.prompt`, `session.subscribe` and `session.unsubscribe`, the 1 MiB prompt limit, the 4 MiB read limit on the service and the 8 MiB read limit on the Go client. Verify the tests from 6.1 pass

## 7. Permission requests and cancelling

- [ ] 7.1 Write end-to-end tests for "A permission request waits and is answered", "An unknown request", "An option the request does not have", "A request answered twice", "Two clients see the same answer", "Cancelling a turn with a request waiting", "A request that arrives after cancelling" and "Cancelling a ready session is refused". Run them and confirm they fail
- [ ] 7.2 Implement the pending requests with their reply channels, `approvals.list`, `approvals.answer`, `session.cancel` with the cancelled outcome for each waiting request and for any that arrives while cancelling, and the permission events. Verify the tests from 7.1 pass

## 8. Supervising, stopping and transcripts

- [ ] 8.1 Write end-to-end tests for "The adapter exits unexpectedly", "The adapter never answers", "Stopping a session stops its child processes", "Stopping a stopped session is refused", "SIGTERM stops the adapter and removes the socket", "The transcript matches what the client saw", "Transcripts survive a restart", "A cut-off transcript is still read" and "Two restarts in a row". Each one that checks processes reads the fake agent's and its child's process identifiers from the record folder. Run them and confirm they fail
- [ ] 8.2 Implement the exit watcher, the 30-second start timeout, `session.stop` with SIGTERM then SIGKILL to the group after 5 seconds, withdrawing waiting requests, the adapter's standard error into the log, the service's own SIGTERM and SIGINT handling, a failed transcript write failing the session, and listing and replaying transcripts from an earlier run. Adapt Petal's `internal/processgroup` with its licence notice kept, and name the source file in the commit. Verify the tests from 8.1 pass

## 9. The launch agent

- [ ] 9.1 Write unit tests that build the launch agent's property list for fixed paths and compare it with a golden file, that check `PATH` never holds a `cmux` folder and `LANG` falls back to "en_US.UTF-8", that check the files `install` copies into a temporary folder, and that check the `launchctl` commands for install and uninstall through a replaced runner, with bootout before bootstrap. Write end-to-end tests for "Printing the launch agent", "A missing flag" and "Installing with a home that isn't the account's is refused". Run them and confirm they fail
- [ ] 9.2 Implement `internal/launchd` and the `service install` and `service uninstall` commands, with `--print`, the copies, and the refusal when `HOME` isn't the account's home folder, and verify the tests from 9.1 pass. Write the golden file with `make golden` and read it in the diff before committing. No test runs `launchctl`

## 10. Documents and the checks by hand

- [ ] 10.1 Update `docs/testing.md` to say layer 5 exists, how the fake agent and the fake `claude` are scripted and where their records go, and that the service's end-to-end tests run in `make e2e`. Add a section to `README.md` on running `chorale serve` by hand, with the exact `--adapter` and `--claude` flags, on trusting a project folder first, and on `chorale service install` and `uninstall`. Verify each command in them runs as written, and md-check reports nothing
- [ ] 10.2 With Cami, run the scenario "A smoke test against the real adapter" with a small client in the scratchpad, never committed. Record in `design.md` under "What was checked, and what wasn't" what `claude auth status` reported, whether the adapter worked with no client capabilities, the options it offered for the `ls` permission request, and how long the session took to start. Verify by reading the record back to Cami
- [ ] 10.3 Only once Cami says to, she runs "Installing and removing the launch agent", with the repo's drive unmounted at login. Record the result in the pull request. Verify by her report

## 11. Finish

- [ ] 11.1 Run `make check` and `openspec validate --strict --all`, and verify both pass, with every scenario in this change covered except the two checked by hand, which the scenario check lists
- [ ] 11.2 Update `STATE.md`: the service is built, how to run it, and that the third change, the session screen, is next. Verify it names the third change

## Workflow follow-up

- Archive the change once every task is done and `make check` passes.
- If Cami chooses to hold the adapter and the ACP library back from auto-merge, that goes in its own tooling change, and the adapter's Dependabot entry follows it.
