# Who's on what, a preview

Who is working on what together, who has only been asked, and what they finished. The singers are made up. Nothing here reads a real conversation or changes the live app.

```
npm run test:together
```

That builds `artifacts/together.html` and checks it in Chrome.

## Three ways to look

- **Work** lists each piece still going, with everyone who has a part of it. An ask nobody picked up has an empty place where a face would be.
- **Singers** gives one line each: the piece, who else has a part, and whether they are working now. Tapping a name shows where that singer left off, then what others did since. This is the [music stand](../../../docs/architecture/music-stand.md)'s idea, seen from the work.
- **Done** says who did what, and whether any of that piece is still going.

"How we know" opens every step behind a card, with its time and where it came from.

## The rules

`together.js` holds them, and `tests/choir/phone/page/together.test.js` checks them.

- An ask is only an ask until the singer who was asked picks it up.
- Only the singer who has a part can finish it.
- Parts overlap. One can ship while the singer who began it is still trying something else.
- A thought in the margin never becomes a job.
- "Working now" is what Herdr sees. It never says on what. A singer who hasn't said shows as "Hasn't said". One whose parts have all ended shows as "Nothing open".
- Another singer's words are never put under a singer's own name.
- Nobody declares a whole piece done, so the page says "Nothing here is still open".
- No scores, counts or rankings of singers.

## What real singers already leave behind

- **Messages.** Herdr puts the sender on every message one singer sends another. That shows who asked whom. It doesn't show whether anybody took it on.
- **Helpers.** Herdr knows which singer started a helper's terminal.
- **Status.** Herdr knows who is running a turn.
- **Commits.** They say what changed and when, but not which singer did it. Every commit carries Cami's name, and the last line names only a model.

So asking is nearly free to show. Picking up and finishing are missing. They need one short line from the singer, during a turn that is already running, as `chorale left` does for a bookmark. How that line is written and kept isn't settled, and belongs with the music stand's record of events.

Message text stays private. A real version would show only the short line a singer chose to write.

## For Cami

Does Work or Singers answer the question first? Is "Hasn't said" useful, or noise?
