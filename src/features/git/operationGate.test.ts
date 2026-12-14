import { beforeEach, describe, expect, it } from "vitest";
import { createOperationGate, operationGateFor, resetOperationGates } from "./operationGate";

describe("operationGate (R15)", () => {
  beforeEach(() => resetOperationGates());

  it("R15 a second begin is refused while the first operation holds the slot", () => {
    const gate = createOperationGate();
    const release = gate.begin("Merge");
    expect(release).not.toBeNull();
    expect(gate.label()).toBe("Merge");

    expect(gate.begin("Commit")).toBeNull();
    expect(gate.label()).toBe("Merge");

    release?.();
    expect(gate.label()).toBeNull();
    expect(gate.begin("Commit")).not.toBeNull();
  });

  it("R15 a stale duplicate release cannot free a later claim", () => {
    const gate = createOperationGate();
    const first = gate.begin("Merge");
    first?.();
    const second = gate.begin("Commit");
    first?.();
    expect(gate.label()).toBe("Commit");
    second?.();
    expect(gate.label()).toBeNull();
  });

  it("R15 one gate is shared per repository root and separate roots do not block each other", () => {
    const repo = operationGateFor("C:\\repo");
    expect(operationGateFor("C:\\repo")).toBe(repo);
    const other = operationGateFor("C:\\other");
    expect(other).not.toBe(repo);

    const release = repo.begin("Merge");
    expect(other.begin("Commit")).not.toBeNull();
    release?.();
  });

  it("R15 the label is published to subscribers and cleared on release", () => {
    const gate = createOperationGate();
    const seen: (string | null)[] = [];
    const stop = gate.subscribe(() => seen.push(gate.label()));
    const release = gate.begin("Sync");
    release?.();
    stop();
    expect(seen).toEqual(["Sync", null]);
  });
});
