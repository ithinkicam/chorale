// The whole vocabulary of a singer-made view. A spec is data: text and numbers only,
// with no markup, links, styles or handlers. Anything outside this list refuses the view.

export type Block =
  | { type: "text"; text: string }
  | { type: "singer"; name: string; caption: string }
  | { type: "checklist"; label: string; items: string[] }
  | { type: "choice"; label: string; options: string[] }
  | { type: "progress"; label: string; value: number };

export type ViewSpec = { version: 1; by: string; title: string; blocks: Block[] };

export type Parsed = { ok: true; view: ViewSpec } | { ok: false; reason: string };

class Refusal extends Error {}

function fields(value: unknown, keys: string[], where: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Refusal(`${where} must be an object.`);
  const extra = Object.keys(value).find((key) => !keys.includes(key));
  if (extra !== undefined) throw new Refusal(`${where} has an unknown field, “${extra.slice(0, 40)}”.`);
  return value as Record<string, unknown>;
}

function words(value: unknown, max: number, where: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Refusal(`${where} needs 1 to ${max} characters of text.`);
  return value;
}

function list(value: unknown, max: number, where: string): unknown[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > max) throw new Refusal(`${where} needs 1 to ${max} entries.`);
  return value;
}

const strings = (value: unknown, max: number, where: string) => list(value, max, where).map((item) => words(item, 80, where));

const shapes: Record<Block["type"], { keys: string[]; read: (b: Record<string, unknown>) => Block }> = {
  text: { keys: ["text"], read: (b) => ({ type: "text", text: words(b.text, 400, "Text") }) },
  singer: {
    keys: ["name", "caption"],
    read: (b) => ({ type: "singer", name: words(b.name, 24, "Singer name"), caption: words(b.caption, 120, "Caption") }),
  },
  checklist: {
    keys: ["label", "items"],
    read: (b) => ({ type: "checklist", label: words(b.label, 80, "Checklist label"), items: strings(b.items, 6, "Checklist") }),
  },
  choice: {
    keys: ["label", "options"],
    read: (b) => ({ type: "choice", label: words(b.label, 80, "Choice label"), options: strings(b.options, 4, "Choice") }),
  },
  progress: {
    keys: ["label", "value"],
    read: (b) => {
      if (typeof b.value !== "number" || !(b.value >= 0 && b.value <= 100)) throw new Refusal("Progress needs a value from 0 to 100.");
      return { type: "progress", label: words(b.label, 80, "Progress label"), value: b.value };
    },
  },
};

function block(value: unknown): Block {
  const type = (value as { type?: unknown } | null)?.type;
  if (typeof type !== "string" || !Object.hasOwn(shapes, type)) throw new Refusal(`“${String(type).slice(0, 40)}” isn’t one of the pieces.`);
  const shape = shapes[type as Block["type"]];
  return shape.read(fields(value, ["type", ...shape.keys], type));
}

export function parseView(value: unknown): Parsed {
  try {
    const view = fields(value, ["version", "by", "title", "blocks"], "The view");
    if (view.version !== 1) throw new Refusal("Only version 1 views can be shown.");
    return {
      ok: true,
      view: { version: 1, by: words(view.by, 24, "Author"), title: words(view.title, 60, "Title"), blocks: list(view.blocks, 8, "The view").map(block) },
    };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, reason: error.message };
    throw error;
  }
}
