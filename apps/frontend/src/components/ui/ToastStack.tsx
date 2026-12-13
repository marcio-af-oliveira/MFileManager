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
  success: "border-emerald-500/60 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200",
  error: "border-rose-500/60 bg-rose-500/15 text-rose-800 dark:text-rose-200",
  info: "border-sky-500/60 bg-sky-500/15 text-sky-800 dark:text-sky-200"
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
          <button className="rounded px-1 text-xs opacity-85 hover:opacity-100" onClick={() => onDismiss(toast.id)}>
            x
          </button>
        </div>
      </div>
    ))}
  </div>
);
