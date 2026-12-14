import { useEffect, type ReactNode } from "react";
import { CloseIcon } from "../icons/AppIcons";

interface BaseModalProps {
  title: string;
  open: boolean;
  onClose: () => void;
  onConfirm?: () => void;
  confirmLabel?: string;
  cancelLabel?: string;
  wide?: boolean;
  children: ReactNode;
}

export const BaseModal = ({
  title,
  open,
  onClose,
  onConfirm,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  wide = false,
  children
}: BaseModalProps): JSX.Element | null => {
  useEffect(() => {
    if (!open) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
      if (event.key === "Enter" && onConfirm) {
        onConfirm();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose, onConfirm]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4 backdrop-blur-sm"
      onMouseDown={onClose}
      role="presentation"
    >
      <div
        className={`ui-panel ui-border w-full ${wide ? "max-w-6xl" : "max-w-2xl"} animate-rise rounded-2xl border shadow-pop`}
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <header className="ui-border flex items-center justify-between border-b p-4">
          <h2 className="font-display text-xl">{title}</h2>
          <button className="btn btn-icon" onClick={onClose}>
            <CloseIcon className="h-5 w-5" />
          </button>
        </header>
        <div className={`${wide ? "max-h-[85vh]" : "max-h-[70vh]"} overflow-auto overscroll-contain p-4`}>{children}</div>
        <footer className="ui-border flex justify-end gap-2 border-t p-4">
          <button className="btn btn-secondary" onClick={onClose}>
            {cancelLabel}
          </button>
          {onConfirm ? (
            <button className="btn btn-primary" onClick={onConfirm}>
              {confirmLabel}
            </button>
          ) : null}
        </footer>
      </div>
    </div>
  );
};
