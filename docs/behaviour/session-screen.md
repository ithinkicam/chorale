# The session screen

The session screen joins the prompt box to the session service. Each line is a behaviour Cami approved, and each needs a passing test of the same name.

The lines come from the reviewed design on the `add-session-screen` branch, in `openspec/changes/add-session-screen/`. Its scenarios give the exact words, keys and values each test checks. Where a line here and that design differ, this line wins: the service-start lines below replace the design's "The service isn't running" requirement, because Chorale now starts the service itself.

The chorister and liturgical colours come in a list of their own.

## Built

### Connecting when Chorale starts

- **Only a stopped session.** When the service holds only ended sessions, the screen says "No session is running."
- **No session at all.** When the service holds no session, the screen says "No sessions yet." and the status row is empty.
- **A service that doesn't answer.** When something at the service's socket never answers, the screen says it is connecting, then after 5 seconds that the service didn't answer and Chorale is trying again.
- **Opening a running session.** When the service holds a session that is running, Chorale opens it and shows its whole transcript.

### Starting the service

- **Starting the service when none is running.** When no service is running, Chorale starts `chorale serve` in the background, says it is starting the service, and connects once it answers.
- **A service that can't be started.** When the service can't be started, the status rows say so and why, wrapped to 60 columns, the prompt is kept, and Chorale tries again every 2 seconds.
- **Sending once the service is up.** A prompt sent while Chorale starts the service reaches a new session in the project folder once the service answers.
- **Trying again stays still.** While Chorale keeps trying to reach the service, it writes nothing to the terminal unless something changes.
- **The service outlives Chorale.** A service Chorale started keeps running after Chorale quits, and so does its session.

### The first prompt starts a session

- **Starting a session with the first prompt.** With no session running, the first prompt starts one in the folder Chorale was started in, and is sent to it once.
- **Header while starting.** While the session starts, the header says it is starting, and the prompt is shown as queued.
- **Starting in an untrusted folder.** In a folder Claude Code hasn't trusted, the status rows show the service's message, and the prompt stays in the box.
- **The first prompt comes back when the session fails.** If the session fails before the first prompt is sent, the prompt comes back to the box and the screen says it wasn't sent.

### Queued prompts

- **A prompt queued during a turn.** A prompt sent while Claude works is shown as queued, and sent when the turn ends.
- **A second prompt while one is queued.** Only one prompt can be queued. A second is kept in the box, and the screen says Esc takes back the first.
- **Esc takes back a queued prompt.** Esc returns a queued prompt to the box, and it is never sent.
- **Ctrl-C takes back the first prompt while starting.** Ctrl-C returns the first prompt to the box while the session starts, without quitting.

### A prompt whose outcome isn't known

- **Lost before the service got the prompt.** If the connection drops before the service has the prompt, the prompt comes back to the box after reconnecting.
- **Lost after the service got the prompt.** If the connection drops after the service has the prompt, it is shown once and never sent twice.

### The header

- **A session in another folder.** A session opened from a different folder says so in the header and the status rows, so prompts don't go somewhere unexpected.
- **Header of a working session.** The header names the folder, then the agent, model and folder, then the state in words, such as "working".
- **A session that fails during a turn.** When the session fails, the header says "failed" and the transcript ends with the service's message, wrapped to 60 columns.

### The transcript

- **A reply arriving in chunks.** Reply chunks join into one reply under "claude".
- **A long reply wraps.** Replies wrap to the window's width, never breaking a word that fits.
- **A reply keeps its line breaks.** A reply's line breaks and indentation are kept.
- **Thoughts are not shown.** Claude's thinking stays off the screen.
- **Escape sequences in a reply are removed.** Agent text is cleaned again before drawing, including bidirectional controls, so no escape sequence reaches the terminal.

### Tool calls

- **A tool call that finishes.** A finished tool call is shown once, marked done, with its kind and title.
- **A tool call that is running.** A running tool call is marked running.
- **A pending tool call.** A tool call not yet started is marked pending.
- **A tool call that fails.** A failed tool call is marked failed.
- **A title that names its kind.** When the title already names its kind, the kind isn't repeated.
- **A command's title is shown as it runs.** A command's title is shown exactly, backticks and all.
- **A long command's title.** A long command shows its first lines and says how many more there are, and that Ctrl-O shows all.
- **An edit's diff under its tool call.** An edit shows a few lines of its diff, only the lines that changed.
- **A diff without old text on screen.** A diff without old text says so, rather than calling it a new file.
- **A command's output under its tool call.** A command shows the last lines of its output, and how many lines are hidden.
- **Content Chorale can't show.** Content such as an image is named in words as something Chorale can't show.
- **A cut command in the permission box.** A title the service had to cut says so inside the permission box, with the options still shown.

### Reading a tool call in full

- **Reading a command's whole output.** Ctrl-O opens a full-screen reader on the latest tool call, with the cursor on its first line.
- **Moving between tool calls in the reader.** Left and Right move between tool calls in the reader.
- **Closing the reader.** Esc closes the reader and returns to the session.
- **Ctrl-O with nothing to read.** With no tool call yet, Ctrl-O says there's nothing to read.
- **Scrolling the reader.** Up, Down, Page Up and Page Down scroll the reader through a tool call longer than the window.
- **Ctrl-O closes the reader.** Ctrl-O closes the reader as Esc does.
- **A request that arrives while reading.** A permission request waits until the reader closes, and then takes focus.

### The plan and how a turn ended

- **A plan that progresses.** A plan shows each step once, marked done, in progress or pending.
- **A turn that ends in an error.** A turn that ends in an error says so, with the reason.
- **A finished turn adds nothing.** A turn that simply finishes adds no extra line.

### Scrolling

- **Scrolling back.** Page Up scrolls back, and the screen says how many lines are below.
- **Shift-Page Up scrolls too.** Shift-Page Up does the same as Page Up.
- **Scrolled back while a reply arrives.** New text doesn't move the view while scrolled back. The count of lines below grows instead.
- **Page Down back to the end.** Page Down returns to the end of the transcript.

### Permission requests

- **Permission prompt at 60 columns.** A request shows what Claude asks, the command in full, and the agent's own options, numbered, each with its kind in words. The header says it needs you.
- **Two requests at once.** Several requests are shown one at a time, oldest first, as "1 of 2".
- **A long option name wraps.** A long option is shown in full, wrapped to 60 columns.
- **Permission prompt with colour off.** With colour off, the focused option is still marked with "▶".
- **Waiting request shown on opening a session.** A request already waiting is shown when Chorale opens the session.
- **A request withdrawn by the service.** A request the service withdraws leaves the screen.
- **A diff in the permission box.** A request to edit shows a few lines of the diff inside the box.
- **The plan in a plan-approval request.** A plan to approve shows its first steps in the box, and Ctrl-O shows the whole plan.

### Focus and answering

- **A request takes focus when the prompt is empty.** With the prompt empty, a request takes focus, with the marker and the cursor on its first option.
- **A digit on an empty prompt answers at once.** With focus on the request, a number key answers at once.
- **Answering with a number key.** A number key answers with that option.
- **Answering with the arrows and Enter.** The arrows move between options and Enter answers.
- **The arrows never answer.** The arrows only move. They never answer.
- **Esc denies.** Esc answers with the first option that refuses.
- **Esc when no option refuses.** When no option refuses, Esc does nothing and the screen says to choose by number.
- **The cursor on the focused option.** The terminal cursor sits on the focused option, so macOS Zoom follows it.
- **A request that arrives while typing doesn't take Enter.** With text in the prompt, a request arrives without focus, Enter doesn't answer it, and the screen says Tab to answer.

### Options that need a second press

- **Bypassing permissions needs a second press.** An option that bypasses permissions needs the same key twice, and the first press says what it will do.
- **Another key cancels the second press.** Any other key cancels a pending second press.
- **Approving edits by hand needs a second press.** Leaving auto mode to approve each edit needs a second press too.
- **An allow-always option needs a second press.** An option that allows something for good needs a second press, and names what will stop being asked.

### One focus marker

- **The label while the box has focus.** While the request has focus, only the request shows a focus marker.
- **Typing while a request waits.** Tab moves to the prompt while a request waits, and only the prompt shows a focus marker.

### After an answer

- **The next request after an answer.** After an answer, the next waiting request takes focus.
- **An answer the service refuses.** If the service refuses an answer, the screen shows its message, and the request leaves when the service says it's gone.

### The row budget at 60 by 20

- **A long message at 60 columns.** Status messages wrap to 60 columns and are shown whole.
- **A long command at 60 by 20.** A long command, its options and a long prompt all fit at 60 by 20, with the prompt box shrunk to 2 rows.
- **The prompt shrinks while a request waits.** The prompt box shrinks while a request waits, and grows back after.
- **Many options at 60 by 20.** Many options scroll within the box, which says how many are above and below.
- **A very long option at 60 by 20.** An option too long for the screen is cut, says Ctrl-O shows it in full, and the reader shows all of it.

### The bell

- **Bell for a permission request.** One bell when a permission request arrives.
- **Bell when a turn ends.** One bell when a turn ends.
- **Bell when the session fails.** One bell when the session fails.
- **No bell for a replayed session.** No bell for events replayed on opening a session.

### Cancelling, stopping and quitting

- **A queued prompt comes back before quitting.** With a prompt queued, the first Ctrl-C takes it back instead of offering to quit.
- **Ctrl-C quits from the session screen.** Ctrl-C twice quits from the session screen, leaving the session ready.
- **Esc twice cancels a working turn.** Esc pressed twice cancels a working turn.
- **Another key keeps the turn.** Any other key between the two presses keeps the turn going.
- **Stopping with Ctrl-X twice.** Ctrl-X pressed twice stops the session.
- **Another key cancels stopping.** Any other key between the two presses keeps the session.
- **Cmd-X with nothing selected doesn't stop.** Cmd-X never stops the session.
- **A new session after stopping.** After stopping, the next prompt starts a new session in the project folder.
- **Quitting and coming back.** Quitting leaves the session running, and starting Chorale again shows it as it was.

### The key line

- **Keys while working.** While Claude works, the key line names cancel and scroll.
- **Keys while a prompt is queued.** While a prompt is queued, the key line names take back and scroll.
- **Key line with a queued prompt.** With a prompt queued and the box empty, the prompt's key line says Ctrl-C takes it back.
- **Keys while ready.** While ready, the key line names scroll, read and stop.
- **Keys while a request waits.** While a request waits, the key line names the numbers, deny and Tab.

### The prompt box on the session screen

- **Keys that insert a new line.** Shift-Enter, Option-Enter and Ctrl-J each insert a new line.
- **Enter on a blank prompt.** Enter on a prompt of only spaces and new lines does nothing.

### Losing the service

- **Nothing is shown twice after a dropped connection.** After a dropped connection, Chorale catches up without showing anything twice.
- **The service restarts.** When the service goes away, the screen says the connection is lost and keeps the transcript. Chorale starts the service again, and the session is shown as stopped by the restart, with one bell.

### Themes

- **The contrast theme's colours pass 7 to 1.** Every text colour in the contrast theme reaches a contrast ratio of at least 7 to 1 against black.
- **Session screen at 120 by 30.** At a wide window, replies wrap at its width, not at 60.
- **An unknown theme.** An unknown `--theme` exits with status 2 and names the themes there are.
- **Session screen in the contrast theme.** `--theme contrast` paints every cell black, with fixed 24-bit text colours, and the same words as the default theme.
- **Colour off wins over the contrast theme.** With colour off, even the contrast theme writes no colour codes.

## Not built yet

### Connecting when Chorale starts



### Starting the service



### The first prompt starts a session



### Queued prompts



### A prompt whose outcome isn't known



### The header



### The transcript



### Tool calls



### Reading a tool call in full



### The plan and how a turn ended



### Scrolling



### Permission requests



### Focus and answering



### Options that need a second press



### One focus marker



### After an answer



### The row budget at 60 by 20



### The bell



### Cancelling, stopping and quitting



### The key line



### The prompt box on the session screen



### Losing the service



### Themes


