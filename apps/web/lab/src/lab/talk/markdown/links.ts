// Pure URL and local file path guards reused across @tanstack/markdown urlTransform,
// custom link components, and plain user messages.

const linkSyntax =
  /(?<fence>^[ \t>]*(?<mark>`{3,}(?=[^`\n]*$)|~{3,})[^\n]*(?:\n[\s\S]*?(?:^[ \t>]*\k<mark>[`~]*[ \t]*$|(?![\s\S]))|(?![\s\S])))|(?<code>(?<tick>`+)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\k<tick>(?!`)|`+)|(?<escape>\\[\s\S])|(?<md>!?\[(?<label>(?:[^\[\]\n]|\[[^\[\]\n]*\])*)\]\()|(?<url>(?<![a-z0-9+-])https?:\/\/[^\s<>"`]+)/gim;

const fileNamed =
  /(?<![\w@.:/~-])(?:(?:~|\.{1,2})?\/)?(?:[\p{L}\p{N}_@.+-]+\/)*[\p{L}\p{N}_@.+-]+\.(?:md|txt)(?::\d+(?::\d+)?|#[\p{L}\p{N}_-]+)?(?![\p{L}\p{N}_/])/giu;

const onlyFile =
  /^(?!\w+:\/\/)[^\n<>"`*?|]{1,1000}\.(?:md|txt)(?::\d+(?::\d+)?|#[\p{L}\p{N}_-]+)?$/iu;

/** Accepts only https URLs without embedded credentials or control chars. */
export function webURL(url: string): boolean {
  if (!/^https:\/\/(?![^\/\\?#]*@)/i.test(url) || /[\p{Cc}\p{Cf}]/u.test(url)) {
    return false;
  }
  return URL.canParse(url);
}

/** True for local/relative file-like paths, excluding non-file URI schemes. */
export function isPath(href: string): boolean {
  if (/[\p{Cc}\p{Cf}]/u.test(href)) return false;
  return (
    /^(?:file:\/\/|~?\/|\.{0,2}\/|[\w@.-]+(?:\/|\.\w+(?:[:#]|$)))/.test(href) &&
    !/^\w+:(?!\/\/|\d)/.test(href)
  );
}

/** True when a path points to a safe local `.md` or `.txt` file reference. */
export function isSafeLocalFile(path: string): boolean {
  if (/[\p{Cc}\p{Cf}]/u.test(path)) return false;
  return onlyFile.test(path);
}

/** True for internal footnote anchor hashes emitted by @tanstack/markdown. */
export function isFootnoteHash(href: string): boolean {
  return /^#user-content-fn(?:ref)?-[a-z0-9_-]+$/i.test(href);
}

/** Strips `file://` and safely percent-decodes a local file link. */
export function localFileParts(href: string): { path: string; basename: string } {
  let path = href.replace(/^file:\/\//i, "");
  try {
    path = decodeURI(path);
  } catch {
    // Keep stray percent signs as literal characters.
  }
  const basename = (path.split("/").at(-1) ?? "").replace(/[:#].*$/, "");
  return { path, basename };
}

/**
 * Policy passed to @tanstack/markdown's `urlTransform`.
 * Rejects unsafe schemes, credentials, mailto, and control characters by returning `null`.
 */
export function safeUrlTransform(url: string, kind: "link" | "image"): string | null {
  const trimmed = url.trim();
  if (!trimmed || /[\p{Cc}\p{Cf}]/u.test(trimmed)) return null;
  if (webURL(trimmed)) return trimmed;
  if (kind === "link" && isFootnoteHash(trimmed)) return trimmed;
  if (isPath(trimmed)) return trimmed;
  return null;
}

export function trimURL(url: string): string {
  const count = (ch: string) => url.split(ch).length;
  const openers: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
  for (;;) {
    const last = url.at(-1);
    if (!last) return url;
    const open = openers[last];
    if (/[.,;:!?'*_~…。，”’]/.test(last) || (open && count(last) > count(open))) {
      url = url.slice(0, -1);
    } else {
      return url;
    }
  }
}

function closingParen(text: string, from: number): number {
  for (let i = from, depth = 0; i < text.length && text[i] !== "\n"; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && !depth--) return i;
  }
  return -1;
}

export type UserLinkPart =
  | { kind: "text"; text: string }
  | { kind: "link"; href: string; label: string };

/** Keeps user text verbatim, converting only valid web URLs and links. */
export function tokenizeUserLinks(text: string): UserLinkPart[] {
  const out: UserLinkPart[] = [];
  const syntax = new RegExp(linkSyntax);
  let done = 0;
  const pushText = (slice: string) => {
    if (slice) out.push({ kind: "text", text: slice });
  };
  const add = (from: number, to: number, href: string, label: string) => {
    pushText(text.slice(done, from));
    out.push({ kind: "link", href, label });
    done = to;
  };
  for (let match: RegExpExecArray | null; (match = syntax.exec(text)); ) {
    const { md, label, url } = match.groups ?? {};
    if (url) {
      const href = trimURL(url);
      if (webURL(href)) add(match.index, match.index + href.length, href, href);
    } else if (md) {
      const end = closingParen(text, syntax.lastIndex);
      if (end < 0) continue;
      const href = text
        .slice(syntax.lastIndex, end)
        .match(/^\s*<?([^\s<>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*$/)?.[1];
      syntax.lastIndex = end + 1;
      if (md[0] !== "!" && label && href && webURL(href)) {
        add(match.index, end + 1, href, label);
      }
    }
  }
  pushText(text.slice(done));
  return out;
}

export type FilePathPart =
  | { kind: "text"; text: string }
  | { kind: "file"; path: string };

/** Splits plain inline text around safe `.md`/`.txt` file references. */
export function splitLocalFilePaths(text: string): FilePathPart[] {
  const out: FilePathPart[] = [];
  let done = 0;
  for (const match of text.matchAll(fileNamed)) {
    const path = match[0];
    const index = match.index ?? 0;
    if (!isSafeLocalFile(path)) continue;
    if (index > done) out.push({ kind: "text", text: text.slice(done, index) });
    out.push({ kind: "file", path });
    done = index + path.length;
  }
  if (done < text.length) out.push({ kind: "text", text: text.slice(done) });
  return out;
}
