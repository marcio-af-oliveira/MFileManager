import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { contrastRatio, mix } from "../../frontend/src/theme/color.js";

// Reads the dark tokens from the stylesheet so the test checks the values the app actually ships.
const css = readFileSync(fileURLToPath(new URL("../../frontend/src/theme/tokens.css", import.meta.url)), "utf8");
const tokens = new Map(Array.from(css.matchAll(/--([a-z-]+):\s*(#[0-9a-fA-F]{6,8});/g), (match) => [match[1], match[2]]));

const token = (name: string): string => {
  const value = tokens.get(name);
  assert.ok(value, `missing token --${name}`);
  return value;
};

const AA_TEXT = 4.5;
const AA_NON_TEXT = 3;
const SURFACES = ["bg", "surface", "surface-elevated"];
const STATUS = ["success", "warning", "danger", "info"];

const assertRatio = (foreground: string, background: string, minimum: number): void => {
  const ratio = contrastRatio(token(foreground), token(background));
  assert.ok(ratio >= minimum, `--${foreground} on --${background} is ${ratio.toFixed(2)}:1, needs ${minimum}:1`);
};

describe("dark theme contrast (WCAG 2.1 AA)", () => {
  it("text tokens reach 4.5:1 on every surface", () => {
    for (const name of ["text", "text-muted", "link", ...STATUS]) {
      for (const surface of SURFACES) {
        assertRatio(name, surface, AA_TEXT);
      }
    }
  });

  it("primary-contrast reaches 4.5:1 on primary", () => {
    assertRatio("primary-contrast", "primary", AA_TEXT);
  });

  it("accent-contrast reaches 4.5:1 on accent", () => {
    assertRatio("accent-contrast", "accent", AA_TEXT);
  });

  it("text reaches 4.5:1 on the selection background", () => {
    assertRatio("text", "selection-bg", AA_TEXT);
  });

  it("text reaches 4.5:1 on the status tints used by notices", () => {
    for (const status of STATUS) {
      for (const surface of SURFACES) {
        // Matches .tone-* in styles.css: 16% of the status color over the surface.
        const tint = mix(token(surface), token(status), 0.16);
        const ratio = contrastRatio(token("text"), tint);
        assert.ok(ratio >= AA_TEXT, `text on ${status} tint over --${surface} is ${ratio.toFixed(2)}:1`);
      }
    }
  });

  it("borders, primary, and focus ring reach 3:1 on every surface", () => {
    for (const name of ["border", "border-strong", "primary", "focus-ring"]) {
      for (const surface of SURFACES) {
        assertRatio(name, surface, AA_NON_TEXT);
      }
    }
  });

  it("selection edge reaches 3:1 on the selection background", () => {
    assertRatio("selection-border", "selection-bg", AA_NON_TEXT);
  });
});
