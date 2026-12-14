import { describe, expect, it } from "vitest";
import { decodeSelection, encodeSelection, toolForModel } from "./modelSelection";

describe("modelSelection (R5)", () => {
  it("R5 round-trips a picked tool and model", () => {
    const value = encodeSelection("opencode", "opencode/gpt-5");
    expect(value).not.toBe("opencode/gpt-5");
    expect(decodeSelection(value)).toEqual({ tool: "opencode", model: "opencode/gpt-5" });
  });

  it("R5 keeps a blank model as Hakiri's default with no tool", () => {
    expect(encodeSelection("opencode", "   ")).toBe("");
    expect(decodeSelection("")).toEqual({ tool: null, model: null });
  });

  it("R5 sends a typed model with no known tool as the bare model", () => {
    expect(encodeSelection(null, "  my-model  ")).toBe("my-model");
    expect(decodeSelection("my-model")).toEqual({ tool: null, model: "my-model" });
  });

  it("R5 keeps the picked tool when the same model name appears under two tools", () => {
    const fromOpenCode = encodeSelection("opencode", "shared-model");
    const fromClaude = encodeSelection("claude", "shared-model");

    expect(fromOpenCode).not.toBe(fromClaude);
    expect(decodeSelection(fromOpenCode).tool).toBe("opencode");
    expect(decodeSelection(fromClaude).tool).toBe("claude");
  });

  it("R5 resolves a model to the tool the developer picked, even when another tool also reports it", () => {
    const tools = [
      { id: "claude", models: ["shared-model"] },
      { id: "opencode", models: ["shared-model"] },
    ];

    expect(toolForModel(tools, "shared-model", "opencode")).toBe("opencode");
  });

  it("R5 resolves a model with no saved tool to the tool that reports it", () => {
    const tools = [
      { id: "claude", models: ["opus"] },
      { id: "opencode", models: ["gpt-5"] },
    ];

    expect(toolForModel(tools, "gpt-5", null)).toBe("opencode");
    expect(toolForModel(tools, "unknown", null)).toBeNull();
  });
});
