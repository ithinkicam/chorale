# Keys in the prompt box

This page lists every key the prompt box understands. Each key is named twice: first as you would say it on a Mac, then in backticks as Chorale's key table spells it. Tests read those backticked names and check them against the key table. They check that this page names no key Chorale doesn't bind, and leaves out none that it does.

Some keys depend on your terminal. The last part of this page says which ones, and what to press instead.

## Moving

Left and Right, `left` and `right`, or Ctrl-B and Ctrl-F, `ctrl+b` and `ctrl+f`, move one character. An emoji or an accented letter counts as one character.

Option-Left and Option-Right, `alt+left` and `alt+right`, or Alt-B and Alt-F, `alt+b` and `alt+f`, move one word.

Up and Down, `up` and `down`, move one row on screen. A long line that wraps counts as several rows.

Home and End, `home` and `end`, move to the start and end of the row. So do Ctrl-A and Ctrl-E, `ctrl+a` and `ctrl+e`, and Cmd-Left and Cmd-Right, `super+left` and `super+right`.

Option-Up and Option-Down, `alt+up` and `alt+down`, move to the start and end of the whole prompt. So do Ctrl-Home and Ctrl-End, `ctrl+home` and `ctrl+end`, and Cmd-Up and Cmd-Down, `super+up` and `super+down`.

## Selecting

Hold Shift with a moving key to select as you move. Shift-Left and Shift-Right, `shift+left` and `shift+right`, select one character. So do Ctrl-Shift-B and Ctrl-Shift-F, `ctrl+shift+b` and `ctrl+shift+f`.

Shift-Option-Left and Shift-Option-Right, `alt+shift+left` and `alt+shift+right`, select one word. So do Shift-Alt-B and Shift-Alt-F, `alt+shift+b` and `alt+shift+f`.

Shift-Up and Shift-Down, `shift+up` and `shift+down`, select one row.

Shift-Home and Shift-End, `shift+home` and `shift+end`, select to the start and end of the row. Ctrl-Shift-E, `ctrl+shift+e`, selects to the end of the row too. Shift-Cmd-Left and Shift-Cmd-Right do the same. Depending on the terminal, they arrive as `shift+super+left` and `shift+super+right`, or as `shift+meta+left` and `shift+meta+right`, and both forms work.

There is no Ctrl-Shift-A for selecting to the start of the row, because Ctrl-Shift-A selects everything.

Shift-Option-Up and Shift-Option-Down, `alt+shift+up` and `alt+shift+down`, select to the start and end of the prompt. So do Ctrl-Shift-Home and Ctrl-Shift-End, `ctrl+shift+home` and `ctrl+shift+end`, and Shift-Cmd-Up and Shift-Cmd-Down, `shift+super+up` and `shift+super+down`.

Ctrl-Shift-A, `ctrl+shift+a`, selects the whole prompt. So do Cmd-A, `super+a`, and Shift-Cmd-A, `shift+super+a`.

Selected text is shown in inverse video. While text is selected, the status row says how many characters are selected.

## Deleting

On a Mac keyboard, Backspace is the key labelled "delete". This page calls it Backspace, and calls the key that deletes forwards "forward Delete".

Backspace, `backspace`, or Ctrl-H, `ctrl+h`, deletes the character before the insertion point.

Forward Delete, `delete`, or Ctrl-D, `ctrl+d`, deletes the character after it.

Option-Backspace, `alt+backspace`, or Ctrl-W, `ctrl+w`, deletes the word before the insertion point.

Option with forward Delete, `alt+delete`, or Alt-D, `alt+d`, deletes the word after it.

Ctrl-U, `ctrl+u`, deletes to the start of the row, and Ctrl-K, `ctrl+k`, deletes to its end.

When text is selected, each of these deletes the selection instead.

## Undo and redo

Ctrl-Z, `ctrl+z`, or Cmd-Z, `super+z`, undoes the last change.

Ctrl-Y, `ctrl+y`, redoes it. So do Ctrl-Shift-Z, `ctrl+shift+z`, and Shift-Cmd-Z, `shift+super+z`.

## Copy, cut and paste

With text selected, Ctrl-C, `ctrl+c`, copies it to the Mac clipboard. The text stays selected, and the status row says "Copied." Cmd-C, `super+c`, copies too.

With text selected, Ctrl-X, `ctrl+x`, or Cmd-X, `super+x`, cuts it. The status row says "Cut.", and one undo brings the text back. With nothing selected, Ctrl-X and Cmd-X do nothing.

To paste, use your terminal's own paste command, such as Cmd-V. The pasted text goes in as one block, and one undo removes it. New lines in it stay as new lines, and pasting never sends the prompt.

## New lines and sending

Enter, `enter`, sends the prompt. On an empty prompt, or one holding only spaces and new lines, Enter doesn't send. Until an agent is connected, sending keeps your prompt in the box, and the status row says that no agent is connected yet.

Ctrl-J, `ctrl+j`, starts a new line. It works in every terminal.

Shift-Enter, `shift+enter`, and Option-Enter, `alt+enter`, start a new line too, where your terminal supports them.

Tab does nothing for now.

## Clearing and quitting

With text in the prompt and nothing selected, Ctrl-C clears the prompt. The status row says "Prompt cleared. Ctrl-Z brings it back."

With an empty prompt, Ctrl-C asks first. The status row says "Press Ctrl-C again to quit.", and a second Ctrl-C quits. Any other key, a paste, or resizing the window cancels.

The key line at the bottom of the screen always says what Ctrl-C will do next: copy, clear or quit.

## Keys that depend on your terminal

### New lines

Ctrl-J is the new line key that works everywhere.

Shift-Enter needs a terminal that speaks the Kitty keyboard protocol, as Ghostty and `cmux` do. In other terminals, Shift-Enter arrives as a plain Enter and sends the prompt.

Option-Enter needs your terminal to send Option as Alt, unless the terminal translates it itself. In `cmux` it works without any setting.

### Option and Alt keys

Every Option and Alt key needs your terminal to send Option as Alt, unless the terminal translates the key itself. Most macOS terminals have a setting to send Option as Alt. In Terminal.app, the setting is labelled "Use Option as Meta key".

In `cmux`, Option with an arrow, with Enter or with Backspace reaches Chorale as an Alt key without any setting, as checked in `cmux`. Ghostty, which `cmux` is built on, says in its documentation that it sends Option with a key that types no character as Alt by default.

### Ctrl-Shift keys

Every Ctrl-Shift letter key needs a terminal that speaks the Kitty keyboard protocol. That means Ctrl-Shift-B, Ctrl-Shift-F, Ctrl-Shift-E, Ctrl-Shift-A and Ctrl-Shift-Z. Without the protocol, the terminal sends Ctrl-Shift and a letter just as it sends Ctrl and the letter. So Ctrl-Shift-B arrives as Ctrl-B, which moves and drops the selection.

Elsewhere, select with Shift and an arrow, which works in `cmux` and most terminals. Use Ctrl-Y to redo.

Ctrl-Shift-Home and Ctrl-Shift-End may not reach Chorale in Terminal.app. That hasn't been checked.

### Cmd keys

Cmd keys only work in a terminal that passes them through to the program. In `cmux`, Cmd-C, Cmd-X and Cmd-Z reach Chorale. Ctrl-C, Ctrl-X, Ctrl-Z and Ctrl-Y always work, so use those if a Cmd key does nothing.

In `cmux`, some Cmd and Option keys arrive in another form, because Ghostty translates them. Cmd-Left and Cmd-Right arrive as Ctrl-A and Ctrl-E. Option-Left and Option-Right arrive as Alt-B and Alt-F. Cmd-Backspace arrives as Ctrl-U. Each still does the same job. A Ghostty setup with its own key bindings may differ.

### Keys `cmux` keeps for itself

`cmux` keeps Cmd-Up, Cmd-Down and Cmd-A, so they never reach Chorale. Press Option-Up and Option-Down to move to the start and end of the prompt, and Ctrl-Shift-A to select everything.

### Select-all in Terminal.app

Terminal.app doesn't speak the Kitty keyboard protocol, so Ctrl-Shift-A doesn't reach Chorale there. No select-all key works in every terminal, because Ctrl-A has long meant the start of the line. In Terminal.app, press Option-Up, then Shift-Option-Down.

Both are Option keys, so they need Terminal.app to send Option as Alt. Whether they reach Chorale with its default settings hasn't been checked.

### Home, End and Delete

Home, End and forward Delete depend on your keyboard. On some keyboards, fn-Left, fn-Right and fn-Backspace arrive as plain Left, Right and Backspace. If so, use Ctrl-A, Ctrl-E and Ctrl-D instead.

Terminal.app's default profile may use Home and End to scroll its own window. So Home, End, Shift-Home and Shift-End may not reach Chorale there. That hasn't been checked. Ctrl-A and Ctrl-E move to the start and end of the row instead.

### Copying needs OSC 52

Chorale copies through OSC 52, the terminal code that sets the clipboard. Ghostty and `cmux` allow it by default. If your terminal has OSC 52 turned off, copying does nothing, even though the status row still says "Copied." Chorale can't tell when that happens.
