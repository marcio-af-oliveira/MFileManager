import { useEffect, useState } from "react";
import { BaseModal } from "./BaseModal";

interface PromptDialogProps {
  open: boolean;
  title: string;
  label: string;
  placeholder?: string;
  initialValue?: string;
  confirmLabel?: string;
  onClose: () => void;
  onConfirm: (value: string) => Promise<void> | void;
}

export const PromptDialog = ({
  open,
  title,
  label,
  placeholder,
  initialValue = "",
  confirmLabel = "Save",
  onClose,
  onConfirm
}: PromptDialogProps): JSX.Element => {
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) {
      return;
    }
    setValue(initialValue);
    setError("");
    setSubmitting(false);
  }, [open, initialValue]);

  return (
    <BaseModal
      title={title}
      open={open}
      onClose={onClose}
      onConfirm={async () => {
        if (submitting) {
          return;
        }
        const normalized = value.trim();
        if (!normalized) {
          setError("This field is required.");
          return;
        }
        try {
          setSubmitting(true);
          setError("");
          await onConfirm(normalized);
        } catch (confirmError) {
          setError(confirmError instanceof Error ? confirmError.message : "Unable to save. Please try again.");
        } finally {
          setSubmitting(false);
        }
      }}
      confirmLabel={submitting ? "Saving..." : confirmLabel}
    >
      <div className="space-y-2">
        <label className="block text-sm font-medium">{label}</label>
        <input
          className="ui-input w-full rounded-lg border px-3 py-2"
          placeholder={placeholder}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            if (error) {
              setError("");
            }
          }}
          autoFocus
        />
        {error ? <p className="text-xs text-rose-500">{error}</p> : null}
        <p className="ui-muted text-xs">Press Enter to confirm or Esc to close.</p>
      </div>
    </BaseModal>
  );
};
