import { describe, expect, it } from "vitest";
import {
  MAX_ADDRESS_LENGTH,
  SEARCH_BASE,
  START_ADDRESS,
  displayAddress,
  isWebAddress,
  resolveAddress,
} from "./browserAddress";

describe("browser address", () => {
  it("R4: opens any full web address as itself, not only the workspace dev server", () => {
    expect(resolveAddress("https://example.org/docs/page?tab=2")).toEqual({
      kind: "url",
      url: "https://example.org/docs/page?tab=2",
    });
    expect(resolveAddress("http://192.168.1.20:8080/")).toEqual({
      kind: "url",
      url: "http://192.168.1.20:8080/",
    });
  });

  it("R4: a local development address such as localhost:3000 opens as a site", () => {
    expect(resolveAddress("localhost:3000")).toEqual({
      kind: "url",
      url: "http://localhost:3000",
    });
    expect(resolveAddress("localhost")).toEqual({ kind: "url", url: "http://localhost" });
  });

  it("A8: a bare domain, IP or host:port is an address, not a search", () => {
    expect(resolveAddress("example.com")).toEqual({ kind: "url", url: "https://example.com" });
    expect(resolveAddress("example.com/app")).toEqual({
      kind: "url",
      url: "https://example.com/app",
    });
    expect(resolveAddress("127.0.0.1:5173")).toEqual({
      kind: "url",
      url: "http://127.0.0.1:5173",
    });
    expect(resolveAddress("example.com:8080")).toEqual({
      kind: "url",
      url: "http://example.com:8080",
    });
  });

  it("A8: a bare search term becomes a URL-encoded DuckDuckGo search", () => {
    expect(resolveAddress("news today")).toEqual({
      kind: "search",
      url: `${SEARCH_BASE}news%20today`,
    });
    expect(SEARCH_BASE).toBe("https://duckduckgo.com/?q=");
  });

  it("A8: an empty field does nothing", () => {
    expect(resolveAddress("")).toEqual({ kind: "none" });
    expect(resolveAddress("   ")).toEqual({ kind: "none" });
  });

  it("A8: an explicit non-web scheme is refused rather than searched", () => {
    for (const value of ["file:///C:/Windows/win.ini", "javascript:alert(1)", "mailto:a@b.test", "data:text/html,<b>x"]) {
      expect(resolveAddress(value).kind).toBe("refused");
    }
  });

  it("A1: only http, https and about:blank are ever accepted as an address", () => {
    expect(isWebAddress("https://example.com")).toBe(true);
    expect(isWebAddress("HTTP://example.com")).toBe(true);
    expect(isWebAddress(START_ADDRESS)).toBe(true);
    expect(isWebAddress("about:config")).toBe(false);
    expect(isWebAddress("file:///C:/secret.txt")).toBe(false);
    expect(isWebAddress("javascript:alert(1)")).toBe(false);
    expect(isWebAddress("data:text/html,x")).toBe(false);
    expect(isWebAddress("mailto:a@b.test")).toBe(false);
    expect(isWebAddress("ftp://example.com")).toBe(false);
  });

  it("A1: file, data, javascript and every other scheme is refused before any native call", () => {
    for (const value of [
      "file:///C:/Windows/win.ini",
      "data:text/html,<script>alert(1)</script>",
      "javascript:alert(1)",
      "mailto:someone@example.com",
      "ftp://example.com/file",
      "vbscript:msgbox(1)",
      "about:config",
    ]) {
      expect(resolveAddress(value)).toEqual({
        kind: "refused",
        message: "Only web addresses (http, https or about:blank) can be opened.",
      });
    }
  });

  it("A1: an over-long address or search is refused inline", () => {
    const tooLong = "a".repeat(MAX_ADDRESS_LENGTH + 1);
    expect(resolveAddress(tooLong)).toEqual({
      kind: "refused",
      message: `An address can be at most ${MAX_ADDRESS_LENGTH} characters.`,
    });
    expect(resolveAddress(`https://example.com/${tooLong}`).kind).toBe("refused");
  });

  it("A1: about:blank is the neutral page and is never a history entry", () => {
    expect(resolveAddress("about:blank")).toEqual({ kind: "url", url: START_ADDRESS });
    expect(displayAddress(START_ADDRESS)).toBe("");
    expect(displayAddress("https://example.com")).toBe("https://example.com");
  });
});

// R9 (built before this revision, proven again here through A4): the resolver already treats the
// typed text like a normal browser. These tests name the delivered requirement so a regression that
// stopped opening a full address, gave a bare host no scheme, or sent more than the typed text to
// the fixed search provider fails against R9 rather than only an older id.
describe("R9 address handling like a normal browser", () => {
  it("R9/A4: a full web address opens as that site", () => {
    expect(resolveAddress("https://example.com")).toEqual({
      kind: "url",
      url: "https://example.com",
    });
    expect(resolveAddress("http://192.168.1.20:8080/docs?tab=2")).toEqual({
      kind: "url",
      url: "http://192.168.1.20:8080/docs?tab=2",
    });
  });

  it("R9/A4: a bare host opens as a site with a sensible default scheme", () => {
    expect(resolveAddress("localhost:3000")).toEqual({
      kind: "url",
      url: "http://localhost:3000",
    });
    expect(resolveAddress("localhost")).toEqual({ kind: "url", url: "http://localhost" });
    expect(resolveAddress("example.com")).toEqual({ kind: "url", url: "https://example.com" });
  });

  it("R9/A4: other text becomes a URL-encoded DuckDuckGo search and an empty submission does nothing", () => {
    expect(resolveAddress("news today")).toEqual({
      kind: "search",
      url: `${SEARCH_BASE}news%20today`,
    });
    expect(SEARCH_BASE).toBe("https://duckduckgo.com/?q=");
    expect(resolveAddress("")).toEqual({ kind: "none" });
    expect(resolveAddress("   ")).toEqual({ kind: "none" });
    // A value that looks like a non-web scheme is refused, never searched or opened (R9 edge case).
    expect(resolveAddress("javascript:alert(1)").kind).toBe("refused");
    expect(resolveAddress("file:///C:/secret.txt").kind).toBe("refused");
  });
});
