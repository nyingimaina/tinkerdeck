import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ResourceUsage } from "../../api/resources";

const h = vi.hoisted(() => ({ usage: vi.fn(), onUsage: vi.fn() }));
vi.mock("../../api/resources", () => ({ resourceApi: h }));

import { ResourceUsageProvider, useResourceUsage } from "./ResourceUsageProvider";

const ready = (cpuPercent: number, memoryBytes = 1024 ** 3): ResourceUsage => ({
  state: "ready",
  total: { cpuPercent, memoryBytes },
  breakdown: [
    { workspaceId: "ws", cpuPercent, memoryBytes },
    { workspaceId: null, cpuPercent: 1, memoryBytes: 512 },
  ],
});

const measuring: ResourceUsage = {
  state: "measuring",
  total: { cpuPercent: 0, memoryBytes: 0 },
  breakdown: [],
};

const unavailable: ResourceUsage = {
  state: "unavailable",
  total: { cpuPercent: 0, memoryBytes: 0 },
  breakdown: [],
};

function Probe() {
  const usage = useResourceUsage();
  return <pre data-testid="usage">{JSON.stringify(usage)}</pre>;
}

const shown = () => JSON.parse(screen.getByTestId("usage").textContent ?? "null") as ResourceUsage;

let emit: (usage: ResourceUsage) => void;
let stop: ReturnType<typeof vi.fn>;

beforeEach(() => {
  h.usage.mockReset();
  h.onUsage.mockReset();
  stop = vi.fn();
  emit = () => {};
  h.onUsage.mockImplementation(async (cb: (usage: ResourceUsage) => void) => {
    emit = cb;
    return stop;
  });
});

describe("ResourceUsageProvider (R6, R10)", () => {
  it("R10: starts on Measuring… then shows the first reading once it arrives", async () => {
    h.usage.mockResolvedValue(ready(12.5));
    render(
      <ResourceUsageProvider>
        <Probe />
      </ResourceUsageProvider>,
    );
    expect(shown().state).toBe("measuring");

    await waitFor(() => expect(shown().state).toBe("ready"));
    expect(shown().total).toEqual({ cpuPercent: 12.5, memoryBytes: 1024 ** 3 });
  });

  it("R6: subscribes once and replaces the previous sample with each 2-second event", async () => {
    h.usage.mockResolvedValue(ready(10));
    render(
      <ResourceUsageProvider>
        <Probe />
      </ResourceUsageProvider>,
    );
    await waitFor(() => expect(h.onUsage).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(shown().total.cpuPercent).toBe(10));

    act(() => emit(ready(25, 2 * 1024 ** 3)));
    expect(shown().total).toEqual({ cpuPercent: 25, memoryBytes: 2 * 1024 ** 3 });
    act(() => emit(ready(5, 256)));
    expect(shown().total).toEqual({ cpuPercent: 5, memoryBytes: 256 });
    expect(shown().breakdown).toHaveLength(2);
    expect(h.onUsage).toHaveBeenCalledTimes(1);
  });

  it("R6: releases the subscription when unmounted", async () => {
    h.usage.mockResolvedValue(ready(10));
    const { unmount } = render(
      <ResourceUsageProvider>
        <Probe />
      </ResourceUsageProvider>,
    );
    await waitFor(() => expect(h.onUsage).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(shown().state).toBe("ready"));
    unmount();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("R6: a live event wins over a slower first reading that resolves afterwards", async () => {
    let resolveUsage: (usage: ResourceUsage) => void = () => {};
    h.usage.mockImplementation(
      () =>
        new Promise<ResourceUsage>((resolve) => {
          resolveUsage = resolve;
        }),
    );
    render(
      <ResourceUsageProvider>
        <Probe />
      </ResourceUsageProvider>,
    );
    await waitFor(() => expect(h.onUsage).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(h.usage).toHaveBeenCalledTimes(1));

    act(() => emit(ready(40)));
    expect(shown().total.cpuPercent).toBe(40);
    await act(async () => resolveUsage(ready(1)));
    expect(shown().total.cpuPercent).toBe(40);
  });

  it("R10: shows Usage unavailable when the first reading or the subscription fails, and recovers", async () => {
    h.usage.mockResolvedValueOnce(unavailable);
    const { rerender } = render(
      <ResourceUsageProvider>
        <Probe />
      </ResourceUsageProvider>,
    );
    await waitFor(() => expect(shown().state).toBe("unavailable"));

    h.onUsage.mockRejectedValueOnce(new Error("offline"));
    rerender(
      <ResourceUsageProvider enabled={false}>
        <Probe />
      </ResourceUsageProvider>,
    );
    await waitFor(() => expect(shown().state).toBe("measuring"));
    rerender(
      <ResourceUsageProvider enabled>
        <Probe />
      </ResourceUsageProvider>,
    );
    await waitFor(() => expect(shown().state).toBe("unavailable"));

    h.usage.mockResolvedValueOnce(ready(7));
    rerender(
      <ResourceUsageProvider enabled={false}>
        <Probe />
      </ResourceUsageProvider>,
    );
    await waitFor(() => expect(shown().state).toBe("measuring"));
    rerender(
      <ResourceUsageProvider enabled>
        <Probe />
      </ResourceUsageProvider>,
    );
    await waitFor(() => expect(shown().state).toBe("ready"));
    expect(shown().total.cpuPercent).toBe(7);
  });
});

describe("ResourceUsageProvider preference gate (R7)", () => {
  it("R7: does not subscribe or fetch while the readout is off, and resumes when switched back on", async () => {
    h.usage.mockResolvedValue(ready(9));
    const { rerender, unmount } = render(
      <ResourceUsageProvider enabled={false}>
        <Probe />
      </ResourceUsageProvider>,
    );
    expect(shown()).toEqual(measuring);
    expect(h.onUsage).not.toHaveBeenCalled();
    expect(h.usage).not.toHaveBeenCalled();

    rerender(
      <ResourceUsageProvider enabled>
        <Probe />
      </ResourceUsageProvider>,
    );
    await waitFor(() => expect(shown().state).toBe("ready"));
    expect(h.onUsage).toHaveBeenCalledTimes(1);
    expect(h.usage).toHaveBeenCalledTimes(1);

    rerender(
      <ResourceUsageProvider enabled={false}>
        <Probe />
      </ResourceUsageProvider>,
    );
    await waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
    expect(shown()).toEqual(measuring);

    unmount();
    expect(stop).toHaveBeenCalledTimes(1);
  });
});
