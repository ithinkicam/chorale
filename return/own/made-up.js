// An invented wiki and a second home for the checks, outside this repository.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { temporary } from "../../tests/tidy/temporary.js";

export function write(path, body, mode) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof body === "string" ? body : JSON.stringify(body), { mode });
}

const garden = `# SECRET-TITLE of the note

SECRET-INTRO is not under any heading that was chosen.

## Where this stands

The **beans** are up, and the trellis is half built. See [the shop](https://shop.example/private).

## What changed last

You moved the trellis to the sunny wall.

## An easy way back in

Look at the bean bed first.

- Then the trellis
- Then the kettle

## Money

SECRET-MONEY was never chosen.
`;

/** Two projects that share a wiki. The second also has ideas in another home. */
export function world() {
  const root = temporary("chorale-own"), folder = join(root, "shelf"), wiki = join(root, "wiki"), studio = join(root, "studio");
  write(join(wiki, "home/garden.md"), garden);
  write(join(wiki, "shared/quilt.md"), "# The pretend quilt\n\n## Stopped\n\nTwelve squares are cut.\n\n## Changed\n\nThe border is blue now.\n");
  write(join(wiki, "home/diary.md"), "# Diary\n\n## Today\n\nSECRET-DIARY\n");
  write(join(studio, "ideas.md"), "# Ideas\n\n## Quilt\n\n- A pocket for a button\n- Stars on the back\n");
  const git = (...args) => execFileSync("git", ["-C", wiki, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], {
    env: { PATH: process.env.PATH, HOME: root, GIT_COMMITTER_DATE: "2020-02-03T12:00:00" }, stdio: "ignore",
  });
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "SECRET-SUBJECT");
  const selection = {
    version: 1,
    homes: { wiki, studio },
    projects: [
      {
        id: "pretend-garden", title: "The pretend garden", state: "under way", returnLabel: "Look at the bean bed",
        stopped: "wiki:home/garden.md#where-this-stands",
        changed: { note: "wiki:home/garden.md#what-changed-last", commits: ["wiki:home/garden.md"] },
        back: ["wiki:home/garden.md#an-easy-way-back-in"],
      },
      {
        id: "pretend-quilt", title: "The pretend quilt", state: "resting", returnLabel: "Count the squares",
        stopped: "wiki:shared/quilt.md#stopped", changed: "wiki:shared/quilt.md#changed", ideas: ["studio:ideas.md#quilt"],
      },
    ],
  };
  const file = join(folder, "selection.json");
  mkdirSync(folder, { mode: 0o700 });
  const select = (value) => write(file, value, 0o600);
  select(selection);
  return { root, folder, file, wiki, studio, selection, select };
}
