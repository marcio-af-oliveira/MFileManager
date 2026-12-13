import type { ReactNode } from "react";

interface ContextMenuAction {
  id: string;
  label: string;
  onClick: () => void;
}

interface ContextMenuProps {
  open: boolean;
  anchor: { x: number; y: number } | null;
  actions: ContextMenuAction[];
  onClose: () => void;
  children: ReactNode;
}

export const ContextMenu = ({ open, anchor, actions, onClose, children }: ContextMenuProps): JSX.Element => (
  <div className="relative" onContextMenu={(event) => event.preventDefault()}>
    {children}
    {open && anchor ? (
      <div className="fixed inset-0 z-40" onClick={onClose} role="presentation">
        <div
          className="absolute z-50 min-w-44 rounded-xl border border-[#dac8af] bg-panel p-1 shadow-pop"
          style={{ left: anchor.x, top: anchor.y }}
        >
          {actions.map((action) => (
            <button
              key={action.id}
              className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-[#f2e6d4]"
              onClick={() => {
                action.onClick();
                onClose();
              }}
            >
              {action.label}
            </button>
          ))}
        </div>
      </div>
    ) : null}
  </div>
);
