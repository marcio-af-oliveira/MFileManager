// Windows-style copy naming: "report.pdf" -> "report (1).pdf", "docs" -> "docs (1)".
// The counter goes before the extension; a leading dot (".gitignore") is not an extension.
export const uniqueCopyName = (name: string, takenNames: Set<string>): string => {
  if (!takenNames.has(name)) {
    return name;
  }
  const dot = name.lastIndexOf(".");
  const hasExtension = dot > 0;
  const base = hasExtension ? name.slice(0, dot) : name;
  const extension = hasExtension ? name.slice(dot) : "";
  for (let counter = 1; ; counter += 1) {
    const candidate = `${base} (${counter})${extension}`;
    if (!takenNames.has(candidate)) {
      return candidate;
    }
  }
};