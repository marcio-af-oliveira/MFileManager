import { BaseModal } from "./BaseModal";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  onConfirm: () => void;
  onClose: () => void;
}

export const ConfirmDialog = ({
  open,
  title,
  message,
  onConfirm,
  onClose
}: ConfirmDialogProps): JSX.Element => (
  <BaseModal title={title} open={open} onClose={onClose} onConfirm={onConfirm} confirmLabel="Confirm">
    <p className="text-sm text-muted">{message}</p>
  </BaseModal>
);
