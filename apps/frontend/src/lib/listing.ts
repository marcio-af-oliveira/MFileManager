import type { FileSystemEntry, GroupBy, SortDir, SortKey } from "@mfm/shared";

export interface EntryGroup {
  id: string;
  label: string;
  items: FileSystemEntry[];
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const KB = 1024;
const MB = KB * KB;
const GB = MB * KB;
const DAY_MS = 24 * 60 * 60 * 1000;

const timeOf = (entry: FileSystemEntry): number | null => {
  if (!entry.modifiedAt) return null;
  const time = Date.parse(entry.modifiedAt);
  return Number.isNaN(time) ? null : time;
};

// Folders always come before files. The chosen key and direction order items within each kind.
export const sortEntries = (entries: FileSystemEntry[], key: SortKey, dir: SortDir): FileSystemEntry[] => {
  const sign = dir === "asc" ? 1 : -1;
  const compare = (a: FileSystemEntry, b: FileSystemEntry): number => {
    switch (key) {
      case "type":
        return collator.compare(a.type, b.type) || collator.compare(a.name, b.name);
      case "size":
        return (a.sizeBytes ?? -1) - (b.sizeBytes ?? -1) || collator.compare(a.name, b.name);
      case "modified":
        return (timeOf(a) ?? 0) - (timeOf(b) ?? 0) || collator.compare(a.name, b.name);
      default:
        return collator.compare(a.name, b.name);
    }
  };

  return [...entries].sort((a, b) => {
    if (a.type !== b.type) {
      return a.type === "folder" ? -1 : 1;
    }
    return sign * compare(a, b);
  });
};

interface GroupInfo {
  id: string;
  label: string;
  rank: number;
}

const sizeInfo = (bytes: number | null): GroupInfo => {
  if (bytes === null) return { id: "size:unknown", label: "Unknown size", rank: 6 };
  if (bytes === 0) return { id: "size:empty", label: "Empty", rank: 0 };
  if (bytes < 10 * KB) return { id: "size:tiny", label: "Tiny", rank: 1 };
  if (bytes < MB) return { id: "size:small", label: "Small", rank: 2 };
  if (bytes < 100 * MB) return { id: "size:medium", label: "Medium", rank: 3 };
  if (bytes < GB) return { id: "size:large", label: "Large", rank: 4 };
  return { id: "size:huge", label: "Huge", rank: 5 };
};

const modifiedInfo = (entry: FileSystemEntry, now: Date): GroupInfo => {
  const time = timeOf(entry);
  if (time === null) return { id: "modified:unknown", label: "No date", rank: 5 };
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
  const startLastWeek = startToday - 7 * DAY_MS;
  const startMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  if (time >= startToday) return { id: "modified:today", label: "Today", rank: 0 };
  if (time >= startYesterday) return { id: "modified:yesterday", label: "Yesterday", rank: 1 };
  if (time >= startLastWeek) return { id: "modified:week", label: "Last week", rank: 2 };
  if (time >= startMonth) return { id: "modified:month", label: "Earlier this month", rank: 3 };
  return { id: "modified:older", label: "Older", rank: 4 };
};

const infoFor = (groupBy: Exclude<GroupBy, "none">, entry: FileSystemEntry, now: Date): GroupInfo => {
  switch (groupBy) {
    case "name": {
      const letter = entry.name.charAt(0).toUpperCase();
      return /^[A-Z]$/.test(letter)
        ? { id: `name:${letter}`, label: letter, rank: 0 }
        : { id: "name:#", label: "#", rank: 0 };
    }
    case "type": {
      if (entry.type === "folder") return { id: "type:folder", label: "Folders", rank: 0 };
      const dot = entry.name.lastIndexOf(".");
      const ext = dot > 0 ? entry.name.slice(dot + 1).toUpperCase() : "No extension";
      return { id: `type:${ext}`, label: ext, rank: 1 };
    }
    case "size":
      return sizeInfo(entry.sizeBytes);
    case "modified":
      return modifiedInfo(entry, now);
  }
};

// Groups keep the order of the sorted list inside each group. Group headers are ordered by their rank, then label.
export const groupEntries = (entries: FileSystemEntry[], groupBy: GroupBy, now: Date = new Date()): EntryGroup[] => {
  if (groupBy === "none") {
    return [{ id: "all", label: "", items: entries }];
  }

  const groups = new Map<string, { label: string; rank: number; items: FileSystemEntry[] }>();
  for (const entry of entries) {
    const info = infoFor(groupBy, entry, now);
    const existing = groups.get(info.id);
    if (existing) {
      existing.items.push(entry);
    } else {
      groups.set(info.id, { label: info.label, rank: info.rank, items: [entry] });
    }
  }

  return [...groups.entries()]
    .sort(([, a], [, b]) => a.rank - b.rank || collator.compare(a.label, b.label))
    .map(([id, group]) => ({ id, label: group.label, items: group.items }));
};
