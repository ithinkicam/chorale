// Finds the files that words name. Nothing is asked of the Mac here.
const fileNamed = /(?<![\w@.:/~-])(?:(?:~|\.{1,2})?\/)?(?:[\p{L}\p{N}_@.+-]+\/)*[\p{L}\p{N}_@.+-]+\.(?:md|txt)(?::\d+(?::\d+)?|#[\p{L}\p{N}_-]+)?(?![\p{L}\p{N}_/])/giu;
const onlyFile = /^(?!\w+:\/\/)[^\n<>"`*?|]{1,1000}\.(?:md|txt)(?::\d+(?::\d+)?|#[\p{L}\p{N}_-]+)?$/iu;

/** A written path, and the heading it names if it does. A line number is left off. */
export function fileParts(written) {
  const [, path, heading = ""] = /^(.*?)(?:(?::\d+){1,2}|#(.*))?$/s.exec(written.trim());
  return { path, heading };
}
/** `.` and `..` taken out of a path that starts at the top of its folder. */
function tidyPath(path) {
  const parts = [];
  for (const part of path.split("/"))
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  return parts.join("/");
}
const afterHome = (place) => place.replace(/^[a-z][a-z0-9-]*:/, "");

/** The one document among `documents` that a path means, or undefined. `base` is the place it was written in. */
export function documentNamed(documents, path, base) {
  const only = (test) => {
    const found = documents.filter(test);
    return found.length === 1 ? found[0] : undefined;
  };
  const same = only(({ place }) => place === path);
  if (same) return same;
  if (/^(?:~?\/)/.test(path)) return only(({ place }) => path.endsWith("/" + afterHome(place)));
  if (base) {
    const [home] = /^(?:[a-z][a-z0-9-]*:)?/.exec(base), folder = afterHome(base).split("/").slice(0, -1).join("/");
    const beside = home + tidyPath(folder + "/" + path);
    const near = only(({ place }) => place === beside);
    if (near) return near;
  }
  return only(({ place }) => afterHome(place) === tidyPath(path));
}

/**
 * Makes the files named inside `root` things to tap. `from` says where the words
 * are: `{ agent }` for a conversation, or `{ project, base }`.
 */
function openable(root, from) {
  const way = (path, ...inside) => {
    // A real button can't wrap in the middle of a sentence.
    const el = document.createElement("span");
    el.className = "open-file";
    el.tabIndex = 0;
    el.setAttribute("role", "button");
    el.append(...inside);
    el.file = { path, from };
    return el;
  };
  for (const el of root.querySelectorAll("[data-path]"))
    if (onlyFile.test(el.dataset.path)) {
      const open = way(el.dataset.path, ...el.childNodes);
      open.classList.add(...el.classList);
      el.replaceWith(open);
    }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) =>
    node.nodeType === Node.TEXT_NODE ? NodeFilter.FILTER_ACCEPT
    : node.matches("a, button, summary, textarea, .open-file, .path, code.block") ? NodeFilter.FILTER_REJECT
    : NodeFilter.FILTER_SKIP);
  const texts = [];
  while (walker.nextNode()) texts.push(walker.currentNode);
  for (const node of texts) {
    const { data, parentElement } = node;
    if (parentElement.localName === "code" && parentElement.childNodes.length === 1) {
      if (onlyFile.test(data)) node.replaceWith(way(data, data));
      continue;
    }
    const parts = [];
    let done = 0;
    for (const { 0: path, index } of data.matchAll(fileNamed)) {
      parts.push(data.slice(done, index), way(path, path));
      done = index + path.length;
    }
    if (done) node.replaceWith(...[...parts, data.slice(done)].filter((one) => one !== ""));
  }
  return root;
}
