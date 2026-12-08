# Tool call content

The service passes on what each tool call changed or printed, so the screen can show it. Each line below is a behaviour Cami approved. A test of the same name proves it, and holds the exact values. `make scenarios` fails if a built behaviour has no passing test.

## Built

- **A diff, a text and an image.** A tool call's content arrives as items, in order: a diff with its path, old text and new text, then a text, then an "other" item that names what it was, such as an image.
- **A diff without old text.** When the agent gives no old text, the diff item has none, and that means only that none was given.
- **Content is sent when it changes.** The first event for a tool call carries its content. An update that only changes the status carries none, and an update that replaces the content carries the new content.
- **A tool call reported without content.** Its first event has an empty content list.
- **An update that empties the content.** It carries an empty list, so the client knows the content is now empty.
- **Content is replayed the same after a restart.** After the service restarts, replaying the session gives the same content in the same events.
- **A plan to approve.** A permission request carries the plan text, and its options in the order Claude Code gave them, with their identifiers and kinds unchanged.
- **A request without content of its own.** The request carries the tool call's latest content, and no extra tool call event appears.
- **A long output is cut in the middle.** Each text is at most 64 KiB once encoded. The start and end are kept, with a line saying how many bytes were left out.

## Not built yet

- **Escaped characters count at their encoded size.** The limit is measured on the JSON the client receives.
- **Too many items.** An event keeps its first 16 items, and says how many it left out.
- **A long title is cut.** The event says its title was cut, and the list of waiting approvals shows the same title.
- **The largest event fits.** Even a worst-case event comes to at most 4 MiB.
- **A long tool call identifier.** An identifier over 256 bytes is replaced by "chorale-" and a short hash, the same everywhere it appears.
- **Escape sequences in a reply are stripped.** Escape codes and control characters are removed from replies. New lines and tabs stay.
- **Escape sequences in a permission request are stripped.** The same goes for titles, content and option names. Identifiers pass through unchanged.
- **The subscription says where the replay ends.** Subscribing returns the number of the session's last event, so the screen knows when it has caught up.
- **The replay's end while events stream.** That number arrives before any event, even while Claude is still replying.
- **A past session's replay ends at its last event.** A stopped session's replay ends at its final event.
