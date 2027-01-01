import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ readBytes: vi.fn() }));
vi.mock("../../api/editor", () => ({ editorApi: { readBytes: h.readBytes } }));

import { taskRegistry } from "../../shared/tasks/taskRegistry";
import PreviewPane from "./PreviewPane";

const created: Blob[] = [];
const revoked: string[] = [];

beforeEach(() => {
  taskRegistry.reset();
  h.readBytes.mockReset();
  created.length = 0;
  revoked.length = 0;
  (URL as unknown as Record<string, unknown>).createObjectURL = (b: Blob) => {
    created.push(b);
    return `blob:test/${created.length}`;
  };
  (URL as unknown as Record<string, unknown>).revokeObjectURL = (u: string) => revoked.push(u);
});

describe("PreviewPane", () => {
  it("renders markdown and strips anything dangerous", async () => {
    render(<PreviewPane kind="markdown" title="a.md" path={null} content={"# Hello\n\nsome **bold**\n\n<script>alert(1)</script>\n<img src=x onerror=alert(2)>"} />);
    expect((await screen.findByRole("heading", { name: "Hello", level: 1 })).tagName).toBe("H1");
    expect(screen.getByText("bold").tagName).toBe("STRONG");
    const html = document.body.innerHTML;
    expect(html).not.toContain("<script");
    expect(html).not.toContain("onerror");
  });

  it("shows html in a sandbox that cannot run scripts or touch the app", () => {
    render(<PreviewPane kind="html" title="a.html" path={null} content="<h1>Hi</h1>" />);
    const frame = screen.getByTitle("Preview of a.html") as HTMLIFrameElement;
    expect(frame.getAttribute("srcdoc")).toBe("<h1>Hi</h1>");
    expect(frame.getAttribute("sandbox")).toBe("");
  });

  it("shows svg as an image, so its scripts never run", () => {
    render(<PreviewPane kind="svg" title="a.svg" path={null} content={'<svg xmlns="http://www.w3.org/2000/svg"/>'} />);
    const img = screen.getByAltText("Preview of a.svg") as HTMLImageElement;
    expect(img.getAttribute("src")).toMatch(/^blob:/);
    expect(created[0].type).toBe("image/svg+xml");
  });

  it("loads an image from its file and releases it afterwards", async () => {
    h.readBytes.mockResolvedValue(new Uint8Array([1, 2, 3]));
    const { unmount } = render(<PreviewPane kind="image" title="p.png" path="C:/x/p.png" content="" />);
    const img = (await screen.findByAltText("Preview of p.png")) as HTMLImageElement;
    expect(h.readBytes).toHaveBeenCalledWith("C:/x/p.png");
    expect(img.getAttribute("src")).toBe("blob:test/1");
    expect(created[0].type).toBe("image/png");
    unmount();
    expect(revoked).toContain("blob:test/1");
  });

  it("shows a pdf in a frame", async () => {
    h.readBytes.mockResolvedValue(new Uint8Array([37, 80, 68, 70]));
    render(<PreviewPane kind="pdf" title="m.pdf" path="C:/x/m.pdf" content="" />);
    const frame = (await screen.findByTitle("Preview of m.pdf")) as HTMLIFrameElement;
    expect(frame.getAttribute("src")).toMatch(/^blob:/);
    expect(created[0].type).toBe("application/pdf");
  });

  it("R5/A2: a reload revision re-reads the image bytes and releases the old blob", async () => {
    h.readBytes.mockResolvedValueOnce(new Uint8Array([1, 2, 3])).mockResolvedValueOnce(new Uint8Array([4, 5]));
    const { rerender } = render(
      <PreviewPane kind="image" title="p.png" path="C:/x/p.png" content="" reloadRevision={0} />,
    );
    const first = (await screen.findByAltText("Preview of p.png")) as HTMLImageElement;
    expect(first.getAttribute("src")).toBe("blob:test/1");
    expect(revoked).not.toContain("blob:test/1");

    rerender(<PreviewPane kind="image" title="p.png" path="C:/x/p.png" content="" reloadRevision={1} />);
    const second = (await screen.findByAltText("Preview of p.png")) as HTMLImageElement;
    await waitFor(() => expect(second.getAttribute("src")).toBe("blob:test/2"));
    expect(h.readBytes).toHaveBeenCalledTimes(2);
    expect(h.readBytes).toHaveBeenLastCalledWith("C:/x/p.png");
    expect(revoked).toContain("blob:test/1");
  });

  it("R5/A2: a reload revision re-reads PDF bytes too", async () => {
    h.readBytes.mockResolvedValueOnce(new Uint8Array([37, 80, 68, 70])).mockResolvedValueOnce(new Uint8Array([37, 80, 68, 70, 1]));
    const { rerender } = render(
      <PreviewPane kind="pdf" title="m.pdf" path="C:/x/m.pdf" content="" reloadRevision={0} />,
    );
    const first = (await screen.findByTitle("Preview of m.pdf")) as HTMLIFrameElement;
    expect(first.getAttribute("src")).toBe("blob:test/1");

    rerender(<PreviewPane kind="pdf" title="m.pdf" path="C:/x/m.pdf" content="" reloadRevision={1} />);
    const second = (await screen.findByTitle("Preview of m.pdf")) as HTMLIFrameElement;
    await waitFor(() => expect(second.getAttribute("src")).toBe("blob:test/2"));
    expect(h.readBytes).toHaveBeenCalledTimes(2);
  });

  it("says plainly when the file cannot be loaded", async () => {
    h.readBytes.mockRejectedValue("The file was not found: C:/x/gone.png");
    render(<PreviewPane kind="image" title="gone.png" path="C:/x/gone.png" content="" />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("not found"));
  });

  it("R6: reading a preview file is listed per path while pending and ends when loaded", async () => {
    let resolveBytes!: (value: Uint8Array) => void;
    h.readBytes.mockReturnValue(
      new Promise<Uint8Array>((resolve) => {
        resolveBytes = resolve;
      }),
    );
    render(<PreviewPane kind="image" title="p.png" path="C:/x/p.png" content="" />);
    expect(taskRegistry.getSnapshot()).toMatchObject([
      { key: "preview:C:/x/p.png", label: "Reading p.png", state: "running" },
    ]);
    await act(async () => {
      resolveBytes(new Uint8Array([1, 2, 3]));
    });
    await screen.findByAltText("Preview of p.png");
    expect(taskRegistry.getSnapshot().filter((t) => t.state === "running")).toEqual([]);
  });

  it("R6: a failed preview read shows the same message and leaves no task running", async () => {
    let rejectBytes!: (reason: unknown) => void;
    h.readBytes.mockReturnValue(
      new Promise<Uint8Array>((_, reject) => {
        rejectBytes = reject;
      }),
    );
    render(<PreviewPane kind="image" title="gone.png" path="C:/x/gone.png" content="" />);
    expect(taskRegistry.getSnapshot()).toMatchObject([
      { key: "preview:C:/x/gone.png", label: "Reading gone.png", state: "running" },
    ]);
    await act(async () => {
      rejectBytes("The file was not found: C:/x/gone.png");
    });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("not found"));
    expect(taskRegistry.getSnapshot().filter((t) => t.state === "running")).toEqual([]);
  });
});
