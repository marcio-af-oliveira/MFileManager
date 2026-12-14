import type { CSSProperties, HTMLAttributes, ReactNode } from "react";
import clsx from "clsx";
import type { AccentColor } from "@mfm/shared";
import { accentContrastWarning, accentVars } from "../../lib/accent";

interface AccentContourProps extends HTMLAttributes<HTMLElement> {
  as?: "div" | "span" | "button" | "section" | "article";
  // Without a color the element keeps its neutral border and never shows an accent.
  accentColor?: AccentColor;
  active?: boolean;
  children?: ReactNode;
}

// The one accent treatment for storages, drives, tabs, tags, and tasks: an outline in the storage color
// (plus a faint tint when active). Keyboard focus is styled separately in styles.css.
export const AccentContour = ({
  as = "div",
  accentColor,
  active = false,
  className,
  style,
  children,
  ...rest
}: AccentContourProps): JSX.Element => {
  const Tag = as;
  const hasAccent = accentColor !== undefined;
  const contourStyle: CSSProperties = { ...(hasAccent ? accentVars(accentColor) : {}), ...style };
  return (
    <Tag
      {...rest}
      className={clsx("accent-contour", className)}
      data-active={active && hasAccent ? "true" : undefined}
      style={contourStyle}
    >
      {children}
    </Tag>
  );
};

// Live preview for color pickers: shows the contour in the chosen color and warns when it is too faint.
export const AccentContourPreview = ({ accentColor }: { accentColor: string }): JSX.Element | null => {
  if (!/^#[0-9a-fA-F]{6}$/.test(accentColor)) {
    return null;
  }
  const warning = accentContrastWarning(accentColor);
  return (
    <div className="mt-2 space-y-2">
      <AccentContour
        accentColor={accentColor}
        active
        className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
      >
        <span className="font-semibold">Storage name</span>
        <span className="ui-muted">Active</span>
      </AccentContour>
      {warning ? (
        <p role="status" className="ui-border rounded-lg border px-2 py-1 text-xs" style={{ color: "var(--text)" }}>
          Warning: {warning}
        </p>
      ) : null}
    </div>
  );
};
