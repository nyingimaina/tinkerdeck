import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_DETECTION_OFF_TEXTS,
  STDIN_DETECTION_OFF_KEY,
  detectionOnFor,
  parseDetectionOff,
  readDetectionOffTexts,
  rememberDetectionChoice,
  setDetectionOff,
} from "./stdinDetectionPrefs";
import { effectivePromptControl, type PendingStdinPrompt } from "./stdinPrompt";

const promptOf = (text: string, id = "p1"): PendingStdinPrompt => ({
  id,
  terminalId: "t1",
  workspaceId: "a1",
  prompt: text,
  inputType: "text",
  options: [],
  detectedOptions: ["Y", "n"],
});

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("remembered detection-off question texts (R3, A1, A2)", () => {
  it("A1/R3/R6: malformed, non-array and invalid stored values fall back safely and unseen texts default to detection on", () => {
    expect(parseDetectionOff(null)).toEqual([]);
    expect(parseDetectionOff("not json")).toEqual([]);
    expect(parseDetectionOff('{"a":1}')).toEqual([]);
    expect(parseDetectionOff('["", 2, null, "Keep me", "Keep me", "Other"]')).toEqual([
      "Keep me",
      "Other",
    ]);

    localStorage.setItem(STDIN_DETECTION_OFF_KEY, "not json");
    expect(readDetectionOffTexts()).toEqual([]);
    expect(detectionOnFor(promptOf("Unseen question [Y/n]"))).toBe(true);

    localStorage.setItem(STDIN_DETECTION_OFF_KEY, '[""]');
    expect(detectionOnFor(promptOf("Unseen question [Y/n]"))).toBe(true);
  });

  it("A1/R6: keeps at most the 500 newest switched-off question texts, evicting the oldest first and newest last", () => {
    expect(MAX_DETECTION_OFF_TEXTS).toBe(500);
    for (let i = 0; i < MAX_DETECTION_OFF_TEXTS + 1; i += 1) {
      setDetectionOff(`Question ${i}? [Y/n]`, true);
    }
    const stored = readDetectionOffTexts();
    expect(stored).toHaveLength(MAX_DETECTION_OFF_TEXTS);
    expect(stored[0]).toBe("Question 1? [Y/n]");
    expect(stored[stored.length - 1]).toBe("Question 500? [Y/n]");
    expect(stored).not.toContain("Question 0? [Y/n]");
  });

  it("R6: a 501st switched-off text evicts the oldest entry so that evicted question opens with detection on again and can be switched off again", () => {
    for (let i = 0; i < MAX_DETECTION_OFF_TEXTS + 1; i += 1) {
      setDetectionOff(`Question ${i}? [Y/n]`, true);
    }
    const evicted = promptOf("Question 0? [Y/n]", "evicted");
    const newest = promptOf(`Question ${MAX_DETECTION_OFF_TEXTS}? [Y/n]`, "newest");
    expect(detectionOnFor(evicted)).toBe(true);
    expect(detectionOnFor(newest)).toBe(false);

    setDetectionOff(evicted.prompt, true);
    expect(detectionOnFor(evicted)).toBe(false);
    expect(readDetectionOffTexts()).toHaveLength(MAX_DETECTION_OFF_TEXTS);
    // Re-adding the evicted text is newest again and pushes out the next oldest text.
    expect(detectionOnFor(promptOf("Question 1? [Y/n]", "second-oldest"))).toBe(true);
  });

  it("R6: matches the exact question text including case, spacing and default hint, stores a 2000-character text verbatim and ignores empty entries", () => {
    const suffix = " [Y/n]?";
    const longText = `${"Q".repeat(2000 - suffix.length)}${suffix}`;
    expect(longText).toHaveLength(2000);
    setDetectionOff(longText, true);
    setDetectionOff("Other question? [Y/n]", true);
    expect(readDetectionOffTexts()).toEqual([longText, "Other question? [Y/n]"]);
    expect(localStorage.getItem(STDIN_DETECTION_OFF_KEY)).toContain(longText);
    expect(detectionOnFor(promptOf(longText, "p-long"))).toBe(false);
    expect(detectionOnFor(promptOf(longText, "p-long-other-terminal"))).toBe(false);
    expect(detectionOnFor(promptOf(longText.replace("[Y/n]", "[y/N]")))).toBe(true);
    expect(detectionOnFor(promptOf(longText.replace(" [Y/n]", "  [Y/n]")))).toBe(true);
    expect(detectionOnFor(promptOf(longText.replace(" [Y/n]", " [y/n]")))).toBe(true);

    localStorage.setItem(STDIN_DETECTION_OFF_KEY, '[""]');
    expect(readDetectionOffTexts()).toEqual([]);
    expect(detectionOnFor(promptOf(""))).toBe(true);
    setDetectionOff("", true);
    expect(readDetectionOffTexts()).toEqual([]);
  });

  it("R6: turning detection off for one question leaves other question texts and declared select options unchanged", () => {
    setDetectionOff("First question? [Y/n]", true);
    expect(detectionOnFor(promptOf("First question? [Y/n]", "p1"))).toBe(false);
    expect(detectionOnFor(promptOf("Second question? [Y/n]", "p2"))).toBe(true);
    expect(detectionOnFor(promptOf("First question? [y/N]", "p3"))).toBe(true);
    const declaredSelect = {
      inputType: "select" as const,
      options: ["staging", "production"],
      detectedOptions: ["Y", "n"],
    };
    expect(
      effectivePromptControl(
        declaredSelect,
        detectionOnFor(promptOf("First question? [Y/n]", "p4")),
      ),
    ).toEqual({
      inputType: "select",
      options: ["staging", "production"],
      detected: false,
    });
  });

  it("A1/R6: throwing storage reads and failing writes never block reading, toggling or remembering the live choice", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    const prompt = promptOf("Overwrite? [Y/n]");
    expect(readDetectionOffTexts()).toEqual([]);
    expect(detectionOnFor(prompt)).toBe(true);
    expect(() => rememberDetectionChoice(prompt, false)).not.toThrow();
    expect(detectionOnFor(prompt)).toBe(false);
    vi.restoreAllMocks();

    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota exceeded");
    });
    const second = promptOf("Delete? [Y/n]", "p2");
    expect(() => rememberDetectionChoice(second, false)).not.toThrow();
    expect(detectionOnFor(second)).toBe(false);
  });

  it("R3/R6/A2: toggling back on removes the exact question text from storage and later prompts with that text default to on", () => {
    const prompt = promptOf("Overwrite? [Y/n]");
    rememberDetectionChoice(prompt, false);
    expect(localStorage.getItem(STDIN_DETECTION_OFF_KEY)).toBe(
      JSON.stringify(["Overwrite? [Y/n]"]),
    );
    expect(detectionOnFor(promptOf("Overwrite? [Y/n]", "p2"))).toBe(false);

    rememberDetectionChoice(prompt, true);
    expect(readDetectionOffTexts()).toEqual([]);
    expect(detectionOnFor(promptOf("Overwrite? [Y/n]", "p3"))).toBe(true);
    expect(detectionOnFor(promptOf("Other question [Y/n]", "p4"))).toBe(true);
  });

  it("R3/A2: live per-prompt choice overrides even when the storage write fails so pane and submit agree", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota exceeded");
    });
    const prompt = promptOf("Overwrite? [Y/n]");
    rememberDetectionChoice(prompt, false);
    expect(detectionOnFor(prompt)).toBe(false);
    // A different prompt object for the same text falls back to stored state (still on).
    expect(detectionOnFor(promptOf("Overwrite? [Y/n]", "p2"))).toBe(true);

    rememberDetectionChoice(prompt, true);
    expect(detectionOnFor(prompt)).toBe(true);
  });
});
