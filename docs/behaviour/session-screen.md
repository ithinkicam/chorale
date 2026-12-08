# The session screen

The session screen joins the prompt box to the session service. Each line is a behaviour Cami approves, and each needs a passing test of the same name.

## Not built yet

### Connecting and starting

- **The app starts a session in the folder it was opened in.** Running `chorale` in a folder connects to the service and starts a Claude Code session there.
- **An untrusted folder is refused in words.** If Claude Code doesn't trust the folder, the screen says so, names the folder, and says how to trust it. No session starts.
- **The app starts the service when none is running.** If no service is running, the app starts one in the background and connects to it. The service keeps running after the app closes, so sessions carry on.
- **A service that can't start is said in words.** If the service can't be started, the screen says why, and the prompt box still works.
- **A lost connection is said, and the app reconnects.** When the service goes away, the status line says the connection is lost. When it comes back, the app reconnects and replays what it missed, without showing anything twice.

### The header

- **The header names the session, the agent and the folder.** The first line is the session's name, and the line under it reads like "claude, opus 5.5, commonplace-code".
- **The header states the session's state in words.** Starting, ready, working, needs you, stopped or failed, each written out, never shown by colour alone.
- **Working time is counted in words, without motion.** While Claude works, the header reads like "working, 41 seconds", updated at most once a second, with no spinner.

### The conversation

- **A sent prompt appears as yours.** Pressing the send key sends the prompt, clears the box, and shows the prompt under "you" with its time. The "No agent is connected" message is gone.
- **A prompt is kept if it can't be sent.** If sending fails, the prompt stays in the box and the screen says why.
- **Replies stream in under Claude's name.** Reply text appears under "claude" as it arrives, wrapped to the window's width.
- **Thoughts are marked as thoughts.** Claude's thinking shows under a "thinking" label, so it is never mistaken for the reply.
- **A tool call shows its kind, its target and its outcome in words.** Such as "read capture.py", "edit tests/test_capture.py, 24 lines added" or "run pytest", each with a word or symbol for pending, done or failed.
- **A cut tool output says it was cut.** When the service shortened an output, the screen says how much was left out.
- **A plan shows each step's status in words.** Pending, in progress and done are each written out.
- **The conversation scrolls by keyboard.** Page up and page down move through the conversation, and a status line says when newer text is below.
- **New text doesn't move you while you read back.** If you have scrolled up, new replies don't pull the view down. The status line says there is new text.
- **The send key is refused while Claude works, and cancel stops it.** While a turn is running, sending is held and says so, and the cancel key cancels the turn.

### Permission requests

- **A permission request takes over the prompt area.** It names what Claude wants to do and shows the command or file in full.
- **The agent's own options are shown as it gives them.** Every option the agent offers is listed, in its order and with its own wording, numbered from 1. Chorale adds none and hides none.
- **A number answers the request.** Pressing an option's number answers with that option. Up, down and Enter work too.
- **Escape denies when the agent offers a way to.** Escape answers with the agent's reject option, and the screen says it was denied. If the agent offers no reject option, Escape does nothing and the screen says to choose a number.
- **The focused option has a marker and the real cursor.** So macOS Zoom follows it.
- **A permission request plays a sound once.** One chime when the request arrives, and the status line says the chime played. No sound repeats.
- **A request answered elsewhere disappears.** If the request is answered, cancelled or withdrawn by the service or another client, the screen returns to the prompt and says what happened.
- **A prompt in progress survives a permission request.** Text in the prompt box is still there, with its cursor, after the request is answered.

### Layout and themes

- **Everything works at 60 columns by 20 rows.** The header, the conversation, a permission request and the prompt box all fit and wrap at 60 by 20.
- **The default theme uses the terminal's colours.** It uses only the 16-colour palette, so the terminal's own contrast settings apply.
- **The high-contrast theme reaches 7 to 1.** A fixed-colour theme ships, and a test checks every text colour in it against its background at a ratio of at least 7 to 1.
- **The theme is chosen in settings.** A setting switches between the default and the high-contrast theme.
