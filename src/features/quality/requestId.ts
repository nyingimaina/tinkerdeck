/** One id per Hakiri request, so it can be cancelled and a late reply recognised. */
export function newRequestId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `quality-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
