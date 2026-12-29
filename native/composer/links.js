const control = /[\x00-\x1f\x7f]/;
function normalize(path) {
  const parts = [];
  for (const p of path.split("/")) {
    if (!p || p === ".") continue;
    if (p === "..") parts.pop();
    else parts.push(p);
  }
  return "/" + parts.join("/");
}
export function route(url, base) {
  if (typeof url !== "string" || !url || control.test(url)) return null;
  if (/^https?:\/\//i.test(url)) {
    if (!/^https?:\/\/[^\s/?#:@]+(?::\d+)?(?:[/?#]|$)/i.test(url)) return null;
    try {
      if (control.test(decodeURIComponent(url))) return null;
    } catch {
      return null;
    }
    return { kind: "web", url };
  }
  if (
    base === null ||
    typeof base !== "string" ||
    !base.startsWith("/") ||
    control.test(base)
  )
    return null;
  let path = url.split("#")[0];
  if (/^file:/i.test(path)) {
    if (!/^file:\/\/\//i.test(path)) return null;
    path = path.slice(7);
  } else if (/^[a-z][a-z\d+.-]*:/i.test(path) || path.startsWith("//"))
    return null;
  try {
    path = decodeURIComponent(path);
  } catch {
    return null;
  }
  if (!path || control.test(path) || path.includes("?")) return null;
  path = normalize(path.startsWith("/") ? path : `${base}/${path}`);
  const extension = path.match(/\.([a-z]+)$/i)?.[1].toLowerCase();
  const kind = ["md", "markdown"].includes(extension)
    ? "markdown"
    : ["html", "htm"].includes(extension)
      ? "html"
      : ["png", "jpg", "jpeg", "gif", "tiff", "webp"].includes(extension)
        ? "image"
        : null;
  return kind ? { kind, path } : null;
}
export function references(text, base) {
  if (typeof text !== "string") return [];
  const results = [],
    seen = new Set();
  let fenced = false;
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const re =
      /!?\[[^\]]*\]\((?:<([^>]+)>|([^\s)]+))(?:\s+[^)]*)?\)|`([^`]+)`/g;
    for (const match of line.matchAll(re)) {
      const item = route(match[1] || match[2] || match[3], base);
      if (item && item.kind !== "web" && !seen.has(item.path)) {
        seen.add(item.path);
        results.push(item);
        if (results.length === 5) return results;
      }
    }
  }
  return results;
}

// Only reconstruct basic reading markup. Leave scripts, styles, embedded
// resources and all source attributes to the browser.
export function staticHtml(source) {
  const text = source
    .replace(/<!--[^]*?-->/g, "")
    .replace(
      /<(head|script|style|iframe|object|svg|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
      "",
    );
  return text.replace(/<[^>]*>|</g, (token) => {
    const tag =
      /^<(\/?)(p|h[1-6]|ol|ul|li|br|hr|pre|code|em|strong|i|b|blockquote|table|tr|td|th|div|section|article)(?=[\s/>])/i.exec(
        token,
      );
    if (!tag) return token === "<" ? "&lt;" : "";
    return "<" + tag[1] + tag[2].toLowerCase() + ">";
  });
}
