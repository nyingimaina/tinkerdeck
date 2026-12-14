import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SyncOffer } from "./SyncOffer";

describe("SyncOffer (R3)", () => {
  it("R3: offers a named Sync and runs nothing until the developer chooses it", async () => {
    const onSync = vi.fn();
    render(<SyncOffer onSync={onSync} />);

    expect(screen.getByRole("alert")).toHaveTextContent(/Committed/);
    expect(onSync).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Sync now" }));
    expect(onSync).toHaveBeenCalledTimes(1);
  });

  it("R15: disables and ignores the offered Sync while a Git operation runs", async () => {
    const onSync = vi.fn();
    const { rerender } = render(<SyncOffer onSync={onSync} busy />);

    expect(screen.getByRole("alert")).toHaveTextContent(/A Git operation is running/);
    const sync = screen.getByRole("button", { name: "Sync now" });
    expect(sync).toBeDisabled();
    await userEvent.click(sync);
    expect(onSync).not.toHaveBeenCalled();

    rerender(<SyncOffer onSync={onSync} busy={false} />);
    expect(screen.getByRole("button", { name: "Sync now" })).not.toBeDisabled();
  });
});
