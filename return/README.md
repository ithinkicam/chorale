# Your shelf, for coming back to a project

A small shelf of projects for coming back after a few weeks away. Open one and it says where you stopped, what changed last, and the way back, which opens the project's own notes on the page. Chorale's own projects come from this repository. The phone can also show [projects kept elsewhere](#projects-kept-elsewhere), from a private selection.

It is on the phone, under "Projects" at the top of the list of agents. [The phone guide](../docs/phone.md#projects) says how it gets there. This folder also builds it as a page of its own, for looking at a change on the Mac first.

## Try it

```
npm ci
node return/build.js
```

That puts the page and its list in `artifacts/return`, and prints the command that serves it on this Mac. The page needs a server because it reads `projects.json` from beside itself.

The invented projects in `fixtures/` are only for tests. To see them, build them somewhere else:

```
node return/build.js return/fixtures/selection.json --out artifacts/return-made-up
```

## What the page does

- Projects sit under the state the singers gave them: under way, waiting, resting, done, then let go. Done and let go are folded. Within a state, the order is the selection's. The shelf never sorts by age, counts anything or says how long you have been away.
- "Something new here" marks a project whose "What changed last" says something else than when you last opened it in this browser. A folded group says ", with something new" beside its name when there is one inside. Nobody sets it, and opening the project clears it. A project you have never opened there has no mark.
- The way back opens the linked parts of the notes in place. Each names its file. Code and tables are left out, and it says so.
- Loose thoughts, and where the words came from, stay folded until you open them.
- A blank part says that nobody wrote it down. An entry that can't be read is left out, and the shelf says so.
- `page/pictures.js` matches drawings to project ids. A project with no drawing shows the first letter of its title.

## Passing thoughts

A thought, or half of one, is kept in this browser's own storage. Each project has its own, and the shelf has one that belongs to no project. None becomes a task, reaches a singer or enters the notes. You can remove one, clear them all, or put back what you just removed. Another browser, address or port has its own thoughts.

Each tab saves its own half-written thought, so typing in one never replaces another's. A new tab opens with the newest one waiting, and the next is there once that one is kept and the page opens again. If the browser can't save, the page says so as soon as you type.

## When a singer stops

The states are ours to keep. Whoever finishes a piece of work updates the project's `state` and notes in the same commit. A state is one of "under way", "waiting", "resting", "done" or "let go". "Waiting" means on someone, and the note under `stopped` says who. "Let go" means we stopped on purpose, and it carries no blame.

Update the note the project already has, in the place its record links to. Then build again.

The real projects each keep three short parts for this, "Where this stands", "What changed last" and "An easy way back in". The first is one paragraph of up to 400 characters, because the shelf cuts longer ones: what works, and what is unfinished. The second is one true sentence in the past tense. The third gives one small thing to open or try. All speak to the person coming back, as "you", and ask nothing of them. Check each claim against the code before writing it.

Don't write a second summary for the shelf, and don't put project words in the record. The record holds links and a name, so the note stays the only copy. Link to headings that are kept up to date, because the shelf repeats whatever is there.

A project with no suitable note can use one short Markdown file with the headings "Where we stopped", "What changed" and "Loose thoughts", as `fixtures/seed-shelf/plan.md` does.

## Project records

`selection.json` names the records to show, in shelf order. A record looks like this:

```
{
  "version": 1,
  "id": "chorale-green-room",
  "title": "The Green Room, the choir’s group chat",
  "returnLabel": "Find an easy way back in",
  "root": "checkout",
  "state": "resting",
  "stopped": "docs/green-room.md#where-this-stands",
  "changed": { "note": "docs/green-room.md#what-changed-last", "commits": ["shared/choir/room", "mobile/room/page.js"] },
  "ideas": ["docs/green-room.md#left-for-later"],
  "back": ["docs/green-room.md#an-easy-way-back-in"]
}
```

- `id` never changes, whatever happens to the title. Thoughts are kept under it.
- `state` is one of "under way", "waiting", "resting", "done" or "let go". A project without one sits above the rest with no heading. The real records all have one.
- `root` set to `checkout` reads links from the top of the git checkout. Without it, they start at the record's own folder.
- `stopped` takes the first paragraph or list item under a heading, or under the title when the link has no heading.
- `changed` holds a `note` link to the sentence to show, and the paths of the project's own `commits`, whose newest one gives the date. Leave the notes themselves out of those paths, or an edit to a note will look like work on the project.
  - With only `note`, no date is shown. That suits a project that is still only a plan.
  - With only `commits`, the first lines of the last three stand in for the sentence.
  - A plain link in place of all this shows that sentence, with the newest date of any linked file.
- `ideas` takes the list items there, or the first paragraph if there is no list. It can also name a behaviour list from `docs/behaviours/`, for what is planned or later. A project keeps the first eight.
- `back` lists the parts the way back opens. Without it, the way back opens `stopped`.

## Notes in the margin

Cami and the singers can leave notes beside any project on the shelf, including those kept elsewhere. A singer picking one up starts here:

```
chorale margins
chorale margins ID
chorale margins ID --add "The string is in the shed."
```

The first lists Chorale's own projects. The second says where one stands, what changed last, the way back and its record, and then its notes, oldest first. It can print private words, so keep it out of anything shared. The third leaves a note under the singer's own name, and refuses if Chorale can't tell who is asking.

A note is a thought to weigh. Leaving one tells nobody, starts nothing and goes into no prompt.

The phone uses `api/margins`, which always needs the Chorale grant:

- `GET api/margins?id=ID` gives `{"notes": [{"id", "author", "text", "at"}]}`, oldest first, with `at` in milliseconds.
- `POST api/margins` with `{"id", "text"}` keeps a note as Cami and gives the same answer. The same words again within two minutes are kept once.
- It answers 400 for anything malformed, 403 without the grant, 404 for a project the server doesn't know, 409 when a project has 500 notes, 413 over 4,000 characters, and 503 when files can't be read.

Each note is a private file of its own in `~/.local/share/chorale/margins`, in a folder named for the project's id. That is outside every checkout, so all of them see the same notes, and none can be committed by accident. Changing a project's id leaves its notes behind under the old one. Notes can't be edited or removed from the phone or the command. Any program on this Mac account could write a file there with any name on it, so a name is a label and not proof.

## Projects kept elsewhere

A private file on this Mac can choose projects from outside this repository, such as those in a wiki. The phone puts them on the same shelf, under their states and after Chorale's own. Nothing about them enters this repository or the built page.

The file is `~/.local/share/chorale/shelf/selection.json`, or `selection.json` in the folder that `CHORALE_SHELF` names. Without it, the shelf is as it was. The folder must have mode 0700 and the file 0600, and neither can be a link.

```
{
  "version": 1,
  "homes": { "wiki": "/whole/path/to/a/wiki", "studio": "/whole/path/to/another/folder" },
  "projects": [
    {
      "id": "pretend-garden",
      "title": "The pretend garden",
      "returnLabel": "Look at the bean bed",
      "state": "under way",
      "stopped": "wiki:home/garden.md#where-this-stands",
      "changed": { "note": "wiki:home/garden.md#what-changed-last", "commits": ["wiki:home/garden.md"] },
      "ideas": ["studio:ideas.md#garden"],
      "back": ["wiki:home/garden.md#an-easy-way-back-in"]
    }
  ]
}
```

`homes` gives each folder a short name. Every link starts with one, so projects can share a wiki and one project can reach into several homes. The other fields mean what they do in [Project records](#project-records), with three differences: every link names one heading, `commits` only gives the date and needs a `note` beside it, and there is no `root`. An `id` can't be one that Chorale's shelf uses.

To set it up, make the folder and the file, then check them:

```
mkdir -m 700 ~/.local/share/chorale/shelf
install -m 600 /dev/null ~/.local/share/chorale/shelf/selection.json
node return/own/read.js
```

The check names each project that will show, and says why any other won't. It prints none of their words. Add `--json` to see everything the phone would be given. That includes private words, so keep its output out of transcripts and notes.

Changes to the file or the notes show the next time the shelf is opened, with no build or restart. Notes are read as they are, committed or not, and "Where this was written down" says which. To take a project off, remove it from the file. To take them all off, move the file away. Thoughts already put down stay in the browser.

What a chosen heading holds is what the phone shows: up to 400 characters for `stopped` and `changed`, eight items for `ideas`, and all of each part in `back`. Links lose their addresses, and code and tables are left out. A note's own title isn't sent.

A part ends at the next heading, so a linked note must write every heading as a line starting with `#`, a space and its words. A note with an underlined, indented or HTML heading is refused whole, because the words under it could be taken for part of the one before. So is one whose code isn't plainly fenced: three marks to open, the same three to close. A line in bold is not a heading, and doesn't end a part.

Nothing looks for secrets, so choose headings whose words may be on the phone.

`return/own/read.js` reads them, and `return/own/api.js` answers the phone at `api/shelf`. The request carries no path, name or choice, and always needs the Chorale grant. When one project can't be read, the others still show and the page says that one is missing. The reason stays on the Mac. If the page says your other projects can't be read, run the check above to see why. Opening a project keeps its words in memory. Choosing a singer copies the title, relative link and safe project ID into an editable conversation draft. The browser saves that draft. Sending shares it with the singer and their provider. The browser stores each project's thoughts, and a short mark in place of its last change, to tell when there is something new.

## Whole notes

The phone can also read some notes whole. For Chorale's own projects those are the Markdown and text files a record links to. The list of projects, the record and the file all have to be just as they were last committed. A project kept elsewhere offers none until the private selection lists them, because a link to one heading shares only that heading:

```
"read": ["wiki:home/garden.md"]
```

Everything in a note listed there can be read on the phone. To see what a project offers, and why anything is held back, run:

```
node return/reader/read.js ID --check
```

The phone uses `api/reader`, which always needs the Chorale grant and only answers GET:

- `?id=ID` gives `{"documents": [{"key", "name", "place", "kind", "updated"}], "unread": 0}`. `unread` counts notes that are held back.
- `?id=ID&document=KEY` gives the same for one note, with its `text`. The key comes from the list, and is the only way to pick a note.
- `?agent=ADDRESS&path=PATH` gives `{"id", "key", "name", "place", "same"}` for a path written in a conversation. The path is only compared with the notes offered above, starting from that singer's folder. `same` is false when it points into another checkout of the repository, whose copy may differ.
- It answers 400 for anything else, 403 without the grant, 404 for whatever isn't offered, whether or not it exists, and 503 when the selection or a record can't be trusted.

A note is held back when it is over 512 KB, isn't UTF-8 text, is reached through a link or a hidden folder, or holds something shaped like a private key or a well-known kind of access token. That last check can't recognise an ordinary password, so don't list a note that has one. The words arrive as text and are never a page: whatever shows them must build it from text, not HTML.

## When something is wrong

A missing file, a renamed or repeated heading, an empty section, a repeated `id` or a mistake in a record stops the whole build. The errors name each record and link, and the earlier shelf stays as it was. `node return/build.js --check` says whether the built list still matches its notes, and writes nothing.

A link must stay inside its project and end in `.md` or `.json`. Hidden files are refused. The build calls no model, fetches nothing and opens only what is named.

## What it cannot tell

It can't know that a note, or its sentence about what changed, was not updated after later work. The phone build takes the selection, records and notes only as they were last committed, and stops at any other. `return/build.js` takes them as they are, for a look before committing. Neither looks for private material: whatever a linked part says is copied into the phone page, so link only to notes that may be shown there.

## Check it

```
node --test return/index/*.test.js return/own/*.test.js
npm run test:return
```

`npm test` runs the first of these too. The second needs Chrome, and so does `return/check-phone.js`, which checks the shelf inside the phone page and is part of `npm run test:phone`. So is `return/own/check.js`, which takes an invented wiki through the real server to the phone page. The local one opens the real shelf at 320 and 1280 pixels wide with normal and doubled text, and puts screenshots in `artifacts/return-shots`.
