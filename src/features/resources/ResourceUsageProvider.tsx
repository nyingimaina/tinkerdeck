// Subscribes once to the core's 2-second resource samples and exposes the latest reading by context
// so only the footer readout and the breakdown pane re-render, never the whole window (R6, R8, R10).
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { resourceApi, type ResourceUsage } from "../../api/resources";

const MEASURING: ResourceUsage = {
  state: "measuring",
  total: { cpuPercent: 0, memoryBytes: 0 },
  breakdown: [],
};

const UNAVAILABLE: ResourceUsage = {
  state: "unavailable",
  total: { cpuPercent: 0, memoryBytes: 0 },
  breakdown: [],
};

/** The latest reading; default is the pre-first-sample Measuring state (R10). */
export const ResourceUsageContext = createContext<ResourceUsage>(MEASURING);

export function useResourceUsage(): ResourceUsage {
  return useContext(ResourceUsageContext);
}

export interface ResourceUsageProviderProps {
  /** False stops listening and fetching while the readout preference is off (R7). */
  enabled?: boolean;
  children: ReactNode;
}

/**
 * One event subscription for the whole window. The latest sample replaces the previous one and
 * core state (Measuring/Ready/Unavailable) is shown as sent, never filled in with fake zeros (R6,
 * R10). When disabled the subscription and any in-flight work are released; enabling again reads
 * the current state first so recovery never needs a restart.
 */
export function ResourceUsageProvider({ enabled = true, children }: ResourceUsageProviderProps) {
  const [usage, setUsage] = useState<ResourceUsage>(MEASURING);

  useEffect(() => {
    if (!enabled) {
      setUsage(MEASURING);
      return;
    }
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    let gotEvent = false;
    const apply = (next: ResourceUsage) => {
      if (!cancelled) setUsage(next);
    };

    (async () => {
      try {
        const stop = await resourceApi.onUsage((next) => {
          gotEvent = true;
          apply(next);
        });
        if (cancelled) {
          stop();
          return;
        }
        unlisten = stop;
        const current = await resourceApi.usage();
        if (!gotEvent) apply(current);
      } catch {
        if (!cancelled) setUsage(UNAVAILABLE);
      }
    })();

    return () => {
      cancelled = true;
      unlisten?.();
      unlisten = null;
    };
  }, [enabled]);

  return <ResourceUsageContext.Provider value={usage}>{children}</ResourceUsageContext.Provider>;
}
