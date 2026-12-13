import { resolve } from "node:path";

export const ensureUnderRoot = (root: string, relativePath: string): string => {
  const normalizedRoot = resolve(root);
  const absolute = resolve(normalizedRoot, `.${relativePath}`);
  if (!absolute.startsWith(normalizedRoot)) {
    throw new Error("Path escapes storage root");
  }
  return absolute;
};
