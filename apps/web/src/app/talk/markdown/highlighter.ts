import { createHighlighter } from "@tanstack/highlight/core";
import { css } from "@tanstack/highlight/languages/css";
import { diff } from "@tanstack/highlight/languages/diff";
import { go } from "@tanstack/highlight/languages/go";
import { html } from "@tanstack/highlight/languages/html";
import { js } from "@tanstack/highlight/languages/js";
import { json } from "@tanstack/highlight/languages/json";
import { jsx } from "@tanstack/highlight/languages/jsx";
import { markdown } from "@tanstack/highlight/languages/markdown";
import { mermaid } from "@tanstack/highlight/languages/mermaid";
import { plaintext } from "@tanstack/highlight/languages/plaintext";
import { python } from "@tanstack/highlight/languages/python";
import { rust } from "@tanstack/highlight/languages/rust";
import { shell } from "@tanstack/highlight/languages/shell";
import { sql } from "@tanstack/highlight/languages/sql";
import { toml } from "@tanstack/highlight/languages/toml";
import { ts } from "@tanstack/highlight/languages/ts";
import { tsx } from "@tanstack/highlight/languages/tsx";
import { yaml } from "@tanstack/highlight/languages/yaml";
import { createTanStackMarkdownHighlighter } from "@tanstack/highlight/markdown";

export const codeHighlighter = createHighlighter({
  fallbackLanguage: "plaintext",
  languages: [
    plaintext,
    js,
    jsx,
    ts,
    tsx,
    json,
    css,
    html,
    markdown,
    mermaid,
    shell,
    python,
    rust,
    go,
    sql,
    yaml,
    toml,
    diff,
  ],
});

export const highlightMarkdownCode = createTanStackMarkdownHighlighter(codeHighlighter);
