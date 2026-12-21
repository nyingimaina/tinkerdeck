import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface BufferLike {
  buffer: {
    active: {
      length: number;
      getLine(index: number): { translateToString(trimRight?: boolean): string; isWrapped?: boolean } | undefined;
    };
  };
}

const h = vi.hoisted(() => {
  if (typeof HTMLCanvasElement !== "undefined") {
    HTMLCanvasElement.prototype.getContext = function () {
      return {
        fillStyle: "#000000",
        fillRect() {},
        getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 255]) }),
      };
    } as unknown as typeof HTMLCanvasElement.prototype.getContext;
  }
  return {
    term: null as null | BufferLike,
    oscIds: [] as number[],
    sink: null as null | ((bytes: Uint8Array) => void),
  };
});

vi.mock("@xterm/xterm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@xterm/xterm")>();
  class RecordingTerminal extends actual.Terminal {
    constructor(options?: ConstructorParameters<typeof actual.Terminal>[0]) {
      super(options);
      h.term = this as unknown as BufferLike;
      const parser = (
        this as unknown as {
          parser?: { registerOscHandler: (ident: number, cb: (data: string) => boolean) => { dispose(): void } };
        }
      ).parser;
      if (parser) {
        const register = parser.registerOscHandler.bind(parser);
        parser.registerOscHandler = (ident, cb) => {
          h.oscIds.push(ident);
          return register(ident, cb);
        };
      }
    }
  }
  return { ...actual, Terminal: RecordingTerminal };
});

vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    activate() {}
    dispose() {}
    fit() {}
  },
}));
vi.mock("./api/tauri", () => ({
  api: { resize: vi.fn(async () => {}), writeInput: vi.fn(async () => {}) },
  attachTerminal: vi.fn(async (_app: string, _terminal: string, sink: (b: Uint8Array) => void) => {
    h.sink = sink;
  }),
}));
vi.mock("./api/notifications", () => ({
  notificationsApi: { consoleFinished: vi.fn(async () => true) },
}));

import { TerminalHost } from "./features/terminals/TerminalHost";

function displayedText(): string {
  const buffer = h.term?.buffer.active;
  if (!buffer) return "";
  const lines: string[] = [];
  for (let i = 0; i < buffer.length; i += 1) {
    const line = buffer.getLine(i);
    if (!line) continue;
    const text = line.translateToString(true);
    if (text !== "" || i === 0) lines.push(text);
  }
  return lines.join("\n");
}

async function send(prefix: string, payload: string, suffix: string, terminator: "\x07" | "\x1b\\") {
  const bytes = new TextEncoder().encode(`${prefix}\x1b]697;${payload}${terminator}${suffix}`);
  await act(async () => {
    h.sink?.(bytes);
  });
  await waitFor(() => expect(displayedText()).toContain(suffix));
}

beforeEach(() => {
  h.term = null;
  h.oscIds = [];
  h.sink = null;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("R10/R12 stdin prompt opt-in sequence display", () => {
  it("R10/R12: a valid OSC 697 declaration is never shown as terminal text while surrounding output is shown normally", async () => {
    render(<TerminalHost appId="a1" terminalId="t1" visible state={{ kind: "running" }} theme="dark" onEdit={vi.fn()} />);
    await waitFor(() => expect(h.sink).toBeTypeOf("function"));

    await send("before-", '{"prompt":"Your name?","type":"text"}', "-after", "\x07");

    expect(displayedText()).toBe("before--after");
    expect(displayedText()).not.toContain("697");
    expect(displayedText()).not.toContain("Your name?");

    // The only OSC handlers TerminalHost registers are the shell-integration marks; a 697 handler
    // would be an alternate display path this test would catch.
    expect(h.oscIds).toEqual([133, 633]);
  });

  it("R12: a ST-terminated select declaration is consumed without stray text", async () => {
    render(<TerminalHost appId="a1" terminalId="t2" visible state={{ kind: "running" }} theme="dark" onEdit={vi.fn()} />);
    await waitFor(() => expect(h.sink).toBeTypeOf("function"));

    await send("pick ", '{"prompt":"Where?","type":"select","options":["a","b"]}', " now", "\x1b\\");

    expect(displayedText()).toBe("pick  now");
    expect(displayedText()).not.toContain("Where?");
    expect(displayedText()).not.toContain("options");
  });

  it("R12: malformed and truncated 697 sequences display no stray text and do not break output after them", async () => {
    render(<TerminalHost appId="a1" terminalId="t3" visible state={{ kind: "running" }} theme="dark" onEdit={vi.fn()} />);
    await waitFor(() => expect(h.sink).toBeTypeOf("function"));

    await send("bad-", "{not json", "-ok", "\x07");
    expect(displayedText()).toBe("bad--ok");

    // A truncated declaration is left incomplete by the program; it must not leak its payload
    // as visible text and normal output written before it stays visible.
    const truncated = new TextEncoder().encode('kept\x1b]697;{"prompt":"Never closed"');
    await act(async () => {
      h.sink?.(truncated);
    });
    await waitFor(() => expect(displayedText()).toContain("kept"));
    expect(displayedText()).not.toContain("Never closed");
    expect(displayedText()).not.toContain("697");
  });

  it("R10/R12: ordinary text that merely resembles the escape sequence is shown normally", async () => {
    render(<TerminalHost appId="a1" terminalId="t4" visible state={{ kind: "running" }} theme="dark" onEdit={vi.fn()} />);
    await waitFor(() => expect(h.sink).toBeTypeOf("function"));

    const plain = 'plain ]697;{"prompt":"Fake?","type":"text"} stays visible';
    await act(async () => {
      h.sink?.(new TextEncoder().encode(plain));
    });

    await waitFor(() => expect(displayedText()).toBe(plain));
    expect(h.oscIds).toEqual([133, 633]);
  });
});
