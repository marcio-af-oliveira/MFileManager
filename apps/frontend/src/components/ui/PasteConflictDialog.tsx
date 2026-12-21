import { BaseModal } from "./BaseModal";

interface PasteConflictDialogProps {
  open: boolean;
  name: string;
  // Label of the "keep both" button, e.g. `Paste as "report (1).pdf"`.
  keepBothLabel: string;
  onOverwrite: () => void;
  onIgnore: () => void;
  onKeepBoth: () => void;
  onClose: () => void;
}

// Shown when a paste would land on an existing item: the three Windows-style choices.
export const PasteConflictDialog = ({
  open,
  name,
  keepBothLabel,
  onOverwrite,
  onIgnore,
  onKeepBoth,
  onClose
}: PasteConflictDialogProps): JSX.Element => (
  <BaseModal title="Item already exists" open={open} onClose={onClose} cancelLabel="Close">
    <p className="text-sm text-muted">
      An item named <strong className="text-text">{name}</strong> already exists in this folder. What should happen?
    </p>
    <div className="mt-4 flex flex-col gap-2">
      <button className="btn btn-danger" onClick={onOverwrite}>
        Overwrite
      </button>
      <button className="btn btn-primary" onClick={onKeepBoth}>
        {keepBothLabel}
      </button>
      <button className="btn btn-secondary" onClick={onIgnore}>
        Ignore
      </button>
    </div>
  </BaseModal>
);