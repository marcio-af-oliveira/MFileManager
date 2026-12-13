import { useEffect, useState } from "react";
import type { StorageConfig } from "@mfm/shared";
import { BaseModal } from "./BaseModal";

interface EditStorageDialogProps {
  open: boolean;
  storage: StorageConfig | null;
  onClose: () => void;
  onSave: (storageId: string, patch: Partial<StorageConfig>) => Promise<void>;
}

export const EditStorageDialog = ({ open, storage, onClose, onSave }: EditStorageDialogProps): JSX.Element | null => {
  const [name, setName] = useState("");
  const [mountPath, setMountPath] = useState("/");
  const [accentColor, setAccentColor] = useState("#38bdf8");
  const [remark, setRemark] = useState("");
  const [disabled, setDisabled] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || !storage) {
      return;
    }

    setName(storage.name);
    setMountPath(storage.mountPath);
    setAccentColor(String(storage.accentColor || "#38bdf8"));
    setRemark(storage.remark ?? "");
    setDisabled(storage.disabled);
    setSubmitting(false);
    setError("");
  }, [open, storage]);

  if (!storage) {
    return null;
  }

  return (
    <BaseModal
      title="Edit Storage"
      open={open}
      onClose={onClose}
      onConfirm={async () => {
        if (submitting) {
          return;
        }
        const normalizedAccent = accentColor.trim();
        if (!/^#[0-9a-fA-F]{6}$/.test(normalizedAccent)) {
          setError("Accent color must be a valid #RRGGBB value.");
          return;
        }
        try {
          setSubmitting(true);
          setError("");
          await onSave(storage.id, {
            name: name.trim() || storage.name,
            mountPath: mountPath.trim() || storage.mountPath,
            accentColor: normalizedAccent,
            remark: remark.trim(),
            disabled
          });
        } catch (saveError) {
          setError(saveError instanceof Error ? saveError.message : "Unable to save storage changes.");
        } finally {
          setSubmitting(false);
        }
      }}
      confirmLabel={submitting ? "Saving..." : "Save changes"}
    >
      <div className="space-y-3">
        <div>
          <label className="mb-1 block text-xs font-semibold">Name</label>
          <input className="ui-input w-full rounded-lg border px-3 py-2" value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold">Mount Path</label>
          <input className="ui-input w-full rounded-lg border px-3 py-2" value={mountPath} onChange={(event) => setMountPath(event.target.value)} />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold">Accent Color</label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              className="h-9 w-14 cursor-pointer rounded border border-[var(--border-main)] bg-transparent p-1"
              value={/^#[0-9a-fA-F]{6}$/.test(accentColor) ? accentColor : "#38bdf8"}
              onChange={(event) => setAccentColor(event.target.value)}
            />
            <input
              className="ui-input w-full rounded-lg border px-3 py-2 font-mono text-xs"
              value={accentColor}
              onChange={(event) => setAccentColor(event.target.value)}
              placeholder="#38bdf8"
            />
          </div>
          <p className="ui-muted mt-1 text-xs">Pick any color for this storage marker.</p>
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold">Note (optional)</label>
          <input className="ui-input w-full rounded-lg border px-3 py-2" value={remark} onChange={(event) => setRemark(event.target.value)} />
          <p className="ui-muted mt-1 text-xs">Internal note for this storage, such as owner, purpose, or reminders.</p>
        </div>
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={disabled} onChange={(event) => setDisabled(event.target.checked)} /> Disable storage
        </label>
        {error ? <p className="text-xs text-rose-500">{error}</p> : null}
      </div>
    </BaseModal>
  );
};
