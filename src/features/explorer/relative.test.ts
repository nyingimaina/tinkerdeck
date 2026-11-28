import { describe, expect, it } from "vitest";
import { pathParts, relativePath, samePath, withinPath } from "./relative";

describe("explorer relative paths (R8)", () => {
  it("R8: Copy relative path is the path under the owning workspace root, ignoring case", () => {
    expect(relativePath("C:\\Work\\Shop\\src\\a.ts", "c:\\work\\shop")).toBe("src\\a.ts");
    expect(relativePath("C:/work/shop/README.md", "C:\\Work\\Shop\\")).toBe("README.md");
  });

  it("R8: a workspace root folder's own relative path is empty, so it copies as the root", () => {
    expect(relativePath("C:\\work\\shop", "C:\\work\\shop")).toBe("");
  });

  it("R8: a path outside the root has no relative form, and a shared prefix is not a match", () => {
    expect(relativePath("D:\\other\\a.ts", "C:\\work\\shop")).toBeNull();
    expect(relativePath("C:\\work\\shopper\\a.ts", "C:\\work\\shop")).toBeNull();
    expect(relativePath("C:\\work\\shop\\a.ts", null)).toBeNull();
  });

  it("R10: folder names with spaces or non-ASCII characters keep their exact text", () => {
    expect(relativePath("C:\\work\\shop\\my folder\\naïve café", "C:\\work\\shop")).toBe("my folder\\naïve café");
  });

  it("R8: whole path components drive withinPath and samePath", () => {
    expect(withinPath("C:\\work\\shop\\src", "C:\\work\\shop")).toBe(true);
    expect(withinPath("C:\\work\\shopper", "C:\\work\\shop")).toBe(false);
    expect(samePath("C:/Work/Shop/", "c:\\work\\shop")).toBe(true);
    expect(pathParts("C:\\\\work\\\\shop\\")).toEqual(["C:", "work", "shop"]);
  });
});
