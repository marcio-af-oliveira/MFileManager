import { useEffect, useMemo, useState } from "react";
import type { DriverMetadata, StorageConfig } from "@mfm/shared";
import { BaseModal } from "./BaseModal";
import { AccentContourPreview } from "./AccentContour";
import { DEFAULT_STORAGE_ACCENT } from "../../lib/accent";

interface EditStorageDialogProps {
  open: boolean;
  storage: StorageConfig | null;
  drivers: DriverMetadata[];
  onClose: () => void;
  onSave: (storageId: string, patch: Partial<StorageConfig>) => Promise<void>;
}

export const EditStorageDialog = ({ open, storage, drivers, onClose, onSave }: EditStorageDialogProps): JSX.Element | null => {
  const [name, setName] = useState("");
  const [mountPath, setMountPath] = useState("/");
  const [accentColor, setAccentColor] = useState(DEFAULT_STORAGE_ACCENT);
  const [remark, setRemark] = useState("");
  const [options, setOptions] = useState<Record<string, unknown>>({});
  const [disabled, setDisabled] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const selectedDriver = useMemo(
    () => drivers.find((driver) => driver.provider === storage?.provider) ?? null,
    [drivers, storage?.provider]
  );

  const defaultPathFromName = (value: string): string => {
    const trimmed = value.trim();
    return trimmed ? `/${trimmed}` : "/";
  };

  useEffect(() => {
    if (!open || !storage) {
      return;
    }

    setName(storage.name);
    setMountPath(storage.mountPath);
    setAccentColor(String(storage.accentColor || DEFAULT_STORAGE_ACCENT));
    setRemark(storage.remark ?? "");
    setOptions((storage.options as Record<string, unknown>) ?? {});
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
            disabled,
            options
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
          <input
            className="ui-input w-full rounded-lg border px-3 py-2"
            value={name}
            onChange={(event) => {
              const nextName = event.target.value;
              const prevDefaultPath = defaultPathFromName(name);
              const nextDefaultPath = defaultPathFromName(nextName);

              setName(nextName);
              if (mountPath === prevDefaultPath) {
                setMountPath(nextDefaultPath);
              }
            }}
          />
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
              className="h-9 w-14 cursor-pointer rounded border border-border bg-transparent p-1"
              value={/^#[0-9a-fA-F]{6}$/.test(accentColor) ? accentColor : DEFAULT_STORAGE_ACCENT}
              onChange={(event) => setAccentColor(event.target.value)}
            />
            <input
              className="ui-input w-full rounded-lg border px-3 py-2 font-mono text-xs"
              value={accentColor}
              onChange={(event) => setAccentColor(event.target.value)}
              placeholder="#RRGGBB"
            />
          </div>
          <p className="ui-muted mt-1 text-xs">Pick any color for this storage marker.</p>
          <AccentContourPreview accentColor={accentColor} />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold">Note (optional)</label>
          <input className="ui-input w-full rounded-lg border px-3 py-2" value={remark} onChange={(event) => setRemark(event.target.value)} />
          <p className="ui-muted mt-1 text-xs">Internal note for this storage, such as owner, purpose, or reminders.</p>
        </div>
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={disabled} onChange={(event) => setDisabled(event.target.checked)} /> Disable storage
        </label>

        {selectedDriver?.fields.map((field) => (
          <div key={field.key}>
            <label className="mb-1 block text-xs font-semibold">{field.label}</label>
            {field.type === "boolean" ? (
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={Boolean(options[field.key])}
                  onChange={(event) => setOptions((prev) => ({ ...prev, [field.key]: event.target.checked }))}
                />
                Enabled
              </label>
            ) : (
              <input
                className="ui-input w-full rounded-lg border px-3 py-2"
                type={field.type === "password" ? "password" : field.type === "number" ? "number" : "text"}
                placeholder={field.placeholder}
                value={String(options[field.key] ?? field.defaultValue ?? "")}
                onChange={(event) =>
                  setOptions((prev) => ({
                    ...prev,
                    [field.key]: field.type === "number" ? Number(event.target.value) : event.target.value
                  }))
                }
              />
            )}
            {field.helpText ? <p className="ui-muted mt-1 text-xs">{field.helpText}</p> : null}
          </div>
        ))}

        {error ? <p className="text-xs text-danger">{error}</p> : null}
      </div>
    </BaseModal>
  );
};
