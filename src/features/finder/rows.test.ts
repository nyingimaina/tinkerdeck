import { describe, expect, it } from "vitest";
import type { AppDef } from "../../state/model";
import { fileRow, filterFileRows, RESULT_LIMIT, searchRow } from "./rows";

const apps: AppDef[] = [
  { id: "one", name: "Alpha", root: "C:\\one", terminals: [] },
  { id: "two", name: "Beta", root: "C:\\two", terminals: [] },
];

describe("finder rows (R1, R2)", () => {
  it("R1: a file row names its workspace and path relative to that root", () => {
    const row = fileRow({ root: "C:\\one", path: "C:\\one\\src\\deep\\file.ts" }, apps);

    expect(row.workspaceName).toBe("Alpha");
    expect(row.relative).toBe("src\\deep\\file.ts");
    expect(row.path).toBe("C:\\one\\src\\deep\\file.ts");
  });

  it("R1: the same file name in two workspaces makes two distinct rows", () => {
    const one = fileRow({ root: "C:\\one", path: "C:\\one\\same.ts" }, apps);
    const two = fileRow({ root: "C:\\two", path: "C:\\two\\same.ts" }, apps);

    expect(one.workspaceName).toBe("Alpha");
    expect(two.workspaceName).toBe("Beta");
    expect(one.key).not.toBe(two.key);
  });

  it("R2: a search row carries the workspace, relative path, line and shortened snippet", () => {
    const row = searchRow(
      { root: "C:\\two", path: "C:\\two\\lib\\a.ts", line: 7, snippet: "…needle…" },
      apps,
    );

    expect(row.workspaceName).toBe("Beta");
    expect(row.relative).toBe("lib\\a.ts");
    expect(row.line).toBe(7);
    expect(row.snippet).toBe("…needle…");
  });

  it("R1: a blank query matches nothing, so the tree is not dumped", () => {
    const rows = [fileRow({ root: "C:\\one", path: "C:\\one\\a.ts" }, apps)];

    expect(filterFileRows(rows, "")).toEqual({ rows: [], limited: false });
    expect(filterFileRows(rows, "   ")).toEqual({ rows: [], limited: false });
  });

  it("R1: filtering is case-insensitive and matches a file name inside the relative path", () => {
    const rows = [
      fileRow({ root: "C:\\one", path: "C:\\one\\src\\Index.TS" }, apps),
      fileRow({ root: "C:\\one", path: "C:\\one\\other.ts" }, apps),
    ];

    const result = filterFileRows(rows, "index");

    expect(result.rows.map((r) => r.relative)).toEqual(["src\\Index.TS"]);
  });

  it("R1: more matches than the display limit keeps the first and says it was limited", () => {
    const rows = Array.from({ length: RESULT_LIMIT + 1 }, (_, i) =>
      fileRow({ root: "C:\\one", path: `C:\\one\\hit-${i}.ts` }, apps),
    );

    const result = filterFileRows(rows, "hit");

    expect(result.rows).toHaveLength(RESULT_LIMIT);
    expect(result.limited).toBe(true);
  });

  it("R6: exactly the display limit is complete, one more is limited", () => {
    const exact = Array.from({ length: RESULT_LIMIT }, (_, i) =>
      fileRow({ root: "C:\\one", path: `C:\\one\\hit-${i}.ts` }, apps),
    );
    expect(filterFileRows(exact, "hit")).toMatchObject({ limited: false });
    expect(filterFileRows(exact, "hit").rows).toHaveLength(RESULT_LIMIT);

    const over = [
      ...exact,
      fileRow({ root: "C:\\one", path: "C:\\one\\hit-extra.ts" }, apps),
    ];
    const result = filterFileRows(over, "hit");
    expect(result.rows).toHaveLength(RESULT_LIMIT);
    expect(result.limited).toBe(true);
  });

  it("R7: quick-open matching is case-insensitive, literal and scoped to the relative path", () => {
    const rows = [
      fileRow({ root: "C:\\one", path: "C:\\one\\src\\A.C" }, apps),
      fileRow({ root: "C:\\one", path: "C:\\one\\src\\abc.ts" }, apps),
    ];

    expect(filterFileRows(rows, "a.c").rows.map((r) => r.relative)).toEqual(["src\\A.C"]);
    expect(filterFileRows(rows, "ABC").rows.map((r) => r.relative)).toEqual(["src\\abc.ts"]);
  });
});
