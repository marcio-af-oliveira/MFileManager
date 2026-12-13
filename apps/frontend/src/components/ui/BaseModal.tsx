import { useEffect, type ReactNode } from "react";
import { CloseIcon } from "../icons/AppIcons";

interface BaseModalProps {
  title: string;
  open: boolean;
  onClose: () => void;
  onConfirm?: () => void;
  confirmLabel?: string;
  cancelLabel?: string;
  children: ReactNode;
}

export const BaseModal = ({
  title,
  open,
  onClose,
  onConfirm,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm"
      onMouseDown={onClose}
      role="presentation"
    >
      <div
        className="ui-panel ui-border w-full max-w-2xl animate-rise rounded-2xl border shadow-pop"
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <header className="ui-border flex items-center justify-between border-b p-4">
          <h2 className="font-display text-xl">{title}</h2>
          <button className="ui-row-hover rounded-lg p-2" onClick={onClose}>
            <CloseIcon className="h-5 w-5" />
          </button>
        </header>
        <div className="max-h-[70vh] overflow-auto overscroll-contain p-4">{children}</div>
        <footer className="ui-border flex justify-end gap-2 border-t p-4">
          <button className="ui-border rounded-xl border px-4 py-2" onClick={onClose}>
            {cancelLabel}
          </button>
          {onConfirm ? (
            <button className="rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white" onClick={onConfirm}>
              {confirmLabel}
            </button>
          ) : null}
        </footer>
      </div>
    </div>
  );
};
