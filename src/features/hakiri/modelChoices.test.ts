import { describe, expect, it } from "vitest";
import type { HakiriToolModels, ModelListing } from "../../api/tauri";
import { modelChoices } from "./modelChoices";

const tool = (over: Partial<HakiriToolModels> = {}): HakiriToolModels => ({
  id: "claude",
  title: "Claude",
  found: true,
  ready: true,
  listsModels: true,
  models: ["opus", "sonnet"],
  error: null,
  ...over,
});
const listing = (over: Partial<ModelListing> = {}): ModelListing => ({ listed: true, tools: [tool()], ...over });

describe("modelChoices (R5, R6)", () => {
  it("R6 groups only installed tools that can list models, keyed by tool", () => {
    const result = modelChoices({
      available: true,
      listing: listing({
        tools: [
          tool({ id: "claude", title: "Claude", models: ["opus"] }),
          tool({ id: "gemini", title: "Gemini", models: ["pro", "flash"] }),
          tool({ id: "gone", title: "Gone", found: false, models: [] }),
          tool({ id: "empty", title: "Empty", models: [] }),
        ],
      }),
      listingFailed: false,
      savedModel: null,
    });

    expect(result.canList).toBe(true);
    expect(result.fallback).toBeNull();
    expect(result.groups).toEqual([
      { id: "claude", title: "Claude", models: ["opus"] },
      { id: "gemini", title: "Gemini", models: ["pro", "flash"] },
    ]);
  });

  it("R5 falls back to typing when no Hakiri is found", () => {
    const result = modelChoices({ available: false, listing: null, listingFailed: false, savedModel: null });

    expect(result).toEqual({ groups: [], unlistable: [], unreported: null, canList: false, fallback: "unavailable" });
  });

  it("R5 falls back to typing when the listing failed or timed out", () => {
    const result = modelChoices({ available: true, listing: null, listingFailed: true, savedModel: null });

    expect(result.canList).toBe(false);
    expect(result.fallback).toBe("failed");
  });

  it("R5 does not fall back while the listing is still loading", () => {
    const result = modelChoices({ available: true, listing: null, listingFailed: false, savedModel: null });

    expect(result.canList).toBe(false);
    expect(result.fallback).toBeNull();
  });

  it("R5 reports the reasons a usable list cannot be shown instead of inventing one", () => {
    expect(
      modelChoices({ available: true, listing: { listed: false, tools: [] }, listingFailed: false, savedModel: null })
        .fallback,
    ).toBe("notListed");
    expect(
      modelChoices({ available: true, listing: listing({ tools: [] }), listingFailed: false, savedModel: null }).fallback,
    ).toBe("noTools");
    expect(
      modelChoices({
        available: true,
        listing: listing({ tools: [tool({ listsModels: false, models: [] })] }),
        listingFailed: false,
        savedModel: null,
      }).fallback,
    ).toBe("noModels");
  });

  it("R5 keeps a list for a tool that can list models and marks only the tool that cannot", () => {
    const result = modelChoices({
      available: true,
      listing: listing({
        tools: [
          tool({ id: "claude", title: "Claude", listsModels: true, models: ["opus"] }),
          tool({ id: "legacy", title: "Legacy", listsModels: false, models: [], error: "cannot list" }),
        ],
      }),
      listingFailed: false,
      savedModel: null,
    });

    expect(result.canList).toBe(true);
    expect(result.groups).toEqual([{ id: "claude", title: "Claude", models: ["opus"] }]);
    expect(result.unlistable).toEqual([{ id: "legacy", title: "Legacy", error: "cannot list" }]);
    expect(result.fallback).toBeNull();
  });

  it("R6 keeps a saved model Hakiri no longer reports as its own option", () => {
    const result = modelChoices({ available: true, listing: listing(), listingFailed: false, savedModel: "retired-model" });

    expect(result.unreported).toBe("retired-model");
  });

  it("R6 does not mark a saved model that Hakiri still reports", () => {
    const result = modelChoices({ available: true, listing: listing(), listingFailed: false, savedModel: "opus" });

    expect(result.unreported).toBeNull();
  });

  it("R6 falls back to the tool id when Hakiri gives no title", () => {
    const result = modelChoices({
      available: true,
      listing: listing({ tools: [tool({ id: "claude", title: "", models: ["opus"] })] }),
      listingFailed: false,
      savedModel: null,
    });

    expect(result.groups[0].title).toBe("claude");
  });
});
