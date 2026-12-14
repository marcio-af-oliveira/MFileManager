import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// Fails when the frontend uses a raw color outside the theme token files.
// Components must use the token classes (bg-surface, text-muted, ui-fill, ...) or var(--token).

const root = fileURLToPath(new URL("..", import.meta.url));
const SCAN_DIR = join(root, "apps/frontend/src");
const SOURCE_FILE = /\.(ts|tsx|css)$/;

// Token files, plus the per-storage accent module: storage accents are user data, not theme colors.
const ALLOWED = [/^apps\/frontend\/src\/theme\//, /^apps\/frontend\/src\/lib\/accent\.ts$/];

const TAILWIND_PALETTE =
  "(?:black|white|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)";

const RULES = [
  { name: "hex color", pattern: /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/ },
  { name: "rgb/hsl color", pattern: /\b(?:rgb|rgba|hsl|hsla)\(/ },
  {
    name: "Tailwind palette class",
    pattern: new RegExp(`\\b(?:bg|text|border|ring|from|to|via|fill|stroke|outline|decoration|divide|shadow|caret|accent)-${TAILWIND_PALETTE}(?:-\\d{2,3})?(?:\\/\\d+)?\\b`)
  }
];

const walk = (dir, files = []) => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      walk(full, files);
    } else if (SOURCE_FILE.test(name)) {
      files.push(full);
    }
  }
  return files;
};

const findings = [];
for (const file of walk(SCAN_DIR)) {
  const rel = relative(root, file).split("\\").join("/");
  if (ALLOWED.some((pattern) => pattern.test(rel))) {
    continue;
  }
  readFileSync(file, "utf8")
    .split("\n")
    .forEach((line, index) => {
      for (const rule of RULES) {
        if (rule.pattern.test(line)) {
          findings.push(`${rel}:${index + 1} [${rule.name}] ${line.trim()}`);
        }
      }
    });
}

if (findings.length > 0) {
  console.error("Raw colors found outside apps/frontend/src/theme. Use theme tokens instead:");
  for (const finding of findings) {
    console.error(`  ${finding}`);
  }
  process.exit(1);
}

console.log("Theme token check passed.");
