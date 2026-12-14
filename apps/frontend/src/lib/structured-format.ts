// Formatter support for the text editor: JSON and YAML get a Format button. There is no bundled
// YAML parser, so YAML formatting normalizes indentation by the block structure of the lines.
export type StructuredFormat = "json" | "yaml";

export const structuredFormatFor = (name: string): StructuredFormat | null => {
  const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  if (extension === "json") return "json";
  if (extension === "yml" || extension === "yaml") return "yaml";
  return null;
};

export const formatJsonText = (text: string): string => JSON.stringify(JSON.parse(text), null, 2);

// Re-emits every line at its block depth with two-space steps. Blank lines, comments and lines
// inside block scalars (| or >) keep their shape, and sequences may sit at the parent level.
export const formatYamlText = (text: string): string => {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  const stack: number[] = [];
  let blockScalarIndent: number | null = null;

  for (const raw of lines) {
    const trimmedEnd = raw.replace(/\s+$/, "");
    if (!trimmedEnd.trim()) {
      out.push("");
      continue;
    }
    const indent = raw.length - raw.trimStart().length;

    // Inside a block scalar the exact indentation is content; leave lines alone until the block ends.
    if (blockScalarIndent !== null) {
      if (indent > blockScalarIndent) {
        out.push(raw);
        continue;
      }
      blockScalarIndent = null;
    }
    if (/[|>][+-]?$/.test(trimmedEnd.trim()) && trimmedEnd.includes(":")) {
      blockScalarIndent = indent;
    }

    while (stack.length > 0 && stack[stack.length - 1] >= indent) {
      stack.pop();
    }
    const depth = stack.length;
    stack.push(indent);
    out.push("  ".repeat(depth) + trimmedEnd.trim());
  }
  return out.join("\n");
};

export const formatStructuredText = (format: StructuredFormat, text: string): string => {
  if (format === "json") {
    return formatJsonText(text);
  }
  return formatYamlText(text);
};
