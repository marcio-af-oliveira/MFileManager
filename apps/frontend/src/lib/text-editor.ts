// Editing helpers for the text editor textarea: real Tab indentation and Enter auto-indent, which
// the browser does not provide. All edits return the full new value plus the selection to restore.

export interface TextEdit {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

export interface HistoryEntry {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

const HISTORY_LIMIT = 200;
const TYPING_COALESCE_MS = 500;

// Snapshot undo/redo for the editor. The browser's native undo cannot cover programmatic edits
// (Tab, auto-indent, Format) in a controlled React textarea, so the editor keeps its own stack and
// the keyboard shortcuts and toolbar buttons both go through it. Consecutive keystrokes merge into
// one entry so undo steps back in word/phrase chunks instead of per character.
export const createEditorHistory = () => {
  const stack: HistoryEntry[] = [];
  let index = -1;
  let lastTypingAt = 0;

  return {
    reset(entry: HistoryEntry): void {
      stack.length = 0;
      stack.push(entry);
      index = 0;
      lastTypingAt = 0;
    },
    record(entry: HistoryEntry, typing: boolean): void {
      const now = Date.now();
      if (typing && index >= 0 && now - lastTypingAt < TYPING_COALESCE_MS) {
        stack[index] = entry;
      } else {
        stack.length = index + 1;
        stack.push(entry);
        if (stack.length > HISTORY_LIMIT) {
          stack.shift();
        }
        index = stack.length - 1;
      }
      lastTypingAt = typing ? now : 0;
    },
    undo(): HistoryEntry | null {
      if (index <= 0) {
        return null;
      }
      index -= 1;
      return { ...stack[index] };
    },
    redo(): HistoryEntry | null {
      if (index >= stack.length - 1) {
        return null;
      }
      index += 1;
      return { ...stack[index] };
    },
    canUndo: (): boolean => index > 0,
    canRedo: (): boolean => index < stack.length - 1
  };
};

export type EditorHistory = ReturnType<typeof createEditorHistory>;

const INDENT = "  ";

const lineStartOf = (value: string, caret: number): number => (value.lastIndexOf("\n", caret - 1) + 1) || 0;

const lineEndOf = (value: string, caret: number): number => {
  const index = value.indexOf("\n", caret);
  return index === -1 ? value.length : index;
};

// Tab: insert one indent step at the caret; with a multi-line selection, indent every selected line.
// Shift+Tab removes one step of leading space per selected line.
export const indentEdit = (value: string, selectionStart: number, selectionEnd: number, outdent: boolean): TextEdit => {
  const startLine = lineStartOf(value, selectionStart);
  const endLine = lineEndOf(value, Math.max(selectionStart, selectionEnd));
  const multiLine = value.slice(startLine, selectionEnd).includes("\n");

  if (outdent) {
    const lines = value.slice(startLine, endLine).split("\n");
    let removedBeforeStart = 0;
    let removedBeforeEnd = 0;
    const updated = lines.map((line, index) => {
      const match = /^( {1,2}|\t)/.exec(line);
      if (!match) {
        return line;
      }
      if (index === 0) {
        removedBeforeStart = match[0].length;
      }
      removedBeforeEnd += match[0].length;
      return line.slice(match[0].length);
    });
    return {
      value: value.slice(0, startLine) + updated.join("\n") + value.slice(endLine),
      selectionStart: Math.max(startLine, selectionStart - removedBeforeStart),
      selectionEnd: Math.max(selectionStart, selectionEnd - removedBeforeEnd)
    };
  }

  if (multiLine) {
    const lines = value.slice(startLine, endLine).split("\n");
    const lineCount = lines.length;
    const updated = lines.map((line) => INDENT + line);
    return {
      value: value.slice(0, startLine) + updated.join("\n") + value.slice(endLine),
      selectionStart: selectionStart + INDENT.length,
      selectionEnd: selectionEnd + INDENT.length * lineCount
    };
  }

  return {
    value: value.slice(0, selectionStart) + INDENT + value.slice(selectionEnd),
    selectionStart: selectionStart + INDENT.length,
    selectionEnd: selectionStart + INDENT.length
  };
};

// Enter: keep the current line's indentation. Inside an unclosed JSON bracket the caret lands on a
// new deeper line with the closing bracket moved below; after ":" or "-" YAML keeps nesting.
export const enterEdit = (value: string, caret: number): TextEdit => {
  const startLine = lineStartOf(value, caret);
  const line = value.slice(startLine, caret);
  const leading = /^\s*/.exec(line)![0];
  const trimmedEnd = line.trimEnd();

  const before = value.slice(0, caret);
  const after = value.slice(caret);
  const openMatch = /([{[])\s*$/.exec(before);
  const closeMatch = /^\s*([}\]])/.exec(after);
  if (openMatch && closeMatch) {
    const opens = openMatch[1];
    if (
      (opens === "{" && closeMatch[1] === "}") ||
      (opens === "[" && closeMatch[1] === "]")
    ) {
      const inner = leading + INDENT;
      const trimmedBefore = before.replace(/[ \t]+$/, "");
      const removed = before.length - trimmedBefore.length;
      const insertAt = caret - removed;
      const inserted = `\n${inner}\n${leading}`;
      return {
        value: trimmedBefore + inserted + after,
        selectionStart: insertAt + 1 + inner.length,
        selectionEnd: insertAt + 1 + inner.length
      };
    }
  }

  let extra = "";
  if (/[:[{]\s*$/.test(trimmedEnd)) {
    extra = INDENT;
  }
  // A bare list item continues as another item at the same level.
  const itemMatch = /^(\s*-\s+).*$/.exec(trimmedEnd);
  const nextLeading = itemMatch && !extra ? itemMatch[1] : leading + extra;
  const inserted = `\n${nextLeading}`;
  return {
    value: value.slice(0, caret) + inserted + value.slice(caret),
    selectionStart: caret + inserted.length,
    selectionEnd: caret + inserted.length
  };
};
