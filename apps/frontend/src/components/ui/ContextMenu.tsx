import type { ReactNode } from "react";

export interface ContextMenuAction {
  id: string;
  label: string;
  onClick: () => void;
}

interface MenuOverlayProps {
  anchor: { x: number; y: number };
  actions: ContextMenuAction[];
  onClose: () => void;
}

export const MenuOverlay = ({ anchor, actions, onClose }: MenuOverlayProps): JSX.Element => (
  <div className="fixed inset-0 z-40" onClick={onClose} role="presentation">
    <div
      className="ui-panel ui-border absolute z-50 min-w-44 rounded-xl border p-1 shadow-pop"
      style={{ left: anchor.x, top: anchor.y }}
    >
      {actions.map((action) => (
        <button
          key={action.id}
          className="ui-row-hover block w-full rounded-lg px-3 py-2 text-left text-sm"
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
);

interface ContextMenuProps {
  open: boolean;
  anchor: { x: number; y: number } | null;
  actions: ContextMenuAction[];
  onClose: () => void;
  children: ReactNode;
}

export const ContextMenu = ({ open, anchor, actions, onClose, children }: ContextMenuProps): JSX.Element => (
  <div className="relative flex min-h-0 flex-1 flex-col" onContextMenu={(event) => event.preventDefault()}>
    {children}
    {open && anchor ? <MenuOverlay anchor={anchor} actions={actions} onClose={onClose} /> : null}
  </div>
);
