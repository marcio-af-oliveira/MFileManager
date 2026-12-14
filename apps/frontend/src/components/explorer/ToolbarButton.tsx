import type { FC, ReactNode, SVGProps } from "react";

interface ToolbarButtonProps {
  label: string;
  icon: FC<SVGProps<SVGSVGElement>>;
  onClick: () => void;
  disabled?: boolean;
  count?: number;
  tone?: "default" | "danger";
}

// Icon-only toolbar button. The label is the accessible name and the tooltip.
export const ToolbarButton = ({
  label,
  icon: Icon,
  onClick,
  disabled = false,
  count,
  tone = "default"
}: ToolbarButtonProps): JSX.Element => {
  const title = count === undefined ? label : `${label} (${count})`;
  const toneClass = tone === "danger" ? "text-danger" : "";

  // The count is a badge over the icon, so the button keeps its size when the selection changes and the toolbar does not reflow.
  return (
    <button
      type="button"
      aria-label={title}
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={`btn btn-icon relative ${toneClass}`}
    >
      <Icon className="h-5 w-5" aria-hidden="true" />
      {count === undefined ? null : (
        <span className="pointer-events-none absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold tabular-nums text-primary-contrast">
          {count}
        </span>
      )}
    </button>
  );
};

// Keeps related toolbar buttons together. The label names the group for screen readers.
export const ToolbarGroup = ({ label, children }: { label: string; children: ReactNode }): JSX.Element => (
  <div role="group" aria-label={label} className="flex items-center gap-1">
    {children}
  </div>
);

export const ToolbarSeparator = (): JSX.Element => (
  <span aria-hidden="true" className="mx-1 h-6 w-px bg-border" />
);
