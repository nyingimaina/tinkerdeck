import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TabCloseButton } from "./TabCloseButton";

describe("TabCloseButton (R2)", () => {
  it("R2: renders a real button with a drawn X, not a font glyph", () => {
    render(<TabCloseButton label="Close api" onClick={vi.fn()} />);

    const button = screen.getByRole("button", { name: "Close api" });
    expect(button).toHaveAttribute("type", "button");
    expect(button.textContent).toBe("");
    expect(button.querySelector("svg path")).not.toBeNull();
    expect(button).not.toHaveTextContent("×");
  });

  it("R2: stops the click from bubbling to the tab and invokes its handler once", async () => {
    const onTabClick = vi.fn();
    const onClose = vi.fn();
    render(
      <div onClick={onTabClick}>
        <TabCloseButton label="Close api" onClick={onClose} />
      </div>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Close api" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onTabClick).not.toHaveBeenCalled();
  });
});
