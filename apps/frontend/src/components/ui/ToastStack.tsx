interface ToastItem {
  id: string;
  message: string;
  type: "success" | "error" | "info";
}

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

const toneClass: Record<ToastItem["type"], string> = {
  success: "tone-success",
  error: "tone-danger",
  info: "tone-info"
};

export const ToastStack = ({ toasts, onDismiss }: ToastStackProps): JSX.Element => (
  <div className="pointer-events-none fixed bottom-4 right-4 z-[70] flex w-[340px] flex-col gap-2">
    {toasts.map((toast) => (
      <div
        key={toast.id}
        className={`pointer-events-auto rounded-xl border px-3 py-2 text-sm shadow-pop ${toneClass[toast.type]}`}
      >
        <div className="flex items-start justify-between gap-2">
          <p>{toast.message}</p>
          <button className="btn btn-icon btn-sm" onClick={() => onDismiss(toast.id)}>
            x
          </button>
        </div>
      </div>
    ))}
  </div>
);
