import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// Freezes what the Check view and the tab did before saved history was added (USR-004).
const { quality } = vi.hoisted(() => ({
  quality: {
    availability: vi.fn(async () => ({ reason: null, included: "Untracked files are included." })),
    starterRules: vi.fn(async () => ({ status: "notNeeded", message: null, rules: [], saved: false })),
    rules: vi.fn(async () => ({ notice: null, defaults: [], global: [], workspace: [], starterDone: true })),
    runCheck: vi.fn(),
    // Added with rule areas (R8); nothing to sort leaves the view as it was.
    sortRules: vi.fn(async () => ({ status: "notNeeded", message: null, sorted: 0 })),
    // Added with saved history (R1); an empty one leaves the view as it was.
    historyPage: vi.fn(async () => ({ entries: [], page: 1, pages: 1, total: 0 })),
    // Added with the overview (R9); with no saved check it only shows unmeasured cards.
    historyOverview: vi.fn(async () => ({ latest: null, previous: null, newerNotCounted: false, rulesDiffer: {} })),
  },
}));
vi.mock("../../api/quality", () => ({ qualityApi: quality }));
vi.mock("../../api/tauri", () => ({ api: { gitLog: vi.fn(), hakiriCancelGenerate: vi.fn() }, errorText: String }));

import { QualityTab } from "./QualityTab.tsx";

describe("A5 characterization: the Check view as it was", () => {
  it("A5: opens on Check with the three modes, uncommitted chosen, no report and no run", async () => {
    render(<QualityTab workspaceId="w" workspaceName="Shop" />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Run check" })).toBeEnabled());

    expect(screen.getByRole("tab", { name: "Check" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Rules" })).toHaveAttribute("aria-selected", "false");
    const modes = screen.getAllByRole("radio");
    expect(modes).toHaveLength(3);
    expect(modes[0]).toBeChecked();
    expect(screen.queryByRole("region", { name: "Check result" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    expect(quality.runCheck).not.toHaveBeenCalled();
  });
});
