import { renderMarkdownReact, type MarkdownComponents } from "@tanstack/markdown/react";
import { cn } from "cn";
import {
  Children,
  createContext,
  Fragment,
  isValidElement,
  useContext,
  useMemo,
  type ComponentPropsWithoutRef,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { markdownExtensions } from "./extensions";
import { highlightMarkdownCode } from "./highlighter";
import {
  isFootnoteHash,
  isPath,
  isSafeLocalFile,
  localFileParts,
  safeUrlTransform,
  splitLocalFilePaths,
  tokenizeUserLinks,
  webURL,
} from "./links";
import "./highlight-midnight.css";
import "./message-body.css";

export interface MessageBodyProps {
  text: string;
  /** True for Cami's messages: preserves typed syntax verbatim, linking only web URLs and safe local paths. */
  isUser?: boolean;
  /** Optional handler for safe local `.md`/`.txt` references. When omitted, paths display safely without acting as buttons. */
  onOpenFile?: (path: string) => void;
  className?: string;
}

function textContentOf(node: ReactNode): string {
  let out = "";
  Children.forEach(node, (child) => {
    if (typeof child === "string" || typeof child === "number") out += String(child);
    else if (isValidElement<{ children?: ReactNode }>(child)) out += textContentOf(child.props.children);
  });
  return out;
}

function renderFileSpan(
  path: string,
  label: ReactNode,
  onOpenFile?: (path: string) => void,
  key?: string | number,
): ReactNode {
  const interactive = !!onOpenFile && isSafeLocalFile(path);
  if (!interactive) {
    return (
      <span key={key} className="file" data-path={path}>
        {label}
      </span>
    );
  }
  const open = () => onOpenFile?.(path);
  const onKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    open();
  };
  return (
    <span
      key={key}
      role="button"
      tabIndex={0}
      className="file open-file"
      data-path={path}
      onClick={open}
      onKeyDown={onKeyDown}
    >
      {label}
    </span>
  );
}

/** One file named outside a message, such as where some words came from. */
export const FileName = ({ path, onOpenFile }: { path: string; onOpenFile?: (path: string) => void }) => renderFileSpan(path, path, onOpenFile);

function makeHeading(depth: number) {
  const level = Math.min(depth + 1, 6);
  return function Heading({ children, id }: ComponentPropsWithoutRef<"h1">) {
    return (
      <span id={id} className="heading" role="heading" aria-level={level}>
        {children}
      </span>
    );
  };
}

const headingComponents = {
  h1: makeHeading(1),
  h2: makeHeading(2),
  h3: makeHeading(3),
  h4: makeHeading(4),
  h5: makeHeading(5),
  h6: makeHeading(6),
};

const InLinkContext = createContext(false);
const InPreContext = createContext(false);

function CheckboxInput(props: ComponentPropsWithoutRef<"input">) {
  if (props.type !== "checkbox") return <input {...props} />;
  return (
    <span className="box" role="img" aria-label={props.checked ? "Done" : "To do"}>
      {props.checked ? "☑" : "☐"}
    </span>
  );
}

function stripCheckboxSpace(children: ReactNode): ReactNode {
  const items = Children.toArray(children);
  if (
    items.length >= 2 &&
    isValidElement(items[0]) &&
    items[0].type === CheckboxInput &&
    items[1] === " "
  ) {
    return [items[0], ...items.slice(2)];
  }
  return children;
}

function Paragraph({ children }: ComponentPropsWithoutRef<"p">) {
  return <span className="para">{stripCheckboxSpace(children)}</span>;
}

function ListItem({ children, ...rest }: ComponentPropsWithoutRef<"li">) {
  return <li {...rest}>{stripCheckboxSpace(children)}</li>;
}

function CodeElement({ className, ...rest }: ComponentPropsWithoutRef<"code">) {
  const inPre = useContext(InPreContext);
  const classes = inPre ? cn("block", className) : className;
  return <code {...rest} className={classes} />;
}

function SafeImage({ src, alt }: ComponentPropsWithoutRef<"img">) {
  const inLink = useContext(InLinkContext);
  const words = "Image" + (alt ? ": " + alt : "");
  const target = typeof src === "string" ? src : "";
  // Never load remote images: avoids leaking reads and respects strict img-src CSP.
  if (inLink) return <>{words}</>;
  if (webURL(target)) {
    return (
      <a href={target} target="_blank" rel="noopener noreferrer">
        {words}
      </a>
    );
  }
  return isPath(target) ? <>{words} ({target})</> : <>{words}</>;
}

function makeComponents(onOpenFile?: (path: string) => void): MarkdownComponents {
  return {
    ...headingComponents,
    p: Paragraph,
    li: ListItem,
    code: CodeElement,
    a: ({ href, title, children, ...rest }) => {
      const target = typeof href === "string" ? href : "";
      const wrapped = <InLinkContext value={true}>{children}</InLinkContext>;
      if (webURL(target)) {
        return (
          <a href={target} title={title} target="_blank" rel="noopener noreferrer">
            {wrapped}
          </a>
        );
      }
      if (isFootnoteHash(target)) {
        return (
          <a {...rest} href={target} title={title}>
            {wrapped}
          </a>
        );
      }
      if (isPath(target)) {
        const { path, basename } = localFileParts(target);
        const labelText = textContentOf(children);
        const said = basename.length > 0 && labelText.includes(basename);
        return (
          <>
            {renderFileSpan(path, children, onOpenFile)}
            {said ? null : <span className="path"> ({path})</span>}
          </>
        );
      }
      return <>{children}</>;
    },
    img: SafeImage,
    pre: ({ className, children, ...rest }) => {
      const lang = String((rest as Record<string, unknown>)["data-lang"] ?? "");
      const label =
        lang === "mermaid"
          ? "Diagram, as written"
          : lang && lang !== "plaintext"
            ? `Code block (${lang})`
            : "Code block";
      return (
        <span className="wide" tabIndex={0} role="group" aria-label={label}>
          <pre {...rest} className={className?.split(/\s+/).includes("tm-code") ? className : cn("tm-code", className)}>
            <InPreContext value={true}>{children}</InPreContext>
          </pre>
        </span>
      );
    },
    table: ({ children }) => (
      <span className="wide" tabIndex={0} role="group" aria-label="Table">
        <table>{children}</table>
      </span>
    ),
    input: CheckboxInput,
    "local-file": (props: { "data-path"?: string; children?: ReactNode }) =>
      renderFileSpan(props["data-path"] ?? "", props.children, onOpenFile),
  };
}

function renderUserText(text: string, onOpenFile?: (path: string) => void): ReactNode[] {
  return tokenizeUserLinks(text).map((part, i) => {
    const key = `u-${i}`;
    if (part.kind === "link") {
      return (
        <a key={key} href={part.href} target="_blank" rel="noopener noreferrer">
          {part.label}
        </a>
      );
    }
    const segments = splitLocalFilePaths(part.text);
    if (segments.length === 1 && segments[0].kind === "text") {
      return <Fragment key={key}>{part.text}</Fragment>;
    }
    return (
      <Fragment key={key}>
        {segments.map((seg, j) =>
          seg.kind === "file"
            ? renderFileSpan(seg.path, seg.path, onOpenFile, `${key}-f${j}`)
            : <Fragment key={`${key}-t${j}`}>{seg.text}</Fragment>,
        )}
      </Fragment>
    );
  });
}

/**
 * Renders conversation message bodies with @tanstack/markdown/react and
 * @tanstack/highlight using build-time Midnight theme CSS, strict link safety,
 * and an escaped plain-text fallback on error.
 */
export function MessageBody({
  text,
  isUser = false,
  onOpenFile,
  className,
}: MessageBodyProps) {
  const safeText = typeof text === "string" ? text : String(text ?? "");
  const components = useMemo(() => makeComponents(onOpenFile), [onOpenFile]);
  let body: ReactNode;
  let fallback = false;
  try {
    body = isUser
      ? renderUserText(safeText, onOpenFile)
      : renderMarkdownReact(safeText, {
          allowHtml: false,
          // Made from a singer's words, an ID could be one the page already uses.
          headingIds: false,
          extensions: markdownExtensions,
          highlighter: highlightMarkdownCode,
          urlTransform: safeUrlTransform,
          components,
        });
  } catch (error) {
    if (typeof globalThis.reportError === "function") globalThis.reportError(error);
    fallback = true;
    body = safeText;
  }
  return (
    <span className={cn("chorale-md", fallback && "chorale-md__fallback", className)}>
      {body}
    </span>
  );
}
