// First-save extension rules for an untitled editor document (R10, A1).
// Kept pure so the prompt refuses malformed input before any OS save dialog opens.

export const MAX_EXTENSION_LENGTH = 16;

export type ExtensionResult = { ok: true; extension: string } | { ok: false; message: string };

/**
 * Check and normalise a file extension the user typed or picked. A valid extension is 1-16
 * letters, digits, hyphens or underscores, starts with a letter or digit and contains no dot,
 * space or path separator; it is returned lower-case.
 */
export function validateExtension(raw: string): ExtensionResult {
  if (raw.length === 0 || raw.trim().length === 0) {
    return { ok: false, message: "Choose a file extension." };
  }
  if (raw !== raw.trim()) {
    return { ok: false, message: "A file extension cannot start or end with a space." };
  }
  if (raw === ".") {
    return { ok: false, message: "Enter an extension such as md, without a dot." };
  }
  if (raw.includes(".")) {
    return { ok: false, message: "A file extension cannot contain a dot." };
  }
  if (/[\\/]/.test(raw)) {
    return { ok: false, message: "A file extension cannot contain a folder separator." };
  }
  if (/\s/.test(raw)) {
    return { ok: false, message: "A file extension cannot contain spaces." };
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(raw)) {
    return { ok: false, message: "Use letters, numbers, hyphens or underscores for the extension." };
  }
  if (raw.length > MAX_EXTENSION_LENGTH) {
    return { ok: false, message: `A file extension can be at most ${MAX_EXTENSION_LENGTH} characters.` };
  }
  return { ok: true, extension: raw.toLowerCase() };
}

/** The default save-dialog name for a document with the normalised extension, e.g. "new 1.md". */
export function withExtension(title: string, extension: string): string {
  const name = title.trim() || "untitled";
  return `${name}.${extension}`;
}
