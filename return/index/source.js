// Reads one linked note from inside a project, and says which revision it was.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";

const LARGEST = 512 * 1024;

/** The top of the git checkout holding this folder. */
export function checkout(folder) {
  for (let at = folder; ; at = dirname(at)) {
    if (existsSync(join(at, ".git"))) return at;
    if (at === dirname(at)) throw Error("asks for its checkout, and is not in one");
  }
}

/** Every checkout of the repository a folder is in. */
export const checkouts = (root) =>
  (git(root, "worktree", "list", "--porcelain", "-z") ?? "").split("\0").filter((line) => line.startsWith("worktree ")).map((line) => line.slice(9));

function git(folder, ...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  try {
    return execFileSync("git", ["--no-optional-locks", "--literal-pathspecs", "-C", folder, ...args], {
      encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

/** The commit that last changed the file, or when it was saved if git can't vouch for it. */
function revision(file, bytes) {
  const folder = dirname(file), name = basename(file);
  const [commit, date] = (git(folder, "log", "-1", "--no-show-signature", "--format=%h %cs", "--", name) ?? "").split(" ");
  if (commit && git(folder, "status", "--porcelain", "--", name) === "") return { date, words: `committed ${date} at ${commit}` };
  // Swedish dates are ISO dates, in local time like git's.
  const saved = statSync(file).mtime.toLocaleDateString("sv-SE");
  const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 8);
  return { date: saved, words: `${commit ? "with uncommitted edits" : "not in git"}, saved ${saved}, content ${hash}` };
}

/** Refuses a file whose bytes are not exactly the ones last committed. */
export function vouched(path, bytes) {
  const file = realpathSync(path);
  const kept = git(dirname(file), "rev-parse", "--verify", "--quiet", `HEAD:./${basename(file)}`);
  if (!kept) throw Error("isn't committed, so nobody has reviewed it");
  // What a link leads to can be committed without anyone having put it here.
  const asked = resolve(path), root = checkout(dirname(asked));
  if (file !== join(realpathSync(root), relative(root, asked))) throw Error("goes through a link");
  if (kept !== createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex")) throw Error("was edited since its last commit");
}

/** The newest commits that touched any of these paths, newest first. */
export function commits(root, paths, most) {
  if (!paths.length || !paths.every((path) => typeof path === "string" && path && !path.startsWith("/") && !hidden(path)))
    throw Error("needs plain paths inside the project");
  const found = git(root, "log", `-${most}`, "--no-merges", "--no-show-signature", "--format=%h%x09%cs%x09%s", "--", ...paths);
  if (!found) throw Error(`no commit touches ${paths.join(", ")}`);
  return found.split("\n").map((line) => {
    const [id, date, ...subject] = line.split("\t");
    return { id, date, subject: subject.join(" ") };
  });
}

const hidden = (path) => path.split(/[/\\]/).some((part) => part.startsWith("."));

/**
 * The text of the note at `path` under `root`. Only a Markdown or JSON file
 * that really is inside the project, hidden folders excepted, is opened.
 * With `committed`, it must also be just as it was last committed.
 */
export function read(root, path, committed) {
  if (path.startsWith("/") || hidden(path)) throw Error("is not a plain path inside the project");
  let file;
  try {
    file = realpathSync(join(root, path));
  } catch {
    throw Error("is missing");
  }
  const inside = relative(realpathSync(root), file);
  if (inside.startsWith("..") || inside.startsWith(sep) || hidden(inside)) throw Error("leads outside the project");
  const kind = extname(file).toLowerCase();
  if (kind !== ".md" && kind !== ".json") throw Error("is not a Markdown or JSON file");
  const stats = statSync(file);
  if (!stats.isFile()) throw Error("is not a file");
  if (stats.size > LARGEST) throw Error("is too large to be a note");
  const bytes = readFileSync(file);
  if (committed) vouched(file, bytes);
  return { kind, text: bytes.toString("utf8"), ...revision(file, bytes) };
}
