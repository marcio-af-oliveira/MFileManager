import { BaseModal } from "./BaseModal";

interface ConfirmPopupProps {
  open: boolean;
  title: string;
  message: string;
  onConfirm: () => void;
  onClose: () => void;
}

export const ConfirmPopup = ({ open, title, message, onConfirm, onClose }: ConfirmPopupProps): JSX.Element => (
  <BaseModal title={title} open={open} onClose={onClose} onConfirm={onConfirm} confirmLabel="Confirm">
    <p className="text-sm text-muted">{message}</p>
  </BaseModal>
);
