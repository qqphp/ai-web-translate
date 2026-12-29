import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanTranslation, parseBatchOutput, translate, translateBatch, translateStreaming } from "./api";
import type { Profile } from "./types";

const profile: Profile = { id: "p", name: "Test", baseUrl: "https://api.example.com/v1", apiKey: "secret", model: "demo", sourceLanguage: "English", targetLanguage: "Chinese", mode: "replace" };
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("cleanTranslation", () => {
  it("removes common wrappers without changing translated prose", () => {
    expect(cleanTranslation('"Translation: Hello world"')).toBe("Hello world");
    expect(cleanTranslation("```text\n你好\n``` ")).toBe("你好");
  });
});

describe("parseBatchOutput", () => {
  it("keeps translations aligned to their source node IDs", () => {
    const result = parseBatchOutput('[{"id":"a","translation":"你好"},{"id":"b","translation":"世界"}]', [{ id: "a", text: "Hello" }, { id: "b", text: "World" }]);
    expect(result.get("a")).toBe("你好");
    expect(result.get("b")).toBe("世界");
  });
  it("does not assign conflicting translations to the same node", () => {
    expect(() => parseBatchOutput('[{"id":"a","translation":"一"},{"id":"a","translation":"二"}]', [{ id: "a", text: "One" }])).toThrow(/incomplete/);
  });

  it("rejects malformed or incomplete model output", () => {
    expect(() => parseBatchOutput("not json", [{ id: "a", text: "Hello" }])).toThrow(/invalid batch/);
    expect(() => parseBatchOutput('[]', [{ id: "a", text: "Hello" }])).toThrow(/incomplete/);
  });
});

describe("Chat Completions client", () => {
  it.each([
    ["api.deepseek.com", "deepseek-v4-flash", { thinking: { type: "disabled" } }],
    ["api.deepseek.com", "deepseek-flash", { thinking: { type: "disabled" } }],
    ["api.deepseek.com", "deepseek-v4-pro", { thinking: { type: "disabled" } }],
    ["dashscope.aliyuncs.com", "qwen3.5-plus", { enable_thinking: false }],
    ["dashscope-intl.aliyuncs.com", "qwen-plus", { enable_thinking: false }],
    ["dashscope.aliyuncs.com", "deepseek-v4-pro", { enable_thinking: false }],
    ["api.siliconflow.cn", "deepseek-ai/DeepSeek-V4-Flash", { enable_thinking: false }],
    ["open.bigmodel.cn", "glm-4.7-flash", { thinking: { type: "disabled" } }],
    ["api.z.ai", "glm-5.1", { thinking: { type: "disabled" } }],
    ["api.openai.com", "gpt-5.5", { reasoning_effort: "none" }],
    ["api.openai.com", "gpt-5.4-mini-2026-03-17", { reasoning_effort: "none" }],
    ["openrouter.ai", "deepseek/deepseek-v4-pro", { reasoning: { effort: "none" } }],
    ["api.siliconflow.com", "Pro/zai-org/GLM-5.2", { enable_thinking: false }],
    ["dashscope.aliyuncs.com", "kimi-k3", { enable_thinking: false }],
    ["dashscope.aliyuncs.com", "qwen4-max", { enable_thinking: false }],
    ["dashscope.aliyuncs.com", "qwen3.7-max-2026-05-20", { enable_thinking: false }],
    ["dashscope.aliyuncs.com", "qwen3.7-max-2026-05-17", {}],
    ["dashscope.aliyuncs.com", "qwen3.7-max-preview", {}],
    ["dashscope.aliyuncs.com", "kimi-k2.7-code", {}],
    ["dashscope.aliyuncs.com", "qwen-max", {}],
    ["dashscope.aliyuncs.com", "qwen3.8-2.4t-a95b", {}],
    ["dashscope.aliyuncs.com", "qwen3.5-35b-a3b", { enable_thinking: false }],
    ["api.openai.com", "gpt-5-pro", {}],
    ["api.z.ai", "glm-5.4", {}],
    ["dashscope.aliyuncs.com", "qwen3-235b-a22b-thinking-2507", {}],
    ["dashscope.aliyuncs.com", "deepseek-r1", {}],
    ["relay.example", "deepseek-v4-pro", {}],
    ["api.deepseek.com.example", "deepseek-v4-pro", {}],
    ["openrouter.ai", "deepseek/deepseek-r1", {}]
  ])("uses the appropriate fields for %s / %s on every translation path", async (host, model, fields) => {
    const config = { ...profile, baseUrl: `https://${host}/v1`, model };
    const fetch = vi.fn(async (_url: unknown, init: RequestInit) => {
      const request = JSON.parse(String(init.body));
      const content = request.messages[1].content.includes("Items:")
        ? '[{"id":"1","translation":"一"},{"id":"2","translation":"二"}]' : "一";
      return Response.json({ choices: [{ message: { content } }] });
    });
    vi.stubGlobal("fetch", fetch);
    await translate(config, "One");
    await translateStreaming(config, "One", vi.fn());
    await translateBatch(config, [{ id: "1", text: "One" }, { id: "2", text: "Two" }]);
    expect(fetch).toHaveBeenCalledTimes(3);
    fetch.mock.calls.forEach(([, init], i) => {
      expect(JSON.parse(String(init.body))).toEqual({ model, stream: i === 1, messages: expect.any(Array), ...fields });
    });
  });

  it("rejects a truncated response even when it contains plain text", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ choices: [{ finish_reason: "length", message: { content: "半句" } }] })));
    await expect(translate(profile, "A complete sentence")).rejects.toThrow(/truncated/);
  });

  it("uses the compact plain-text protocol for a single page node", async () => {
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ choices: [{ message: { content: "你好" } }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const result = await translateBatch(profile, [{ id: "node-0", text: "Hello" }]);
    const request = JSON.parse(String(fetch.mock.calls[0][1]?.body));
    expect(result.get("node-0")).toBe("你好");
    expect(request.messages).toHaveLength(2);
    expect(request.messages.map((message: { content: string }) => message.content).join("\n")).not.toContain("JSON");
    expect(JSON.stringify(request).length).toBeLessThan(400);
  });

  it("uses a non-streaming request and parses the assistant message", async () => {
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ choices: [{ message: { content: "你好" } }] }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetch);
    await expect(translate(profile, "Hello")).resolves.toBe("你好");
    const request = JSON.parse(String(fetch.mock.calls[0][1]?.body));
    expect(request).toMatchObject({ model: "demo", stream: false });
    expect(Object.keys(request).sort()).toEqual(["messages", "model", "stream"]);
    expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ Authorization: "Bearer secret" });
  });

  it.each([
    ["https://api.openai.com/v1", "https://api.openai.com/v1/chat/completions"],
    ["https://relay.example/openai/v1/", "https://relay.example/openai/v1/chat/completions"],
    ["https://relay.example/api", "https://relay.example/api/chat/completions"],
    ["https://relay.example", "https://relay.example/chat/completions"]
  ])("uses the exact API prefix %s without adding vendor-specific fields", async (baseUrl, expectedUrl) => {
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ choices: [{ message: { content: "你好" } }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    await translate({ ...profile, baseUrl }, "Hello");
    expect(String(fetch.mock.calls[0][0])).toBe(expectedUrl);
    expect(Object.keys(JSON.parse(String(fetch.mock.calls[0][1]?.body))).sort()).toEqual(["messages", "model", "stream"]);
  });

  it("streams partial text for faster selected-text feedback", async () => {
    const payload = [
      'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"好"}}]}\n\n',
      "data: [DONE]\n\n"
    ].join("");
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(payload, { status: 200, headers: { "Content-Type": "text/event-stream" } }));
    vi.stubGlobal("fetch", fetch);
    const partials: string[] = [];
    await expect(translateStreaming(profile, "Hello", (text) => partials.push(text))).resolves.toBe("你好");
    expect(partials).toEqual(["你", "你好"]);
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({ stream: true });
    expect(Object.keys(JSON.parse(String(fetch.mock.calls[0][1]?.body))).sort()).toEqual(["messages", "model", "stream"]);
  });

  it("retains a relay prefix for streaming requests and accepts a JSON fallback", async () => {
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ choices: [{ message: { content: "你好" } }] }), { headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetch);
    const onText = vi.fn();
    await expect(translateStreaming({ ...profile, baseUrl: "https://relay.example/openai/v1/" }, "Hello", onText)).resolves.toBe("你好");
    expect(String(fetch.mock.calls[0][0])).toBe("https://relay.example/openai/v1/chat/completions");
    expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ Authorization: "Bearer secret" });
    expect(onText).toHaveBeenCalledWith("你好");
  });

  it("decodes UTF-8 and SSE lines split across network chunks", async () => {
    const bytes = new TextEncoder().encode('data: {"choices":[{"delta":{"content":"你好"}}]}\r\n\r\ndata: [DONE]\r\n\r\n');
    const body = new ReadableStream({ start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); } });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { headers: { "Content-Type": "text/event-stream" } })));
    await expect(translateStreaming(profile, "Hello", vi.fn())).resolves.toBe("你好");
  });

  it("uses the compatible protocol for multiple page nodes", async () => {
    const content = JSON.stringify([{ id: "a", translation: "你好" }, { id: "b", translation: "世界" }]);
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ choices: [{ message: { content } }] })));
    vi.stubGlobal("fetch", fetch);
    const result = await translateBatch({ ...profile, baseUrl: "https://relay.example/openai/v1" }, [{ id: "a", text: "Hello" }, { id: "b", text: "World" }]);
    expect([...result.entries()]).toEqual([["a", "你好"], ["b", "世界"]]);
    expect(String(fetch.mock.calls[0][0])).toBe("https://relay.example/openai/v1/chat/completions");
    expect(Object.keys(JSON.parse(String(fetch.mock.calls[0][1]?.body))).sort()).toEqual(["messages", "model", "stream"]);
  });

  it.each([false, true])("preserves timeout and cancellation with stream=%s", async (stream) => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    })));
    const run = (signal?: AbortSignal) => stream ? translateStreaming(profile, "Hello", vi.fn(), signal) : translate(profile, "Hello", signal);
    const timeoutAssertion = expect(run()).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(60_000);
    await timeoutAssertion;
    const controller = new AbortController();
    const cancelAssertion = expect(run(controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    controller.abort();
    await cancelAssertion;
  });

  it("asks the model to detect an automatic source language", async () => {
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ choices: [{ message: { content: "Hello" } }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    await translate({ ...profile, sourceLanguage: "auto" }, "Bonjour");
    const request = JSON.parse(String(fetch.mock.calls[0][1]?.body));
    expect(request.messages[1].content).toContain("Source: auto-detect");
  });

  it("returns safe errors without exposing the API key", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("denied secret", { status: 401 })));
    await expect(translate(profile, "Hello")).rejects.toThrow("API request failed (401)");
    await expect(translate(profile, "Hello")).rejects.not.toThrow("secret");
  });
});
