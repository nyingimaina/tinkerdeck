// The Git panel's one-operation gate (R15).
//
// useGit rebuilds its controller object on every render, so the gate cannot be keyed by controller
// identity. It is keyed by repository root instead: every Git action for one repository shares the
// same synchronous slot, so a second trigger in the same tick is refused before any work starts.
// A Hakiri conflict-proposal request takes the same slot, so at most one Git operation or one
// proposal request can ever run for a repository, and the slot is released in `finally` so a
// failure never leaves the panel stuck.

export interface OperationGate {
  /** The label of the operation holding the slot, or null while it is free. */
  label(): string | null;
  /**
   * Claim the single slot for a labelled operation. Synchronous, so a second trigger in the same
   * tick is refused. Returns the release for this claim, or null when another operation holds it.
   */
  begin(label: string): (() => void) | null;
  /** Called when the label changes, so a mounted panel can re-render. */
  subscribe(listener: () => void): () => void;
}

/** One independent slot, with a label and a subscription for the mounted panels. */
export function createOperationGate(): OperationGate {
  let current: string | null = null;
  const listeners = new Set<() => void>();
  const publish = () => listeners.forEach((listener) => listener());

  return {
    label: () => current,
    begin: (label) => {
      if (current !== null) return null;
      current = label;
      publish();
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (current !== label) return;
        current = null;
        publish();
      };
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

// Small and bounded: one entry per repository the developer has opened, never one per render.
const gates = new Map<string, OperationGate>();

/** The one gate for a repository root, shared by every Git-panel component for it (R15). */
export function operationGateFor(repository: string | null | undefined): OperationGate {
  const key = repository ?? "";
  let gate = gates.get(key);
  if (!gate) {
    gate = createOperationGate();
    gates.set(key, gate);
  }
  return gate;
}

/** Forget the shared gates; tests only, since they are process-wide by design. */
export function resetOperationGates(): void {
  gates.clear();
}
