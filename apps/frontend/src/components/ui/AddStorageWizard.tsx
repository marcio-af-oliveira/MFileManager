import { useMemo, useState } from "react";
import type { DriverFieldOption, DriverMetadata } from "@mfm/shared";
import { BaseModal } from "./BaseModal";
import { AccentContourPreview } from "./AccentContour";
import { DEFAULT_STORAGE_ACCENT } from "../../lib/accent";

interface AddStorageWizardProps {
  open: boolean;
  drivers: DriverMetadata[];
  loadingDrivers: boolean;
  onClose: () => void;
  onTest: (payload: Record<string, unknown>) => Promise<{ success: boolean; message: string; mountOptions?: DriverFieldOption[] }>;
  onSave: (payload: Record<string, unknown>) => Promise<void>;
}

export const AddStorageWizard = ({
  open,
  drivers,
  loadingDrivers,
  onClose,
  onTest,
  onSave
}: AddStorageWizardProps): JSX.Element => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [selectedProvider, setSelectedProvider] = useState<string>("");
  const [search, setSearch] = useState("");
  const [name, setName] = useState("");
  const [mountPath, setMountPath] = useState("/");
  const [accentColor, setAccentColor] = useState(DEFAULT_STORAGE_ACCENT);
  const [remark, setRemark] = useState("");
  const [options, setOptions] = useState<Record<string, unknown>>({});
  // Choices a select field gets from a successful connection test, keyed by field key.
  const [fetchedOptions, setFetchedOptions] = useState<Record<string, DriverFieldOption[]>>({});
  const [disabled, setDisabled] = useState(false);
  const [status, setStatus] = useState<string>("");

  const defaultPathFromName = (value: string): string => {
    const trimmed = value.trim();
    return trimmed ? `/${trimmed}` : "/";
  };

  const selectedDriver = useMemo(
    () => drivers.find((driver) => driver.provider === selectedProvider),
    [drivers, selectedProvider]
  );

  const filteredDrivers = useMemo(() => {
    const needle = search.toLowerCase();
    return drivers.filter(
      (driver) =>
        driver.displayName.toLowerCase().includes(needle) ||
        driver.provider.toLowerCase().includes(needle) ||
        driver.description.toLowerCase().includes(needle)
    );
  }, [drivers, search]);

  const reset = (): void => {
    setStep(1);
    setSelectedProvider("");
    setName("");
    setMountPath("/");
    setAccentColor(DEFAULT_STORAGE_ACCENT);
    setRemark("");
    setOptions({});
    setFetchedOptions({});
    setDisabled(false);
    setStatus("");
    setSearch("");
  };

  return (
    <BaseModal
      title="Add Storage"
      open={open}
      onClose={() => {
        reset();
        onClose();
      }}
      onConfirm={
        step === 1
          ? () => selectedDriver && setStep(2)
          : step === 2
            ? () => setStep(3)
            : async () => {
                if (!selectedDriver) return;
                const payload = {
                  provider: selectedDriver.provider,
                  name: name || selectedDriver.displayName,
                  mountPath,
                  accentColor,
                  remark,
                  disabled,
                  rootPath: mountPath,
                  options
                };
                await onSave(payload);
                reset();
                onClose();
              }
      }
      confirmLabel={step === 3 ? "Save Storage" : "Continue"}
    >
      <div className="space-y-4">
        <div className="flex gap-2 text-xs">
          <span className={step === 1 ? "font-semibold" : "ui-muted"}>1. Driver</span>
          <span className={step === 2 ? "font-semibold" : "ui-muted"}>2. Config</span>
          <span className={step === 3 ? "font-semibold" : "ui-muted"}>3. Test</span>
        </div>

        {step === 1 ? (
          <div>
            <input
              className="ui-input mb-3 w-full rounded-lg border px-3 py-2"
              placeholder="Search driver"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {loadingDrivers ? <p className="ui-muted text-sm">Loading drivers...</p> : null}
            <div className="grid grid-cols-2 gap-2">
              {filteredDrivers.map((driver) => (
                <button
                  key={driver.provider}
                  className={
                    selectedProvider === driver.provider
                      ? "rounded-xl border-2 ui-selection p-3 text-left"
                      : "ui-panel ui-border rounded-xl border p-3 text-left"
                  }
                  onClick={() => {
                    setSelectedProvider(driver.provider);
                    setName(driver.displayName);
                    setMountPath(defaultPathFromName(driver.displayName));
                    const defaults: Record<string, unknown> = {};
                    for (const field of driver.fields) {
                      if (field.defaultValue !== undefined) {
                        defaults[field.key] = field.defaultValue;
                      }
                    }
                    setOptions(defaults);
                  }}
                >
                  <div className="text-sm font-semibold">{driver.displayName}</div>
                  <div className="ui-muted text-xs">{driver.description}</div>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {step === 2 && selectedDriver ? (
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
                  value={accentColor}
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

            {selectedDriver.fields.map((field) => (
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
                ) : field.type === "select" ? (
                  <select
                    className="ui-input w-full rounded-lg border px-3 py-2"
                    value={String(options[field.key] ?? "")}
                    onChange={(event) => setOptions((prev) => ({ ...prev, [field.key]: event.target.value }))}
                  >
                    <option value="">Default (primary)</option>
                    {[...(field.options ?? []), ...(fetchedOptions[field.key] ?? [])].map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    className="ui-input w-full rounded-lg border px-3 py-2"
                    type={field.type === "password" ? "password" : field.type === "number" ? "number" : "text"}
                    placeholder={field.placeholder}
                    value={String(options[field.key] ?? "")}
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
          </div>
        ) : null}

        {step === 3 && selectedDriver ? (
          <div className="space-y-3">
            <button
              className="btn btn-primary"
              onClick={async () => {
                const payload = {
                  provider: selectedDriver.provider,
                  name: name || selectedDriver.displayName,
                  mountPath,
                  accentColor,
                  remark,
                  disabled,
                  rootPath: mountPath,
                  options
                };
                const result = await onTest(payload);
                setStatus(result.message);
                const selectField = selectedDriver.fields.find((field) => field.type === "select");
                if (selectField && result.mountOptions) {
                  setFetchedOptions((prev) => ({ ...prev, [selectField.key]: result.mountOptions ?? [] }));
                }
              }}
            >
              Test connection
            </button>
            <p className="ui-muted text-sm">{status || "Run a test before saving."}</p>
          </div>
        ) : null}
      </div>
    </BaseModal>
  );
};
