import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ reload: vi.fn() }));
vi.mock("../../api/browser", () => ({ browserApi: { reload: h.reload } }));

import { refreshTab, type TabRefreshContext } from "./tabRefresh";

const git = () => ({
  refresh: vi.fn(async () => {}),
  loadChanges: vi.fn(async () => {}),
  loadHistory: vi.fn(async () => {}),
  loadBranches: vi.fn(async () => {}),
});
const editor = () => ({ reload: vi.fn(async () => {}) });

const ctx = (over: Partial<TabRefreshContext> = {}): TabRefreshContext => ({
  workspaceId: "a1",
  git: git(),
  gitView: "changes",
  editor: editor(),
  ...over,
});

beforeEach(() => {
  h.reload.mockReset();
  h.reload.mockResolvedValue({});
});

describe("per-tab refresh coordinator (R5, R6, A1)", () => {
  it("R5: Browser Refresh reloads only that workspace's page", async () => {
    await refreshTab({ kind: "browser", id: "browser:a1" }, ctx());
    expect(h.reload).toHaveBeenCalledWith("a1");
    expect(h.reload).toHaveBeenCalledTimes(1);

    h.reload.mockClear();
    await refreshTab({ kind: "browser", id: "browser:a2" }, ctx());
    await refreshTab({ kind: "browser", id: "t1" }, ctx());
    expect(h.reload).not.toHaveBeenCalled();
  });

  it("R5: Browser Refresh swallows a reload failure and still touches nothing else", async () => {
    h.reload.mockRejectedValueOnce(new Error("page unreachable"));
    const g = git();
    const e = editor();
    await expect(
      refreshTab({ kind: "browser", id: "browser:a1" }, ctx({ git: g, editor: e })),
    ).resolves.toBeUndefined();
    expect(h.reload).toHaveBeenCalledWith("a1");
    expect(g.refresh).not.toHaveBeenCalled();
    expect(e.reload).not.toHaveBeenCalled();
  });

  it("R5: Git Changes Refresh rereads repository status and only the Changes list", async () => {
    const g = git();
    await refreshTab({ kind: "git", id: "git:a1" }, ctx({ git: g, gitView: "changes" }));
    expect(g.refresh).toHaveBeenCalledTimes(1);
    expect(g.loadChanges).toHaveBeenCalledTimes(1);
    expect(g.loadHistory).not.toHaveBeenCalled();
    expect(g.loadBranches).not.toHaveBeenCalled();
    expect(h.reload).not.toHaveBeenCalled();
  });

  it("R5: Git History Refresh rereads repository status, History and branches", async () => {
    const g = git();
    await refreshTab({ kind: "git", id: "git:a1" }, ctx({ git: g, gitView: "history" }));
    expect(g.refresh).toHaveBeenCalledTimes(1);
    expect(g.loadHistory).toHaveBeenCalledTimes(1);
    expect(g.loadBranches).toHaveBeenCalledTimes(1);
    expect(g.loadChanges).not.toHaveBeenCalled();
  });

  it("R5: Git Refresh rejects another workspace's id or a missing controller without calling git", async () => {
    const g = git();
    await refreshTab({ kind: "git", id: "git:a2" }, ctx({ git: g }));
    await refreshTab({ kind: "git", id: "t1" }, ctx({ git: g }));
    await refreshTab({ kind: "git", id: "git:a1" }, ctx({ git: null }));
    expect(g.refresh).not.toHaveBeenCalled();
    expect(g.loadChanges).not.toHaveBeenCalled();
    expect(g.loadHistory).not.toHaveBeenCalled();
    expect(g.loadBranches).not.toHaveBeenCalled();
  });

  it("R5/R6/A1: editor Refresh asks the editor to reload exactly that document id", async () => {
    const e = editor();
    await refreshTab({ kind: "editor", id: "e1" }, ctx({ editor: e }));
    expect(e.reload).toHaveBeenCalledWith("e1");
    expect(e.reload).toHaveBeenCalledTimes(1);

    e.reload.mockClear();
    await refreshTab({ kind: "editor", id: "" }, ctx({ editor: e }));
    await refreshTab({ kind: "editor", id: "e1" }, ctx({ editor: null }));
    expect(e.reload).not.toHaveBeenCalled();
    expect(h.reload).not.toHaveBeenCalled();
  });

  it("R5: Git, editor and unknown failures never reject out of the coordinator", async () => {
    const g = git();
    g.refresh.mockRejectedValueOnce(new Error("not a repository"));
    await expect(
      refreshTab({ kind: "git", id: "git:a1" }, ctx({ git: g, gitView: "changes" })),
    ).resolves.toBeUndefined();
    expect(g.loadChanges).not.toHaveBeenCalled();

    const e = editor();
    e.reload.mockRejectedValueOnce(new Error("file gone"));
    await expect(refreshTab({ kind: "editor", id: "e1" }, ctx({ editor: e }))).resolves.toBeUndefined();

    await expect(refreshTab({ kind: "terminal", id: "t1" }, ctx())).resolves.toBeUndefined();
    await expect(refreshTab({ kind: "console", id: "console-a1" }, ctx())).resolves.toBeUndefined();
    await expect(refreshTab({ kind: "", id: "x" }, ctx())).resolves.toBeUndefined();
    expect(h.reload).not.toHaveBeenCalled();
  });

  it("R5: choosing Refresh twice simply refreshes that tab twice with no extra calls", async () => {
    const e = editor();
    const c = ctx({ editor: e });
    await refreshTab({ kind: "editor", id: "e1" }, c);
    await refreshTab({ kind: "editor", id: "e1" }, c);
    expect(e.reload).toHaveBeenCalledTimes(2);
    expect(e.reload).toHaveBeenNthCalledWith(1, "e1");
    expect(e.reload).toHaveBeenNthCalledWith(2, "e1");

    const g = git();
    const c2 = ctx({ git: g });
    await refreshTab({ kind: "git", id: "git:a1" }, c2);
    await refreshTab({ kind: "git", id: "git:a1" }, c2);
    expect(g.refresh).toHaveBeenCalledTimes(2);
    expect(g.loadChanges).toHaveBeenCalledTimes(2);

    await refreshTab({ kind: "browser", id: "browser:a1" }, ctx());
    await refreshTab({ kind: "browser", id: "browser:a1" }, ctx());
    expect(h.reload).toHaveBeenCalledTimes(2);
  });
});
