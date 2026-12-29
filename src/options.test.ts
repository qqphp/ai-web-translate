import { beforeEach, describe, expect, it, vi } from "vitest";
import brandUrl from "./brand.svg";

const translate = vi.fn();
vi.mock("./shared/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("./shared/api")>()), translate }));
const fetchModels = vi.fn();
vi.mock("./shared/models", () => ({ fetchModels }));

describe("profile connection test", () => {
  const stored: Record<string, unknown> = {};
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request: (_name: string, fn: () => unknown) => fn() } });
  const set = vi.fn(async (value: Record<string, unknown>) => Object.assign(stored, value));
  const sendMessage = vi.fn(async () => undefined);
  const writeText = vi.fn(async () => undefined);

  async function openSettings() {
    await vi.waitFor(() => expect(document.querySelector("#settings-tab")).not.toBeNull());
    (document.querySelector("#settings-tab") as HTMLButtonElement).click();
  }

  beforeEach(() => {
    vi.resetModules(); vi.clearAllMocks();
    Object.keys(stored).forEach((key) => delete stored[key]);
    document.body.innerHTML = '<main id="app"></main>';
    globalThis.chrome = { storage: { local: { get: vi.fn(async () => structuredClone(stored)), set } }, runtime: { sendMessage, getManifest: () => ({ version: "3.4.5" }) } } as unknown as typeof chrome;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    translate.mockResolvedValue("Hello");
    fetchModels.mockResolvedValue(["gpt-4o-mini", "gpt-4.1"]);
  });

  it("adds Translation before Settings and disables translation until a model is configured", async () => {
    await import("./options");
    await vi.waitFor(() => expect(document.querySelector("#translate-tab")).not.toBeNull());
    expect(Array.from(document.querySelectorAll(".tab"), (tab) => tab.id)).toEqual(["translate-tab", "settings-tab", "about-tab"]);
    expect((document.querySelector("#translate-tab") as HTMLButtonElement).getAttribute("aria-selected")).toBe("true");
    expect(document.querySelector(".translator-page")).not.toBeNull();
    expect((document.querySelector("#translation-input") as HTMLTextAreaElement).placeholder).toBe("Enter text to translate");
    expect((document.querySelector("#translate-text") as HTMLButtonElement).disabled).toBe(true);
    expect(document.querySelector(".model-required")?.textContent).toContain("Configure and activate a model");
  });

  it("translates text, shows character count, saves history, copies, and retranslates", async () => {
    stored.settings = { activeProfileId: "one", profiles: [
      { id: "one", name: "One", baseUrl: "https://one.example/v1", apiKey: "1", model: "m1", sourceLanguage: "en", targetLanguage: "zh-CN", mode: "replace" }
    ] };
    translate.mockResolvedValue("你好");
    await import("./options");
    await vi.waitFor(() => expect(document.querySelector("#translate-tab")).not.toBeNull());
    (document.querySelector("#translate-tab") as HTMLButtonElement).click();
    const input = document.querySelector<HTMLTextAreaElement>("#translation-input")!;
    input.value = "Hello"; input.dispatchEvent(new Event("input"));
    expect(document.querySelector(".character-count")?.textContent).toContain("5");
    (document.querySelector("#translate-text") as HTMLButtonElement).click();

    await vi.waitFor(() => expect(document.querySelector(".translation-output")?.textContent).toContain("你好"));
    expect(translate).toHaveBeenCalledWith(expect.objectContaining({ sourceLanguage: "en", targetLanguage: "zh-CN" }), "Hello", expect.any(AbortSignal));
    expect(stored.translationHistory).toHaveLength(1);
    expect(document.querySelectorAll(".history-card")).toHaveLength(1);

    (document.querySelector("#copy-result") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith("你好"));
    (document.querySelector("#retranslate-result") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(translate).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(document.querySelectorAll(".history-card")).toHaveLength(2));
    (document.querySelector('[data-history-action="copy"]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    (document.querySelector('[data-history-action="retranslate"]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(translate).toHaveBeenCalledTimes(3));
    (document.querySelector("#clear-translation") as HTMLButtonElement).click();
    expect((document.querySelector("#translation-input") as HTMLTextAreaElement).value).toBe("");
    expect(document.querySelector(".character-count")?.textContent).toContain("0");
  });

  it("only saves and activates a tested new profile after explicit save", async () => {
    await import("./options");
    await openSettings();
    await vi.waitFor(() => expect(document.querySelector("#test")).not.toBeNull());
    const form = document.querySelector<HTMLFormElement>("#profile-form")!;
    (form.elements.namedItem("name") as HTMLInputElement).value = "My API";
    (form.elements.namedItem("baseUrl") as HTMLInputElement).value = "https://api.example.com/v1";
    (form.elements.namedItem("apiKey") as HTMLInputElement).value = "secret";
    const model = form.elements.namedItem("model") as HTMLSelectElement;
    model.add(new Option("demo", "demo")); model.value = "demo";
    (document.querySelector("#test") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(document.querySelector("#connection-status")?.textContent).toContain("Connected"));
    expect(set).not.toHaveBeenCalled();
    form.requestSubmit();
    await vi.waitFor(() => expect(set).toHaveBeenCalledOnce());
    expect(stored.settings).toMatchObject({ activeProfileId: expect.any(String), profiles: [expect.objectContaining({ name: "My API" })] });
    expect(sendMessage).toHaveBeenCalledWith({ kind: "profilesChanged" });
  });

  it("validates the required name before testing a connection", async () => {
    await import("./options");
    await openSettings();
    const form = document.querySelector<HTMLFormElement>("#profile-form")!;
    (form.elements.namedItem("baseUrl") as HTMLInputElement).value = "https://api.example.com/v1";
    (form.elements.namedItem("apiKey") as HTMLInputElement).value = "secret";
    const model = form.elements.namedItem("model") as HTMLSelectElement;
    model.add(new Option("demo", "demo")); model.value = "demo";
    (document.querySelector("#test") as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((form.elements.namedItem("name") as HTMLInputElement).validity.valueMissing).toBe(true);
    expect(translate).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
  });

  it("marks the four required fields and removes the provider selector", async () => {
    await import("./options");
    await openSettings();
    const form = document.querySelector<HTMLFormElement>("#profile-form")!;
    expect(document.querySelector("#provider")).toBeNull();
    expect(form.elements.namedItem("provider")).toBeNull();
    expect(Array.from(form.querySelectorAll<HTMLElement>(".required-mark"), (mark) => mark.textContent)).toEqual(["*", "*", "*", "*"]);
    for (const name of ["name", "baseUrl", "apiKey", "model"]) {
      expect((form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement).required).toBe(true);
    }
  });

  it("retrieves models only when both the Base URL and API key are nonempty", async () => {
    await import("./options");
    await openSettings();
    const form = document.querySelector<HTMLFormElement>("#profile-form")!;
    const baseUrl = form.elements.namedItem("baseUrl") as HTMLInputElement;
    const apiKey = form.elements.namedItem("apiKey") as HTMLInputElement;
    const model = form.elements.namedItem("model") as HTMLSelectElement;
    const button = document.querySelector<HTMLButtonElement>("#fetch-models")!;
    expect(model.tagName).toBe("SELECT");
    expect(document.querySelector('input[name="model"]')).toBeNull();
    expect(model.value).toBe("");
    expect(model.options[0].textContent).toBe("Select a model");
    expect(button.disabled).toBe(true);
    apiKey.value = "secret"; apiKey.dispatchEvent(new Event("input"));
    expect(button.disabled).toBe(true);
    baseUrl.value = "   "; baseUrl.dispatchEvent(new Event("input"));
    expect(button.disabled).toBe(true);
    baseUrl.value = " https://api.openai.com/v1 "; baseUrl.dispatchEvent(new Event("input"));
    apiKey.value = "   "; apiKey.dispatchEvent(new Event("input"));
    expect(button.disabled).toBe(true);
    apiKey.value = " secret "; apiKey.dispatchEvent(new Event("input"));
    expect(button.disabled).toBe(false);
    button.click();
    await vi.waitFor(() => expect(fetchModels).toHaveBeenCalledWith("https://api.openai.com/v1", "secret"));
    const availableModels = document.querySelector<HTMLSelectElement>("#available-models")!;
    expect(availableModels).toBe(model);
    expect(Array.from(availableModels.options, (option) => option.value)).toEqual(["", "gpt-4o-mini", "gpt-4.1"]);
    expect(model.value).toBe("");
    availableModels.value = "gpt-4.1"; availableModels.dispatchEvent(new Event("change"));
    expect(model.value).toBe("gpt-4.1");
    apiKey.value = "another-key"; apiKey.dispatchEvent(new Event("input"));
    expect(Array.from(model.options, (option) => option.value)).toEqual([""]);
    expect(document.querySelector("#model-fetch-status")?.textContent).toBe("");
    baseUrl.value = ""; baseUrl.dispatchEvent(new Event("input"));
    expect(button.disabled).toBe(true);
  });

  it("blocks saving and testing without a selected model", async () => {
    await import("./options");
    await openSettings();
    const form = document.querySelector<HTMLFormElement>("#profile-form")!;
    (form.elements.namedItem("name") as HTMLInputElement).value = "My API";
    (form.elements.namedItem("baseUrl") as HTMLInputElement).value = "https://relay.example/openai/v1";
    (form.elements.namedItem("apiKey") as HTMLInputElement).value = "secret";
    expect((form.elements.namedItem("model") as HTMLSelectElement).validity.valueMissing).toBe(true);
    (document.querySelector("#test") as HTMLButtonElement).click();
    form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    await vi.waitFor(() => expect(document.querySelector(".settings-dialog")?.textContent).toContain("model are required"));
    expect(translate).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
  });

  it("validates the URL before retrieving models", async () => {
    await import("./options");
    await openSettings();
    const form = document.querySelector<HTMLFormElement>("#profile-form")!;
    for (const [name, value] of [["baseUrl", "not-a-url"], ["apiKey", "secret"]]) {
      const input = form.elements.namedItem(name) as HTMLInputElement;
      input.value = value; input.dispatchEvent(new Event("input"));
    }
    (document.querySelector("#fetch-models") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(document.querySelector(".settings-dialog")?.textContent).toContain("valid absolute URL"));
    expect(fetchModels).not.toHaveBeenCalled();
  });

  it.each(["success", "failure"])("ignores stale model request %s after credentials change", async (outcome) => {
    let resolveRequest!: (models: string[]) => void;
    let rejectRequest!: (error: Error) => void;
    fetchModels.mockImplementationOnce(() => new Promise<string[]>((resolve, reject) => { resolveRequest = resolve; rejectRequest = reject; }));
    await import("./options");
    await openSettings();
    const form = document.querySelector<HTMLFormElement>("#profile-form")!;
    const baseUrl = form.elements.namedItem("baseUrl") as HTMLInputElement;
    const apiKey = form.elements.namedItem("apiKey") as HTMLInputElement;
    baseUrl.value = "https://one.example/v1"; baseUrl.dispatchEvent(new Event("input"));
    apiKey.value = "secret"; apiKey.dispatchEvent(new Event("input"));
    const button = document.querySelector<HTMLButtonElement>("#fetch-models")!;
    button.click(); button.click();
    expect(fetchModels).toHaveBeenCalledOnce();
    expect(button.disabled).toBe(true);
    baseUrl.value = "https://two.example/openai/v1"; baseUrl.dispatchEvent(new Event("input"));
    expect(button.disabled).toBe(true);
    if (outcome === "success") resolveRequest(["old-service-model"]); else rejectRequest(new Error("Old request failed"));
    await vi.waitFor(() => expect(button.disabled).toBe(false));
    expect(Array.from(form.querySelectorAll<HTMLOptionElement>('[name="model"] option'), (option) => option.value)).toEqual([""]);
    expect(document.querySelector("#model-fetch-status")?.textContent).toBe("");
    button.click();
    await vi.waitFor(() => expect(fetchModels).toHaveBeenLastCalledWith("https://two.example/openai/v1", "secret"));
    await vi.waitFor(() => expect(button.disabled).toBe(false));
  });

  it("shows model retrieval failures and allows retrying", async () => {
    fetchModels.mockRejectedValueOnce(new Error("No models are available for this API key."));
    await import("./options");
    await openSettings();
    const form = document.querySelector<HTMLFormElement>("#profile-form")!;
    for (const [name, value] of [["baseUrl", "https://relay.example/v1"], ["apiKey", "secret"]]) {
      const input = form.elements.namedItem(name) as HTMLInputElement;
      input.value = value; input.dispatchEvent(new Event("input"));
    }
    const button = document.querySelector<HTMLButtonElement>("#fetch-models")!;
    button.click();
    await vi.waitFor(() => expect(document.querySelector("#model-fetch-status")?.textContent).toContain("No models are available"));
    expect(button.disabled).toBe(false);
    expect((form.elements.namedItem("model") as HTMLSelectElement).value).toBe("");
    expect(set).not.toHaveBeenCalled();
  });

  it("invalidates a slow request on edit and never saves a mismatched result", async () => {
    stored.settings = { activeProfileId: "one", profiles: [{ id: "one", name: "Test", apiKey: "key", baseUrl: "https://test.example", model: "demo", sourceLanguage: "auto", targetLanguage: "zh-CN", mode: "replace" }] };
    let finish!: (s: string) => void;
    translate.mockImplementationOnce(() => new Promise<string>((resolve) => { finish = resolve; }));
    await import("./options");
    await vi.waitFor(() => expect(document.querySelector("#translation-input")).not.toBeNull());
    const input = document.querySelector<HTMLTextAreaElement>("#translation-input")!;
    input.value = "Good morning"; input.dispatchEvent(new Event("input"));
    document.querySelector<HTMLButtonElement>("#translate-text")!.click();
    await vi.waitFor(() => expect(translate).toHaveBeenCalledOnce());
    input.value = "Good night"; input.dispatchEvent(new Event("input"));
    finish("早上好");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(document.querySelector(".translation-output")!.textContent).not.toContain("早上好");
    expect(set).not.toHaveBeenCalled();
  });

  it("loads and saves an existing profile without fetching models again", async () => {
    const existing = { id: "one", name: "Existing", baseUrl: "https://relay.example/openai/v1/", apiKey: "secret", model: "existing-model", sourceLanguage: "en", targetLanguage: "zh-CN", mode: "replace" };
    stored.settings = { activeProfileId: "one", profiles: [existing] };
    await import("./options");
    await openSettings();
    document.querySelector<HTMLButtonElement>(".profile")!.click();
    await vi.waitFor(() => expect(document.querySelector<HTMLSelectElement>("#available-models")?.value).toBe("existing-model"));
    const form = document.querySelector<HTMLFormElement>("#profile-form")!;
    form.requestSubmit();
    await vi.waitFor(() => expect(document.querySelector(".settings-dialog")?.textContent).toContain("Profile saved"));
    expect(stored.settings).toMatchObject({ profiles: [existing] });
    expect(fetchModels).not.toHaveBeenCalled();
  });

  it("places privacy and fee notices beneath the save actions", async () => {
    stored.settings = { activeProfileId: null, profiles: [], uiLocale: "zh-CN" };
    await import("./options");
    await openSettings();
    expect(document.querySelector(".form-actions ~ .credential-notice")?.textContent).toContain("服务密钥仅保存在当前浏览器本地");
    expect(document.querySelector(".credential-notice")?.textContent).toContain("模型服务商可能");
    expect(document.querySelector("#base-url-hint")?.textContent).toContain("https://example.com/openai/v1");
  });

  it("keeps the developer byline and translated tags in the header", async () => {
    stored.settings = { activeProfileId: null, profiles: [], uiLocale: "zh-CN" };
    await import("./options");
    await openSettings();
    const author = document.querySelector<HTMLAnchorElement>(".brand a")!;
    expect(author.textContent).toBe("by 开发阿雷");
    expect(author.href).toBe("https://qqphp.com/");
    expect(author.target).toBe("_blank");
    expect(author.rel).toBe("noopener noreferrer");
    const tags = () => Array.from(document.querySelectorAll(".brand-tags span"), tag => tag.textContent);
    expect(tags()).toEqual(["极速", "免费", "开源"]);
    const language = document.querySelector<HTMLSelectElement>("#ui-locale")!;
    language.value = "en";
    language.dispatchEvent(new Event("change"));
    await vi.waitFor(() => expect(tags()).toEqual(["Fast", "Free", "Open source"]));
    expect(document.querySelector(".brand a")?.textContent).toBe("by 开发阿雷");
  });

  it("offers accessible blog and source links alongside help", async () => {
    stored.settings = { activeProfileId: null, profiles: [], uiLocale: "zh-CN" };
    await import("./options");
    await vi.waitFor(() => expect(document.querySelector("#about-tab")).not.toBeNull());
    document.querySelector<HTMLButtonElement>("#about-tab")!.click();
    expect(document.querySelector(".about footer")?.textContent).toContain("由阿雷开发与维护");
    expect(document.querySelector(".about footer")?.textContent).toContain("沉浸式翻译 · v3.4.5");
    const links = Array.from(document.querySelectorAll<HTMLAnchorElement>(".about footer .about-links a"));
    expect(links.map((link) => link.href)).toEqual(["https://qqphp.com/", "https://github.com/qqphp/ai-web-translate"]);
    for (const link of links) {
      expect(link.target).toBe("_blank");
      expect(link.rel).toBe("noopener noreferrer");
      expect(link.querySelector("svg")).not.toBeNull();
    }
    const brand = document.querySelector(".brand img.brand-icon");
    expect(brand?.getAttribute("src")).toBe(brandUrl);
    expect(brand?.getAttribute("alt")).toBe("");
  });

  it("separates editing a profile from activating it", async () => {
    stored.settings = { activeProfileId: "one", profiles: [
      { id: "one", name: "One", baseUrl: "https://one.example/v1", apiKey: "1", model: "m1", sourceLanguage: "English", targetLanguage: "Chinese", mode: "replace" },
      { id: "two", name: "Two", baseUrl: "https://two.example/v1", apiKey: "2", model: "m2", sourceLanguage: "English", targetLanguage: "Japanese", mode: "preserve" }
    ] };
    await import("./options");
    await openSettings();
    await vi.waitFor(() => expect(document.querySelectorAll(".profile")).toHaveLength(2));
    document.querySelectorAll<HTMLButtonElement>(".profile")[1].click();
    expect(set).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
    document.querySelector<HTMLButtonElement>("#activate")!.click();
    await vi.waitFor(() => {
      expect((stored.settings as { activeProfileId: string }).activeProfileId).toBe("two");
      expect(sendMessage).toHaveBeenCalledWith({ kind: "profilesChanged" });
    });
  });

  it("persists an explicit settings-page language and rerenders immediately", async () => {
    await import("./options");
    await openSettings();
    await vi.waitFor(() => expect(document.querySelector("#ui-locale")).not.toBeNull());
    const selector = document.querySelector<HTMLSelectElement>("#ui-locale")!;
    selector.value = "zh-CN"; selector.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(stored.uiLocale).toBe("zh-CN");
      expect(document.title).toBe("沉浸式翻译");
      expect(document.querySelector(".locale")?.textContent).toContain("界面语言");
    });
  });

  it("offers auto detection only for the source language", async () => {
    await import("./options");
    await openSettings();
    await vi.waitFor(() => expect(document.querySelector("#sourceLang")).not.toBeNull());
    const sourceValues = Array.from(document.querySelectorAll<HTMLOptionElement>("#sourceLang option"), (option) => option.value);
    const targetValues = Array.from(document.querySelectorAll<HTMLOptionElement>("#targetLang option"), (option) => option.value);
    expect(sourceValues).toHaveLength(18); expect(sourceValues[0]).toBe("auto");
    expect(targetValues).toHaveLength(17); expect(targetValues).not.toContain("auto");
  });

  it("offers every target language for the interface with an accessible label", async () => {
    await import("./options");
    await openSettings();
    await vi.waitFor(() => expect(document.querySelector("#ui-locale")).not.toBeNull());
    const values = Array.from(document.querySelectorAll<HTMLOptionElement>("#ui-locale option"), (option) => option.value);
    expect(values).toHaveLength(18);
    expect(values.slice(1)).toEqual(["zh-CN", "zh-TW", "en", "ja", "ko", "fr", "de", "es", "pt", "ru", "ar", "it", "th", "vi", "id", "hi", "tr"]);
    expect(document.querySelector(".locale-copy")?.textContent).toBe("Interface language");
    const selector = document.querySelector<HTMLSelectElement>("#ui-locale")!;
    selector.value = "ar"; selector.dispatchEvent(new Event("change"));
    await vi.waitFor(() => expect(document.documentElement.dir).toBe("rtl"));
    expect(document.querySelector(".locale-copy")?.textContent).toBe("لغة الواجهة");
  });

  it("shows an icon on every settings-page button and provides the about tab", async () => {
    await import("./options");
    await openSettings();
    await vi.waitFor(() => expect(document.querySelector("#about-tab")).not.toBeNull());
    expect(Array.from(document.querySelectorAll("button")).every((button) => button.querySelector("svg"))).toBe(true);
    (document.querySelector("#about-tab") as HTMLButtonElement).click();
    expect(document.querySelector(".about")?.textContent).toContain("Quick start");
    expect(document.querySelector(".about")?.textContent).toContain("Right-click");
    expect(Array.from(document.querySelectorAll("button")).every((button) => button.querySelector("svg"))).toBe(true);
  });

  it("renders profile name, model, and language on separate rows", async () => {
    stored.settings = { activeProfileId: "one", profiles: [
      { id: "one", name: "One", baseUrl: "https://one.example/v1", apiKey: "1", model: "m1", sourceLanguage: "en", targetLanguage: "zh-CN", mode: "replace" }
    ] };
    await import("./options");
    await openSettings();
    await vi.waitFor(() => expect(document.querySelector(".profile")).not.toBeNull());
    expect(document.querySelectorAll(".profile-name-row")).toHaveLength(1);
    expect(document.querySelectorAll(".profile-detail")).toHaveLength(2);
    expect(document.querySelector(".profile")?.textContent).toContain("m1");
    expect(document.querySelector(".profile")?.textContent).toContain("English → Simplified Chinese");
  });

  it("keeps three profile actions on one row and confirms before deleting", async () => {
    stored.settings = { activeProfileId: "one", profiles: [
      { id: "one", name: "One", baseUrl: "https://one.example/v1", apiKey: "1", model: "m1", sourceLanguage: "English", targetLanguage: "Chinese", mode: "replace" }
    ] };
    await import("./options");
    await openSettings();
    await vi.waitFor(() => expect(document.querySelector(".profile")).not.toBeNull());
    (document.querySelector(".profile") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(document.querySelectorAll(".form-actions .button")).toHaveLength(3));
    (document.querySelector("#delete") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(document.querySelector(".settings-dialog")).not.toBeNull());
    expect((stored.settings as { profiles: unknown[] }).profiles).toHaveLength(1);
    (document.querySelector(".dialog-confirm") as HTMLButtonElement).click();
    await vi.waitFor(() => expect((stored.settings as { profiles: unknown[] }).profiles).toHaveLength(0));
    expect(document.querySelector(".settings-dialog")?.textContent).toContain("Profile deleted");
  });
});
