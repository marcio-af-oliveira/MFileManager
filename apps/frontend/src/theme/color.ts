export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const WCAG_BLACK = "#000000";
const WCAG_WHITE = "#ffffff";

export const parseColor = (value: string): Rgba => {
  const hex = value.trim().replace(/^#/, "");
  if (!/^([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(hex)) {
    throw new Error(`Unsupported color value: ${value}`);
  }
  const channel = (offset: number): number => parseInt(hex.slice(offset, offset + 2), 16);
  return {
    r: channel(0),
    g: channel(2),
    b: channel(4),
    a: hex.length === 8 ? channel(6) / 255 : 1
  };
};

const hexByte = (value: number): string =>
  Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, "0");

export const toHex = (color: Rgba): string => `#${hexByte(color.r)}${hexByte(color.g)}${hexByte(color.b)}`;

// Returns a #rrggbbaa value with the given alpha (0 to 1) applied to the color.
export const withAlpha = (value: string, alpha: number): string => {
  const color = parseColor(value);
  return `${toHex(color)}${hexByte(alpha * 255)}`;
};

// Flattens a translucent color onto an opaque background.
export const composite = (foreground: string, background: string): string => {
  const fg = parseColor(foreground);
  const bg = parseColor(background);
  return toHex({
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1
  });
};

export const mix = (from: string, to: string, amount: number): string => {
  const a = parseColor(from);
  const b = parseColor(to);
  return toHex({
    r: a.r + (b.r - a.r) * amount,
    g: a.g + (b.g - a.g) * amount,
    b: a.b + (b.b - a.b) * amount,
    a: 1
  });
};

const relativeLuminance = (opaqueHex: string): number => {
  const color = parseColor(opaqueHex);
  const linear = (channel: number): number => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b);
};

// WCAG 2.1 contrast ratio. Translucent foregrounds are flattened onto the background first.
export const contrastRatio = (foreground: string, background: string): number => {
  const bg = composite(background, WCAG_WHITE);
  const fg = composite(foreground, bg);
  const [lighter, darker] = [relativeLuminance(fg), relativeLuminance(bg)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
};

export const minContrast = (color: string, backgrounds: string[]): number =>
  Math.min(...backgrounds.map((background) => contrastRatio(color, background)));

// Text color with the stronger contrast against the given fill.
export const bestTextOn = (fill: string): string =>
  contrastRatio(WCAG_WHITE, fill) >= contrastRatio(WCAG_BLACK, fill) ? WCAG_WHITE : WCAG_BLACK;

// Whether the surfaces are light enough that content should darken to reach contrast.
export const isLightSurface = (backgrounds: string[]): boolean =>
  contrastRatio(WCAG_BLACK, backgrounds[0]) > contrastRatio(WCAG_WHITE, backgrounds[0]);

// Smallest step from `from` toward `to` whose color reaches `target` against every background.
export const firstMixReaching = (from: string, to: string, backgrounds: string[], target: number): string => {
  for (let step = 0; step <= 100; step += 1) {
    const candidate = mix(from, to, step / 100);
    if (minContrast(candidate, backgrounds) >= target) {
      return candidate;
    }
  }
  return to;
};

// Largest step from `from` toward `to` that still reaches `target` against every background.
export const lastMixReaching = (from: string, to: string, backgrounds: string[], target: number): string => {
  let best = from;
  for (let step = 0; step <= 100; step += 1) {
    const candidate = mix(from, to, step / 100);
    if (minContrast(candidate, backgrounds) >= target) {
      best = candidate;
    }
  }
  return best;
};
