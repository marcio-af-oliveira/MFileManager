import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const SCAN_DIRS = ["apps/backend/src", "apps/frontend/src", "packages/shared/src"];
const SOURCE_FILE = /\.(ts|tsx)$/;

const RULES = [
  { name: "TODO", pattern: /\bTODO\b/ },
  { name: "FIXME", pattern: /\bFIXME\b/ },
  { name: "HACK", pattern: /\bHACK\b/ },
  { name: "not implemented", pattern: /not implemented/i },
  { name: "unimplemented", pattern: /\bunimplemented\b/i },
  // Ignores input hint usages such as `placeholder="..."`, `placeholder={...}`, `placeholder: "..."`, and `placeholder?:`.
  { name: "placeholder", pattern: /\bplaceholder\b(?!\s*[=:?,{})])/i },
  { name: "lorem ipsum", pattern: /lorem ipsum/i },
  { name: "coming soon", pattern: /coming soon/i },
  { name: "mock import", pattern: /from\s+["'][^"']*mock[^"']*["']/i }
];

const allowlistPath = join(root, "stub-allowlist.json");
const allowlist = JSON.parse(readFileSync(allowlistPath, "utf8")).entries ?? [];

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

const isAllowed = (file, rule) => allowlist.some((entry) => entry.file === file && entry.rule === rule);

const findings = [];
for (const dir of SCAN_DIRS) {
  for (const file of walk(join(root, dir))) {
    const rel = relative(root, file).split(sep).join("/");
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, index) => {
        for (const rule of RULES) {
          if (rule.pattern.test(line) && !isAllowed(rel, rule.name)) {
            findings.push(`${rel}:${index + 1} [${rule.name}] ${line.trim()}`);
          }
        }
      });
  }
}

if (allowlist.length > 0) {
  console.warn(`stub-allowlist.json has ${allowlist.length} entries; it must be empty at release.`);
}

if (findings.length > 0) {
  console.error(`check:stubs failed with ${findings.length} finding(s):`);
  for (const finding of findings) {
    console.error(`  ${finding}`);
  }
  process.exit(1);
}

console.log("check:stubs passed.");
