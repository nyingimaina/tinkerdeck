import { describe, expect, it } from "vitest";
import { nextRequestId } from "./requestId";

describe("finder request ids (A4)", () => {
  it("A4: every request id is larger than the last, so a newer request always supersedes an older one", () => {
    const first = nextRequestId();
    const second = nextRequestId();
    const third = nextRequestId();

    expect(second).toBeGreaterThan(first);
    expect(third).toBeGreaterThan(second);
  });
});
