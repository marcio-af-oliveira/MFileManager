export const formatBytes = (bytes: number | null): string => {
  if (bytes === null || Number.isNaN(bytes)) {
    return "-";
  }
  if (bytes === 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unitIndex]}`;
};

export const formatPercent = (value: number | null): string => {
  if (value === null || Number.isNaN(value)) {
    return "-";
  }
  return `${Math.round(value)}%`;
};
