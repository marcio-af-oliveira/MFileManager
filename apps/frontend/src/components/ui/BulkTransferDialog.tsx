import { useEffect, useState } from "react";
import type { StorageConfig } from "@mfm/shared";
import { BaseModal } from "./BaseModal";

type BulkTransferMode = "copy" | "move";

interface BulkTransferDialogProps {
  open: boolean;
  mode: BulkTransferMode;
  selectedCount: number;
  storages: StorageConfig[];
  initialStorageId: string;
  initialPath: string;
  onClose: () => void;
  onConfirm: (destinationStorageId: string, destinationPath: string) => Promise<void>;
}

export const BulkTransferDialog = ({
  open,
  mode,
  selectedCount,
  storages,
  initialStorageId,
  initialPath,
  onClose,
  onConfirm
}: BulkTransferDialogProps): JSX.Element => {
  const [destinationStorageId, setDestinationStorageId] = useState(initialStorageId);
  const [destinationPath, setDestinationPath] = useState(initialPath || "/");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) {
      return;
    }
    setDestinationStorageId(initialStorageId);
    setDestinationPath(initialPath || "/");
    setError("");
    setSubmitting(false);
  }, [open, initialStorageId, initialPath]);

  return (
    <BaseModal
      title={mode === "move" ? "Bulk Move Selected Items" : "Bulk Copy Selected Items"}
      open={open}
      onClose={onClose}
      onConfirm={async () => {
        if (submitting) {
          return;
        }
        if (!destinationStorageId) {
          setError("Destination storage is required.");
          return;
        }
        const normalizedPath = destinationPath.trim() || "/";
        try {
          setSubmitting(true);
          setError("");
          await onConfirm(destinationStorageId, normalizedPath);
        } catch (confirmError) {
          setError(confirmError instanceof Error ? confirmError.message : "Unable to queue bulk transfer.");
        } finally {
          setSubmitting(false);
        }
      }}
      confirmLabel={submitting ? "Queueing..." : mode === "move" ? "Queue Move" : "Queue Copy"}
    >
      <div className="space-y-3">
        <p className="ui-muted text-sm">
          Selected items: <strong>{selectedCount}</strong>
        </p>
        <div>
          <label className="mb-1 block text-xs font-semibold">Destination Storage</label>
          <select
            className="ui-input w-full rounded-lg border px-3 py-2"
            value={destinationStorageId}
            onChange={(event) => setDestinationStorageId(event.target.value)}
          >
            {storages.map((storage) => (
              <option key={storage.id} value={storage.id}>
                {storage.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold">Destination Path</label>
          <input
            className="ui-input w-full rounded-lg border px-3 py-2"
            value={destinationPath}
            onChange={(event) => setDestinationPath(event.target.value)}
            placeholder="/target/path"
          />
        </div>
        {error ? <p className="text-xs text-rose-500">{error}</p> : null}
      </div>
    </BaseModal>
  );
};
