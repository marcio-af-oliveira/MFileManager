export interface ByteSpan {
  start: number;
  end: number;
}

// Parses a single `bytes=` range header against a body of `size` bytes.
// Returns null when the body should be sent whole (no header, unsupported unit, or multiple ranges).
// Returns "unsatisfiable" when the range lies outside the body, which maps to 416.
export const parseByteRange = (header: string | undefined, size: number): ByteSpan | "unsatisfiable" | null => {
  if (!header || !header.startsWith("bytes=")) {
    return null;
  }

  const spec = header.slice("bytes=".length).trim();
  if (spec.includes(",")) {
    return null;
  }

  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match || (match[1] === "" && match[2] === "")) {
    return null;
  }

  if (match[1] === "") {
    const suffixLength = Number(match[2]);
    if (suffixLength === 0 || size === 0) {
      return "unsatisfiable";
    }
    return { start: Math.max(0, size - suffixLength), end: size - 1 };
  }

  const start = Number(match[1]);
  const requestedEnd = match[2] === "" ? null : Number(match[2]);
  if (requestedEnd !== null && requestedEnd < start) {
    return null;
  }
  if (start >= size) {
    return "unsatisfiable";
  }

  const end = requestedEnd === null ? size - 1 : Math.min(requestedEnd, size - 1);
  return { start, end };
};
