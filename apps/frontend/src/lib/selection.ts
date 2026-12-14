// replace: select only the target. toggle: add or remove the target. range: select from the anchor to the target.
export type SelectMode = "replace" | "toggle" | "range";

// double-click: a click selects and a double-click opens. single-click: a click on the name opens.
export type OpenMode = "double-click" | "single-click";

const OPEN_MODE_KEY = "mfm_open_mode";

export const readOpenMode = (): OpenMode =>
  localStorage.getItem(OPEN_MODE_KEY) === "single-click" ? "single-click" : "double-click";

export const writeOpenMode = (mode: OpenMode): void => {
  localStorage.setItem(OPEN_MODE_KEY, mode);
};

export const applySelection = (
  current: string[],
  visiblePaths: string[],
  target: string,
  mode: SelectMode,
  anchor: string | undefined
): string[] => {
  if (mode === "replace") {
    return [target];
  }

  if (mode === "toggle") {
    return current.includes(target) ? current.filter((path) => path !== target) : [...current, target];
  }

  const anchorIndex = anchor ? visiblePaths.indexOf(anchor) : -1;
  const targetIndex = visiblePaths.indexOf(target);
  if (anchorIndex === -1 || targetIndex === -1) {
    return [target];
  }

  const from = Math.min(anchorIndex, targetIndex);
  const to = Math.max(anchorIndex, targetIndex);
  return visiblePaths.slice(from, to + 1);
};
