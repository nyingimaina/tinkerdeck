// Pure path helpers for the explorer's context menu (R8, R10). No disk access, no React.
//
// Windows is case-insensitive and path components are compared as whole parts, so `C:\foo` never
// matches `C:\foobar`. The result uses backslashes because the app only runs on Windows.

/** Split a path into whole components, ignoring empty ones and any trailing separator. */
export function pathParts(path: string): string[] {
  return path.split(/[\\/]+/).filter(Boolean);
}

function sameParts(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((part, i) => part.toLowerCase() === b[i].toLowerCase());
}

/** True when `child` is `parent` itself or lies under it. */
export function withinPath(child: string, parent: string): boolean {
  const childParts = pathParts(child);
  const parentParts = pathParts(parent);
  return (
    childParts.length >= parentParts.length &&
    parentParts.every((part, i) => part.toLowerCase() === childParts[i].toLowerCase())
  );
}

/**
 * The path relative to `root`, or null when the path is not under that root (R8). A path equal to
 * the root returns an empty string, which callers treat as "the root itself".
 */
export function relativePath(path: string, root: string | null | undefined): string | null {
  if (!root) return null;
  if (!withinPath(path, root)) return null;
  const childParts = pathParts(path);
  const rootParts = pathParts(root);
  return childParts.slice(rootParts.length).join("\\");
}

/** True when two paths name the same place on Windows, ignoring case and slash style. */
export function samePath(a: string, b: string): boolean {
  return sameParts(pathParts(a), pathParts(b));
}
