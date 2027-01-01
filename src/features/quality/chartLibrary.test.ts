import { describe, expect, it } from "vitest";

const raw = import.meta.glob(["../../**/*.{ts,tsx}", "!../../**/*.test.{ts,tsx}", "../../../package.json"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const sources = Object.entries(raw).filter(([path]) => !path.endsWith("package.json"));
const name = (path: string) => path.replace(/^.*\//, "").replace(/\.tsx?$/, "");
/** Files that import `module` when they load; `import type` and `import()` do not count. */
const staticImporters = (module: string) =>
  sources
    .filter(([, text]) => new RegExp(`^(import|export)(?! type)\\b[^;]*?from\\s+"${module}"`, "m").test(text))
    .map(([path]) => name(path))
    .sort();

describe("chart library", () => {
  it("R6/A2: recharts is declared, with react-is on the same major as React", () => {
    const manifest = Object.entries(raw).find(([path]) => path.endsWith("package.json"))?.[1] ?? "{}";
    const { dependencies } = JSON.parse(manifest) as { dependencies: Record<string, string> };
    expect(dependencies.recharts).toMatch(/^\^3\./);
    expect(dependencies["react-is"].split(".")[0]).toBe(dependencies.react.split(".")[0]);
  });

  it("A2: only the lazily loaded report reaches recharts, so startup never loads it", () => {
    expect(staticImporters("recharts")).toEqual(["FileChart", "SeverityBar", "TrendChart"]);
    expect(staticImporters("\\./(FileChart|SeverityBar)")).toEqual(["AreaCards", "QualityReport"]);
    // The area cards draw a chart too, so they are held to the same rule.
    expect(staticImporters("\\./AreaCards").filter((file) => file !== "QualityReport")).toEqual([]);
    expect(staticImporters("\\./TrendChart")).toEqual([]);
    expect(staticImporters("[^\"]*/QualityReport")).toEqual([]);
  });
});
