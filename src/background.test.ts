import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RuntimeMessage } from "./shared/types";

const translateBatch = vi.fn();
const getActiveProfile = vi.fn();
let realTranslateBatch: typeof import("./shared/api").translateBatch;
vi.mock("./shared/api", async (importOriginal) => {
  const api = await importOriginal<typeof import("./shared/api")>();
  realTranslateBatch = api.translateBatch;
  return { ...api, translateBatch };
});
vi.mock("./shared/storage", async (importOriginal) => ({ ...(await importOriginal<typeof import("./shared/storage")>()), getActiveProfile, getSettings: async () => ({ profiles: [await getActiveProfile()], activeProfileId: "profile", uiLocale: "en" }) }));

describe("background task routing", () => {
  const runtimeListener = vi.fn();
  const installedListener = vi.fn();
  const contextClickListener = vi.fn();
  const createMenu = vi.fn();
  const sendMessage = vi.fn(async (_tabId: number, _message: RuntimeMessage) => undefined);

  afterEach(() => { vi.unstubAllGlobals(); });

  beforeEach(() => {
    vi.resetModules(); vi.clearAllMocks();
    getActiveProfile.mockResolvedValue({ id: "profile", name: "Test", baseUrl: "https://api.example/v1", apiKey: "key", model: "model", sourceLanguage: "auto", targetLanguage: "zh-CN", mode: "replace" });
    translateBatch.mockImplementation(async (_profile, nodes: Array<{ id: string }>) => new Map(nodes.map((node) => [node.id, "译文"])));
    globalThis.chrome = {
      runtime: { onInstalled: { addListener: installedListener }, onMessage: { addListener: runtimeListener }, openOptionsPage: vi.fn() },
      contextMenus: { create: createMenu, onClicked: { addListener: contextClickListener } },
      action: { onClicked: { addListener: vi.fn() }, setBadgeBackgroundColor: vi.fn(), setBadgeText: vi.fn(), setTitle: vi.fn() },
      tabs: { sendMessage, query: vi.fn(async () => []), onRemoved: { addListener: vi.fn() }, onUpdated: { addListener: vi.fn() } },
      i18n: { getMessage: vi.fn() }
    } as unknown as typeof chrome;
  });

  it("runs appendPage through the existing page task pipeline", async () => {
    await import("./background");
    const handler = runtimeListener.mock.calls[0][0] as (message: unknown, sender: unknown, respond: () => void) => boolean;
    const respond = vi.fn();
    expect(handler({ kind: "appendPage", nodes: [{ id: "node-dynamic", text: "Loaded later" }] }, { tab: { id: 7 } }, respond)).toBe(true);
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledWith(7, expect.objectContaining({ kind: "taskStarted", taskType: "append", total: 1 })));
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledWith(7, expect.objectContaining({ kind: "batchResult", results: [{ nodeId: "node-dynamic", text: "译文" }] })));
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledWith(7, expect.objectContaining({ kind: "taskFinished", summary: expect.objectContaining({ succeeded: 1, total: 1 }) })));
    expect(respond).toHaveBeenCalledOnce();
  });

  async function runRelay(output: (ids: string[]) => string, remaining = 200, kind = "appendPage") {
    await import("./background");
    translateBatch.mockImplementation(realTranslateBatch);
    const requests: string[][] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: URL, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      expect(Object.keys(body).sort()).toEqual(["messages", "model", "stream"]);
      const prompt = body.messages[1].content;
      const json = prompt.split("Items:\n")[1];
      const ids = json ? JSON.parse(json).map((node: { id: string }) => node.id) : [prompt.split("\n\n")[1]];
      requests.push(ids);
      return Response.json({ choices: [{ message: { content: output(ids) } }] });
    }));
    const nodes = ["A", "B", "C"].map(id => ({ id, text: id }));
    const done = vi.fn();
    runtimeListener.mock.calls[0][0]({ kind, nodes, remaining }, { tab: { id: 7 } }, done);
    await vi.waitFor(() => expect(done).toHaveBeenCalled(), { timeout: 4500 });
    const messages = sendMessage.mock.calls.map(([, message]) => message);
    const results = messages.flatMap(m => m.kind === "batchResult" ? m.results : []);
    return { requests, results, summary: messages.find(m => m.kind === "taskFinished")?.summary };
  }

  it("keeps valid IDs and retries only the missing segment as plain text", async () => {
    const result = await runRelay(ids => ids.length === 1 ? "乙" : '[{"id":"C","translation":"丙"},{"id":"A","translation":"甲"}]');
    expect(result.requests).toEqual([["A", "B", "C"], ["B"]]);
    expect(result.results).toEqual([{ nodeId: "A", text: "甲" }, { nodeId: "C", text: "丙" }, { nodeId: "B", text: "乙" }]);
    expect(result.summary).toMatchObject({ succeeded: 3, failed: [], performance: { requests: 2, retries: 1 } });
  });

  it("keeps partial results even when the request budget is exhausted", async () => {
    const result = await runRelay(() => '[{"id":"A","translation":"甲"},{"id":"C","translation":"丙"}]', 1);
    expect(result.requests).toHaveLength(1);
    expect(result.summary).toMatchObject({ succeeded: 2, failed: [{ id: "B", text: "B" }] });
  });

  it("uses smaller batches when the relay returns malformed batch JSON", async () => {
    const result = await runRelay(ids => ids.length > 2 ? "[truncated" : ids.length === 1 ? "单" :
      JSON.stringify(ids.map(id => ({ id, translation: "译" + id }))));
    expect(result.requests.map(ids => ids.length)).toEqual([3, 2, 1]);
    expect(result.summary).toMatchObject({ succeeded: 3, failed: [] });
  });

  it("recovers persistent batch format failures with plain text on manual retry", async () => {
    const result = await runRelay(ids => ids.length > 1 ? "invalid" : "译文", 200, "retryNodes");
    expect(result.requests.map(ids => ids.length)).toEqual([3, 1, 1, 1]);
    expect(result.summary).toMatchObject({ succeeded: 3, failed: [] });
  });

  it("bounds automatic recovery when the relay never returns usable results", async () => {
    const result = await runRelay(() => "");
    expect(result.requests.length).toBeLessThanOrEqual(4);
    expect(result.summary?.succeeded).toBe(0);
    expect(result.summary?.failed.map(node => node.id).sort()).toEqual(["A", "B", "C"]);
  });

  it("stops scheduling batches after an authentication failure", async () => {
    const { TranslationError } = await import("./shared/api");
    translateBatch.mockRejectedValue(new TranslationError("unauthorized", 401));
    await import("./background");
    const nodes = Array.from({ length: 400 }, (_, i) => ({ id: String(i), text: String(i) }));
    const done = vi.fn();
    runtimeListener.mock.calls[0][0]({ kind: "startPage", nodes }, { tab: { id: 2 } }, done);
    await vi.waitFor(() => expect(done).toHaveBeenCalled());
    expect(translateBatch.mock.calls.length).toBeLessThanOrEqual(5);
    expect(sendMessage).toHaveBeenCalledWith(2, expect.objectContaining({ kind: "taskFinished", summary: expect.objectContaining({ failed: expect.arrayContaining(nodes) }) }));
  });

  it("limits appended work to the budget left after previous batches", async () => {
    await import("./background");
    const nodes = Array.from({ length: 12 }, (_, i) => ({ id: String(i), text: String(i) }));
    const done = vi.fn();
    runtimeListener.mock.calls[0][0]({ kind: "appendPage", nodes, remaining: 1 }, { tab: { id: 2 } }, done);
    await vi.waitFor(() => expect(done).toHaveBeenCalled());
    expect(translateBatch).toHaveBeenCalledOnce();
    expect(sendMessage).toHaveBeenCalledWith(2, expect.objectContaining({
      kind: "taskFinished", summary: expect.objectContaining({ succeeded: 10, failed: nodes.slice(10) })
    }));
  });

  it("translates 400 page segments with a fast first batch and fewer provider calls", async () => {
    await import("./background");
    const handler = runtimeListener.mock.calls[0][0] as (message: unknown, sender: unknown, respond: () => void) => boolean;
    const nodes = Array.from({ length: 400 }, (_, index) => ({ id: `node-${index}`, text: `Segment ${index}` }));

    expect(handler({ kind: "startPage", nodes }, { tab: { id: 7 } }, vi.fn())).toBe(true);

    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledWith(7, {
      kind: "taskFinished",
      summary: expect.objectContaining({ total: 400, succeeded: 400, failed: [] })
    }), { timeout: 2_000 });
    expect(translateBatch).toHaveBeenCalledTimes(17);
  });

  it("translates duplicate source text once and fans the result out to every node", async () => {
    await import("./background");
    const handler = runtimeListener.mock.calls[0][0] as (message: unknown, sender: unknown, respond: () => void) => boolean;
    const nodes = [
      { id: "node-0", text: "Repeated navigation" },
      { id: "node-1", text: "Repeated navigation" },
      { id: "node-2", text: "Unique content" }
    ];

    handler({ kind: "startPage", nodes }, { tab: { id: 7 } }, vi.fn());
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledWith(7, expect.objectContaining({ kind: "taskFinished" })));
    expect(translateBatch).toHaveBeenCalledOnce();
    expect(translateBatch.mock.calls[0][1]).toHaveLength(2);
  });

  it("renders a completed batch without waiting for an earlier slow batch", async () => {
    let resolveFirst!: (value: Map<string, string>) => void;
    translateBatch
      .mockImplementationOnce(async () => new Promise<Map<string, string>>((resolve) => { resolveFirst = resolve; }))
      .mockImplementationOnce(async (_profile, nodes: Array<{ id: string }>) => new Map(nodes.map((node) => [node.id, "fast"])));
    await import("./background");
    const handler = runtimeListener.mock.calls[0][0] as (message: unknown, sender: unknown, respond: () => void) => boolean;
    const nodes = Array.from({ length: 20 }, (_, index) => ({ id: `node-${index}`, text: `Segment ${index}` }));

    handler({ kind: "startPage", nodes }, { tab: { id: 7 } }, vi.fn());
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledWith(7, expect.objectContaining({ kind: "batchResult", results: expect.arrayContaining([expect.objectContaining({ nodeId: "node-10" })]) })));
    expect(sendMessage).not.toHaveBeenCalledWith(7, expect.objectContaining({ kind: "batchResult", results: expect.arrayContaining([expect.objectContaining({ nodeId: "node-0" })]) }));

    resolveFirst(new Map(nodes.slice(0, 10).map((node) => [node.id, "slow"])));
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledWith(7, expect.objectContaining({ kind: "taskFinished" })));
  });

  it("prepares page translation with the active bilingual mode and UI preference", async () => {
    getActiveProfile.mockResolvedValue({ id: "profile", name: "Test", baseUrl: "https://api.example/v1", apiKey: "key", model: "model", sourceLanguage: "auto", targetLanguage: "zh-CN", mode: "preserve" });
    await import("./background");
    const onClicked = contextClickListener.mock.calls[0][0] as (info: unknown, tab: unknown) => void;
    onClicked({ menuItemId: "translate-page" }, { id: 7, url: "https://example.com" });
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledWith(7, { kind: "preparePage", uiLocale: "en", mode: "preserve", maxRequests: 200 }));
  });

  it("registers and routes the selected-text context menu command", async () => {
    await import("./background");
    const onInstalled = installedListener.mock.calls[0][0] as () => void;
    onInstalled();
    expect(createMenu).toHaveBeenCalledWith(expect.objectContaining({ id: "translate-selection", contexts: ["selection"] }));
    const onClicked = contextClickListener.mock.calls[0][0] as (info: unknown, tab: unknown) => void;
    onClicked({ menuItemId: "translate-selection", selectionText: "  Selected text  " }, { id: 7, url: "https://example.com" });
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledWith(7, { kind: "translateSelectionFromMenu", uiLocale: "en", text: "Selected text" }));
  });
});
