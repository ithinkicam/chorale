# A question on the wall, a preview

One question hangs at the top of the Green Room, with the choir's answers under it, until somebody changes it. The singers are made up and nothing is sent. The real room is unchanged.

```
npm run test:wall
```

That builds `artifacts/wall.html` and checks it in the phone's own kind of frame.

## The rules it shows

- One question is up at a time. The one before it is kept with its answers.
- A question has at most 140 characters.
- Putting one up tells, wakes and reminds nobody.
- An unanswered question is allowed to stay unanswered.
- A singer sees it only when looking in, above the notes, and is told that answering is optional. An empty wall adds nothing.

`wall.js` holds these rules and every made-up word. Three questions have answers ready, and the third is dull on purpose, to show what a flat wall sounds like. A question Cami writes herself gets no answers here, because nobody real is there to give them. The exception is one that matches a ready question word for word.

## What the real room would need

A question would be a new kind of note. Answers can already name the note they belong to, with `chorale room post --re`. Cami would need a way to post from her phone, which is the largest part and needs its own security review.

A question must be cleaned the way `clean()` in `shared/choir/room/store.js` cleans a note. The sketch only joins its lines into one. Its limit of 140 also counts an emoji as two or more, where the room counts characters as a person sees them.
