import { translate } from "./shared/api";
import { getSettings, getActiveProfile, updateSettings, validateBaseUrl } from "./shared/storage";
import { fetchModels } from "./shared/models";
import { localeNames, setLocale, t } from "./shared/i18n";
import { LANGUAGE_OPTIONS, normalizeLanguage } from "./shared/languages";
import { addTranslationHistory, getTranslationHistory } from "./shared/translation-history";
import type { Profile, Settings, TranslationHistoryEntry, TranslationMode, UiLocale, UiLocalePreference } from "./shared/types";
import brandUrl from "./brand.svg";
import "./options.css";

const app = document.querySelector<HTMLDivElement>("#app")!;
const blogUrl = "https://qqphp.com/";
let settings: Settings;
let editing: Profile | null = null;
let activeTab: "translate" | "settings" | "about" = "translate";
let translationInput = "";
let translationResult = "";
let translationSource = "auto";
let translationTarget = "zh-CN";
let controller: AbortController | null = null;
const drafts = new Map<string, { draft: Profile; models: string[] }>();
let translationError = "";

type IconName = keyof typeof iconPaths;
const iconPaths = {
  cancel: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  settings: '<path d="M4 7h10M4 12h16M16 7h4M4 17h4M10 17h10"/><circle cx="12" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  profile: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M8 9h8M8 13h6M8 17h4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  save: '<path d="M5 4h12l2 2v14H5zM8 4v6h8V4M8 20v-6h8v6"/>',
  test: '<path d="m13 2-1 7h6l-9 13 2-9H5z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  model: '<rect x="5" y="5" width="14" height="14" rx="3"/><path d="M9 9h6v6H9zM9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M19 9h3M2 15h3M19 15h3"/>',
  language: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  selection: '<path d="M5 4h5M4 5v5M19 4h-5M20 5v5M5 20h5M4 19v-5M19 20h-5M20 19v-5M8 12h8"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/>',
  shield: '<path d="M12 3 5 6v5c0 4.6 2.8 8 7 10 4.2-2 7-5.4 7-10V6l-7-3Z"/><path d="m9 12 2 2 4-4"/>',
  flow: '<path d="M4 7h11M12 4l3 3-3 3M20 17H9M12 14l-3 3 3 3"/>',
  translate: '<path d="M4 5h10M9 3v2c0 5-2 8-6 10M6 9c1.5 2.5 3.5 4.5 6 6M14 11h4l3 10M19.5 17h-7"/>',
  copy: '<rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  refresh: '<path d="M20 7V3m0 0h-4M20 3l-3 3a7 7 0 0 0-11 2M4 17v4m0 0h4m-4 0 3-3a7 7 0 0 0 11-2"/>',
  clear: '<path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13"/>',
  history: '<path d="M4 12a8 8 0 1 0 2-5.3L4 9M4 4v5h5M12 8v5l3 2"/>',
  download: '<path d="M12 3v12m0 0 4-4m-4 4-4-4M5 19h14"/>',
  blog: '<path d="M5 3h10l4 4v14H5zM14 3v5h5M8 12h8M8 16h5"/>',
  code: '<path d="m8 7-5 5 5 5m8-10 5 5-5 5M14 4l-4 16"/>',
  external: '<path d="M14 4h6v6m0-6L10 14M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5"/>'
};

const icon = (name: IconName, className = "icon") => `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${iconPaths[name]}</svg>`;
const buttonContent = (name: IconName, label: string) => `${icon(name)}<span>${escape(label)}</span>`;
const requiredLabel = (label: string) => `<span class="field-label">${escape(label)}<span class="required-mark" aria-hidden="true">*</span></span>`;
const newProfile = (): Profile => ({ id: crypto.randomUUID(), name: "", baseUrl: "", apiKey: "", model: "", sourceLanguage: "auto", targetLanguage: "zh-CN", mode: "replace" });
const escape = (value: string) => value.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]!);
const format = (value: string, variables: Record<string, string | number>) => value.replace(/\{([a-z]+)\}/g, (placeholder, key: string) => key in variables ? String(variables[key]) : placeholder);
const notifyProfileChange = () => chrome.runtime.sendMessage({ kind: "profilesChanged" }).catch(() => undefined);
const localizeUrlError = (error: string) => error.includes("valid absolute") ? t("invalidUrl") : error.includes("HTTPS") ? t("insecureUrl") : error.includes("credentials") ? t("credentialsUrl") : error.includes("query string") ? t("queryUrl") : error;

function displayLanguage(value: string, includeAuto = false): string {
  const normalized = normalizeLanguage(value, includeAuto ? "auto" : "zh-CN");
  if (normalized === "auto") return t("autoDetect");
  const option = LANGUAGE_OPTIONS.find((item) => item.value === normalized);
  if (!option) return value;
  const locale = document.documentElement.lang || navigator.language;
  if (locale.toLowerCase().startsWith("zh-cn")) return option.zhCN;
  return typeof Intl.DisplayNames === "function" ? new Intl.DisplayNames([locale], { type: "language" }).of(option.displayCode) ?? option.zhCN : option.zhCN;
}

function languageOptions(selected: string, includeAuto: boolean): string {
  const auto = includeAuto ? `<option value="auto" ${selected === "auto" ? "selected" : ""}>${t("autoDetect")}</option>` : "";
  return auto + LANGUAGE_OPTIONS.map((option) => `<option value="${option.value}" ${selected === option.value ? "selected" : ""}>${escape(displayLanguage(option.value))}</option>`).join("");
}

function modelOptions(selected: string): string {
  return `<option value="" ${selected ? "" : "selected"}>${escape(t("selectModel"))}</option>${selected ? `<option value="${escape(selected)}" selected>${escape(selected)}</option>` : ""}`;
}

function uiLanguageOptions(selected: UiLocalePreference | undefined): string {
  return `<option value="auto" ${!selected || selected === "auto" ? "selected" : ""}>${t("followBrowser")}</option>` + LANGUAGE_OPTIONS.map((option) => `<option value="${option.value}" ${selected === option.value ? "selected" : ""}>${localeNames[option.value as UiLocale]}</option>`).join("");
}

function showDialog(message: string, confirm = false): Promise<boolean> {
  document.querySelector(".settings-dialog")?.remove();
  const dialog = document.createElement("dialog");
  dialog.className = "settings-dialog";
  dialog.innerHTML = `<form method="dialog"><p>${escape(message)}</p><div class="dialog-actions">${confirm ? `<button type="button" class="button secondary dialog-cancel">${buttonContent("close", t("cancel"))}</button>` : ""}<button type="button" class="button ${confirm ? "danger" : "primary"} dialog-confirm">${buttonContent(confirm ? "trash" : "check", confirm ? t("confirm") : t("ok"))}</button></div></form>`;
  document.body.append(dialog);
  return new Promise((resolve) => {
    const finish = (result: boolean) => { if (typeof dialog.close === "function") dialog.close(); dialog.remove(); resolve(result); };
    dialog.querySelector<HTMLButtonElement>(".dialog-confirm")!.onclick = () => finish(true);
    dialog.querySelector<HTMLButtonElement>(".dialog-cancel")?.addEventListener("click", () => finish(false));
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(false); }, { once: true });
    if (typeof dialog.showModal === "function") dialog.showModal(); else dialog.setAttribute("open", "");
  });
}

function profileFromForm(form: HTMLFormElement, base: Profile): Profile {
  const data = new FormData(form);
  return {
    id: base.id, name: String(data.get("name")).trim(), baseUrl: String(data.get("baseUrl")).trim(), apiKey: String(data.get("apiKey")).trim(),
    model: String(data.get("model")).trim(), sourceLanguage: String(data.get("sourceLanguage")).trim(), targetLanguage: String(data.get("targetLanguage")).trim(), mode: data.get("mode") as TranslationMode
  };
}

function renderProfile(item: Profile): string {
  const active = item.id === settings.activeProfileId;
  const source = displayLanguage(item.sourceLanguage, true);
  const target = displayLanguage(item.targetLanguage);
  return `<button type="button" class="profile ${editing?.id === item.id ? "selected" : ""} ${active ? "active" : ""}" aria-pressed="${active}" data-id="${escape(item.id)}">
    <span class="profile-leading">${icon("profile")}</span>
    <span class="profile-content">
      <span class="profile-name-row"><strong>${escape(item.name)}</strong>${active ? `<small>${icon("check", "status-icon")}${t("active")}</small>` : ""}</span>
      <span class="profile-detail">${icon("model", "meta-icon")}<span class="profile-detail-text"><span>${t("model")}</span><b>${escape(item.model)}</b></span></span>
      <span class="profile-detail">${icon("language", "meta-icon")}<span class="profile-detail-text"><span>${t("language")}</span><b>${escape(source)} → ${escape(target)}</b></span></span>
    </span>
  </button>`;
}

function renderTabs(): string {
  return `<nav class="tabs" role="tablist" aria-label="${escape(t("pageNavigation"))}">
    <button type="button" id="translate-tab" class="tab ${activeTab === "translate" ? "active" : ""}" role="tab" aria-selected="${activeTab === "translate"}">${buttonContent("translate", t("translateTab"))}</button>
    <button type="button" id="settings-tab" class="tab ${activeTab === "settings" ? "active" : ""}" role="tab" aria-selected="${activeTab === "settings"}">${buttonContent("settings", t("settingsTab"))}</button>
    <button type="button" id="about-tab" class="tab ${activeTab === "about" ? "active" : ""}" role="tab" aria-selected="${activeTab === "about"}">${buttonContent("info", t("aboutTab"))}</button>
  </nav>`;
}

function activeProfile(state = settings): Profile | null {
  return state.profiles.find((profile) => profile.id === state.activeProfileId) ?? null;
}

function configuredProfile(): Profile | null {
  const profile = activeProfile();
  return profile && profile.baseUrl.trim() && profile.apiKey.trim() && profile.model.trim() ? profile : null;
}

function useProfileLanguages(profile: Profile | null) {
  translationSource = normalizeLanguage(profile?.sourceLanguage ?? "auto", "auto");
  translationTarget = normalizeLanguage(profile?.targetLanguage ?? "zh-CN", "zh-CN");
}

function renderHistoryCard(entry: TranslationHistoryEntry): string {
  const action = (kind: string, iconName: IconName, label: string) => `<button type="button" class="icon-button" data-history-action="${kind}" title="${escape(label)}" aria-label="${escape(label)}">${icon(iconName)}</button>`;
  return `<article class="history-card" data-history-id="${escape(entry.id)}">
    <button type="button" class="history-open" data-history-action="open">
      <span class="history-languages">${escape(displayLanguage(entry.sourceLanguage, true))} → ${escape(displayLanguage(entry.targetLanguage))}</span>
      <span class="history-source" dir="auto">${escape(entry.sourceText)}</span>
      ${icon("arrow")}
      <span class="history-translation" dir="auto">${escape(entry.translatedText)}</span>
    </button>
    <div class="history-actions">${action("copy", "copy", t("copy"))}${action("retranslate", "refresh", t("retranslate"))}${action("delete", "trash", t("remove"))}</div>
  </article>`;
}

function renderHistory(): string {
  const items = getTranslationHistory(settings);
  return `<div class="history-head">
    <h2>${icon("history")}${t("historyTitle")}</h2><small>${t("historyNote")}</small>
    ${items.length ? `<button id="clear-history" class="ghost">${buttonContent("trash", t("clear"))}</button>` : ""}
  </div>
  <div class="history-list">${items.length ? items.map(renderHistoryCard).join("") :
    `<div class="history-empty">${icon("history")}${t("noHistory")}</div>`}</div>`;
}

function renderTranslator(): string {
  const profile = configuredProfile();
  const profileSelect = `<label class="quick-model">${icon("model")}<select id="active-profile" aria-label="${t("profiles")}">
    ${settings.profiles.map((item) => `<option value="${escape(item.id)}" ${profile?.id === item.id ? "selected" : ""}>${escape(item.name)} · ${escape(item.model)}</option>`).join("")}
  </select></label>`;
  return `<section class="translator-page" role="tabpanel" aria-labelledby="translate-tab">
    <div class="workspace-title"><h1>${t("translatorTitle")}</h1>${profile ? profileSelect : ""}</div>
    ${profile ? "" : `<div class="model-required">${icon("model")}<span>${t("modelRequired")}</span><button type="button" id="configure-model" class="ghost">${buttonContent("settings", t("settingsTab"))}${icon("arrow")}</button></div>`}
    <div class="translation-board">
      <div class="translation-languages">
        <label>${icon("language")}<select id="translation-source" aria-label="${t("source")}">${languageOptions(translationSource, true)}</select></label>
        <button class="icon-button" id="swap" aria-label="${t("swap")}" title="${t("swap")}" ${translationSource === "auto" ? "disabled" : ""}>${icon("flow")}</button>
        <label>${icon("globe")}<select id="translation-target" aria-label="${t("target")}">${languageOptions(translationTarget, false)}</select></label>
      </div>
      <div class="source-pane">
        <textarea id="translation-input" rows="4" dir="auto" aria-label="${t("translationInput")}" placeholder="${escape(t("inputPlaceholder"))}"></textarea>
        <div class="toolbar">
          <span class="character-count"></span>
          <button type="button" id="clear-translation" class="icon-button" title="${t("clear")}" aria-label="${t("clear")}">${icon("clear")}</button>
          <button type="button" id="translate-text" class="button primary"></button>
        </div>
      </div>
      <div class="result-pane">
        <div class="translation-output" dir="auto" aria-live="polite"></div>
        <div class="result-actions">
          <button type="button" id="retranslate-result" class="ghost">${buttonContent("refresh", t("retranslate"))}</button>
          <button type="button" id="copy-result" class="button secondary">${buttonContent("copy", t("copy"))}</button>
        </div>
      </div>
    </div>
    <section class="translation-history">${renderHistory()}</section>
  </section>`;
}

function renderAbout(): string {
  const step = (symbol: IconName, title: string, body: string) => `<article class="help-item"><span>${icon(symbol)}</span><div><h2>${title}</h2><p>${body}</p></div></article>`;
  return `<section class="about" role="tabpanel" aria-labelledby="about-tab">
    <div class="workspace-title"><h1>${t("guide")}</h1></div>
    <div class="help-grid">
      ${step("settings", t("settingsTab"), t("guideProfile"))}
      ${step("translate", t("translatorTitle"), `${t("translationInput")} → Ctrl / ⌘ + Enter → ${t("translationResult")} · ${t("historyNote")}`)}
      ${step("selection", t("contextTranslateSelection") + " · " + t("contextTranslatePage"), t("guidePage"))}
      ${step("shield", t("apiKey"), t("credentialPrivacy") + " " + t("cost"))}
    </div>
    <div class="troubleshoot"><h2>${t("connectionFailed")}</h2>
      <p><b>401 / 403</b> ${t("authError")}</p><p><b>429</b> ${t("rateLimit")}</p><p><b>URL</b> ${t("baseUrlHint")}</p></div>
    <footer class="developer">
      <div class="developer-info">
        <span class="developer-avatar" aria-hidden="true">雷</span>
        <div><h2>${t("developerCredit")}</h2><small>${t("shortName")} · <bdi>v${chrome.runtime.getManifest().version}</bdi></small></div>
      </div>
      <div class="about-links">
        <a href="${blogUrl}" target="_blank" rel="noopener noreferrer">${icon("blog")}${t("technicalBlog")}${icon("external")}</a>
        <a href="https://github.com/qqphp/ai-web-translate" target="_blank" rel="noopener noreferrer">${icon("code")}${t("sourceCode")}${icon("external")}</a>
      </div>
    </footer>
  </section>`;
}

function renderSettings(profile: Profile): string {
  return `<section class="settings-page" role="tabpanel" aria-labelledby="settings-tab"><section class="profiles"><div class="section-heading"><div><h2>${t("profiles")}</h2></div><span class="profile-count">${settings.profiles.length}</span></div><div class="profile-list">${settings.profiles.length ? settings.profiles.map(renderProfile).join("") : `<p class="empty-state">${t("noProfiles")}</p>`}</div><button class="button secondary full-width" id="add" type="button">${buttonContent("plus", t("add"))}</button></section>
    <section class="profile-editor"><div class="section-heading"><div><h2>${editing ? t("editProfile") : t("newProfile")}</h2></div>${editing && editing.id !== settings.activeProfileId ? `<button type="button" id="activate" class="button secondary">${buttonContent("check", t("activate"))}</button>` : ""}</div><form id="profile-form">
      <label>${requiredLabel(t("name"))}<input name="name" required value="${escape(profile.name)}" /></label>
      <label>${t("mode")}<select name="mode"><option value="replace" ${profile.mode === "replace" ? "selected" : ""}>${t("replace")}</option><option value="preserve" ${profile.mode === "preserve" ? "selected" : ""}>${t("preserve")}</option></select></label>
      <label>${requiredLabel(t("baseUrl"))}<input name="baseUrl" required aria-describedby="base-url-hint" placeholder="https://api.openai.com/v1" value="${escape(profile.baseUrl)}" /><small class="form-hint" id="base-url-hint">${t("baseUrlHint")}</small></label>
      <label>${requiredLabel(t("apiKey"))}<input name="apiKey" type="password" required autocomplete="off" value="${escape(profile.apiKey)}" /></label>
      <label>${requiredLabel(t("model"))}<span class="model-field"><select id="available-models" name="model" required aria-label="${escape(t("model"))}">${modelOptions(profile.model)}</select><button class="button secondary model-fetch" type="button" id="fetch-models" disabled>${buttonContent("download", t("fetchModels"))}</button></span><small class="form-hint" id="model-fetch-status" role="status"></small></label>
      <div class="form-row"><label>${t("source")}<select id="sourceLang" class="form-select" name="sourceLanguage">${languageOptions(profile.sourceLanguage, true)}</select></label>
      <label>${t("target")}<select id="targetLang" class="form-select" name="targetLanguage">${languageOptions(profile.targetLanguage, false)}</select></label></div>
      <div class="form-actions"><button class="button primary" type="submit">${buttonContent("save", t("save"))}</button><button class="button secondary" type="button" id="test">${buttonContent("test", t("test"))}</button>${editing ? `<button class="button danger" type="button" id="delete">${buttonContent("trash", t("remove"))}</button>` : ""}</div>
      <div id="connection-status" role="status"></div><div class="credential-notice">${icon("shield")}<div><p>${t("credentialPrivacy")}</p><p>${t("cost")}</p></div></div>
    </form></section></section>`;
}

function toast(text: string) {
  const notice = document.querySelector<HTMLElement>("#feedback")!;
  notice.textContent = text;
  window.setTimeout(() => { if (notice.textContent === text) notice.textContent = ""; }, 2400);
}

async function copyText(value: string) {
  try { await navigator.clipboard.writeText(value); toast(t("copied")); }
  catch { toast(t("copyFailed")); }
}

function errorText(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : "";
  const status = message.match(/\((\d{3})\)/)?.[1];
  if (status) return `${status} · ${t(status === "401" || status === "403" ? "authError" : status === "429" ? "rateLimit" : fallback)}`;
  if (/fetch|timed out/i.test(message)) return t("networkError");
  return document.documentElement.lang.startsWith("en") && message ? message : t(fallback);
}

function invalidateTranslation() {
  controller?.abort();
  controller = null;
  translationResult = ""; translationError = "";
}

function updateOutput() {
  if (activeTab !== "translate") return;
  const output = document.querySelector<HTMLElement>(".translation-output")!;
  const start = document.querySelector<HTMLButtonElement>("#translate-text")!;
  const pending = !!controller;
  start.disabled = !pending && (!configuredProfile() || !translationInput.trim());
  start.innerHTML = pending ? buttonContent("cancel", t("cancel")) : buttonContent("translate", t("translateAction")) + "<kbd>Ctrl ↵</kbd>";
  document.querySelector<HTMLButtonElement>("#clear-translation")!.disabled = !translationInput && !translationResult;
  document.querySelector(".character-count")!.textContent = format(t("characterCount"), { count: Array.from(translationInput).length });
  document.querySelector<HTMLElement>(".result-actions")!.hidden = !translationResult;
  output.classList.toggle("empty", !translationResult && !translationError);
  output.classList.toggle("pending", pending);
  output.classList.toggle("translation-error", !!translationError);
  output.textContent = translationError || translationResult || t(pending ? "translationInProgress" : "emptyResult");
}

function sameProfile(a: Profile | null, b: Profile | null) {
  if (!a || !b) return a === b;
  return (Object.keys(a) as (keyof Profile)[]).every((key) => a[key] === b[key]);
}

async function runTextTranslation() {
  const profile = configuredProfile();
  const sourceText = translationInput;
  if (!profile || !sourceText.trim() || controller) return;
  const sourceLanguage = translationSource, targetLanguage = translationTarget;
  invalidateTranslation();
  const request = new AbortController();
  controller = request;
  updateOutput();
  try {
    const current = await getActiveProfile();
    if (request.signal.aborted) return;
    if (!sameProfile(profile, current)) {
      await syncSettings();
      toast(t("changed"));
      return;
    }
    const translatedText = await translate({ ...profile, sourceLanguage, targetLanguage }, sourceText, request.signal);
    if (request.signal.aborted) return;
    const entry = { id: crypto.randomUUID(), sourceText, translatedText, sourceLanguage, targetLanguage, createdAt: Date.now() };
    await persist((latest) => {
      if (request.signal.aborted || !sameProfile(current, activeProfile(latest))) return latest;
      return addTranslationHistory(latest, entry);
    });
    if (request.signal.aborted || !sameProfile(current, activeProfile())) return;
    translationResult = translatedText;
    refreshHistory();
  } catch (caught) {
    if (!request.signal.aborted) translationError = errorText(caught, "translationFailed");
  } finally {
    if (controller === request) { controller = null; updateOutput(); }
  }
}

function refreshHistory() {
  const history = document.querySelector(".translation-history");
  if (history) history.innerHTML = renderHistory();
}

async function handleHistory(event: MouseEvent) {
  const target = (event.target as Element).closest("button");
  if (!target) return;
  if (target.id === "clear-history") {
    if (await showDialog(t("clearHistory"), true)) {
      await persist((current) => ({ ...current, translationHistory: [] }));
      refreshHistory();
    }
    return;
  }
  const id = target.closest<HTMLElement>(".history-card")?.dataset.historyId;
  const entry = getTranslationHistory(settings).find((item) => item.id === id);
  if (!entry) return;
  switch (target.dataset.historyAction) {
    case "copy": return copyText(entry.translatedText);
    case "delete":
      await persist((current) => ({ ...current, translationHistory: getTranslationHistory(current).filter((item) => item.id !== id) }));
      refreshHistory();
      break;
    case "open":
    case "retranslate":
      invalidateTranslation();
      translationInput = entry.sourceText; translationSource = normalizeLanguage(entry.sourceLanguage, "auto");
      translationTarget = normalizeLanguage(entry.targetLanguage, "zh-CN");
      translationResult = entry.translatedText;
      render();
      document.querySelector<HTMLElement>("#translation-input")!.focus();
      if (target.dataset.historyAction === "retranslate") void runTextTranslation();
  }
}

function bindTranslator() {
  const input = document.querySelector<HTMLTextAreaElement>("#translation-input")!;
  input.value = translationInput;
  const resize = () => {
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
  };
  resize();
  input.oninput = () => { invalidateTranslation(); translationInput = input.value; resize(); updateOutput(); };
  input.onkeydown = (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !event.isComposing) {
      event.preventDefault(); void runTextTranslation();
    }
  };
  const source = document.querySelector<HTMLSelectElement>("#translation-source")!;
  const target = document.querySelector<HTMLSelectElement>("#translation-target")!;
  const swap = document.querySelector<HTMLButtonElement>("#swap")!;
  source.onchange = target.onchange = () => {
    invalidateTranslation();
    translationSource = source.value; translationTarget = target.value;
    swap.disabled = source.value === "auto"; updateOutput();
  };
  swap.onclick = () => {
    if (translationResult) translationInput = translationResult;
    invalidateTranslation();
    [translationSource, translationTarget] = [translationTarget, translationSource];
    render(); document.querySelector<HTMLElement>("#swap")!.focus();
  };
  document.querySelector<HTMLButtonElement>("#clear-translation")!.onclick = () => {
    invalidateTranslation(); translationInput = input.value = ""; resize(); updateOutput(); input.focus();
  };
  document.querySelector<HTMLButtonElement>("#translate-text")!.onclick = () => {
    if (controller) { invalidateTranslation(); updateOutput(); } else void runTextTranslation();
  };
  document.querySelector<HTMLButtonElement>("#configure-model")?.addEventListener("click", () => switchTab("settings"));
  document.querySelector<HTMLSelectElement>("#active-profile")?.addEventListener("change", (event) => void activate((event.target as HTMLSelectElement).value));
  document.querySelector<HTMLButtonElement>("#copy-result")!.onclick = () => { void copyText(translationResult); };
  document.querySelector<HTMLButtonElement>("#retranslate-result")!.onclick = () => { void runTextTranslation(); };
  document.querySelector<HTMLElement>(".translation-history")!.onclick = handleHistory;
  updateOutput();
}

function keepDraft() {
  const form = document.querySelector<HTMLFormElement>("#profile-form");
  if (!form) return;
  const draft = profileFromForm(form, editing ?? newProfile());
  draft.name = form.querySelector<HTMLInputElement>("[name=name]")!.value;
  const models = Array.from(form.querySelectorAll<HTMLOptionElement>("[name=model] option"), (option) => option.value).filter(Boolean);
  drafts.set(editing?.id ?? "", { draft, models });
}

function switchTab(tab: typeof activeTab) {
  if (activeTab === tab) return;
  keepDraft();
  activeTab = tab;
  render();
  document.querySelector<HTMLElement>(`#${tab}-tab`)!.focus();
}

function bindTabs() {
  const tabs = ["translate", "settings", "about"] as const;
  tabs.forEach((tab, i) => {
    const button = document.querySelector<HTMLButtonElement>(`#${tab}-tab`)!;
    button.tabIndex = tab === activeTab ? 0 : -1;
    button.onclick = () => switchTab(tab);
    button.onkeydown = (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const step = (event.key === "ArrowRight") !== (document.documentElement.dir === "rtl") ? 1 : -1;
      switchTab(tabs[event.key === "Home" ? 0 : event.key === "End" ? 2 : (i + step + tabs.length) % tabs.length]);
    };
  });
}

let writing = false;
async function persist(change: (current: Settings) => Settings) {
  writing = true;
  try { settings = await updateSettings(change); }
  finally { writing = false; }
}

async function syncSettings() {
  const next = await getSettings();
  if (JSON.stringify(next) === JSON.stringify(settings)) return;
  const profileChanged = !sameProfile(activeProfile(), activeProfile(next));
  const localeChanged = next.uiLocale !== settings.uiLocale;
  const profilesChanged = JSON.stringify(settings.profiles) !== JSON.stringify(next.profiles);
  if (activeTab === "settings" && (profilesChanged || localeChanged || profileChanged)) keepDraft();
  if (profileChanged) { invalidateTranslation(); useProfileLanguages(activeProfile(next)); }
  for (const item of settings.profiles) {
    if (!sameProfile(item, next.profiles.find((p) => p.id === item.id) ?? null)) drafts.delete(item.id);
  }
  settings = next;
  if (editing) editing = settings.profiles.find((p) => p.id === editing!.id) ?? activeProfile();
  if (localeChanged) setLocale(next.uiLocale && next.uiLocale !== "auto" ? next.uiLocale : null);
  if (profileChanged || profilesChanged || localeChanged) render();
  else refreshHistory();
}

async function activate(id: string) {
  if (id === settings.activeProfileId) return;
  keepDraft();
  await persist((current) => current.profiles.some((p) => p.id === id) ? { ...current, activeProfileId: id } : current);
  invalidateTranslation();
  editing = activeProfile();
  useProfileLanguages(editing);
  await notifyProfileChange();
  render();
}

function render() {
  const remembered = drafts.get(editing?.id ?? "");
  const base = remembered?.draft ?? editing ?? newProfile();
  const profile = { ...base, sourceLanguage: normalizeLanguage(base.sourceLanguage, "auto"), targetLanguage: normalizeLanguage(base.targetLanguage, "zh-CN") };
  document.documentElement.lang = settings.uiLocale && settings.uiLocale !== "auto" ? settings.uiLocale : navigator.language;
  document.documentElement.dir = document.documentElement.lang.toLowerCase().startsWith("ar") ? "rtl" : "ltr";
  document.title = t("shortName");
  app.innerHTML = `
    <header><div class="header-row">
      <div class="brand">
        <img class="brand-icon" src="${brandUrl}" alt="" />
        <div>
          <div class="brand-title">${t("shortName")}<a href="${blogUrl}" dir="ltr" title="${escape(t("technicalBlog"))}" target="_blank" rel="noopener noreferrer">by <strong>开发阿雷</strong></a></div>
          <div class="brand-tags"><span>${t("tagFast")}</span><span title="${escape(t("cost"))}">${t("featureFree")}</span><span>${t("tagOpenSource")}</span></div>
        </div>
      </div>
      ${renderTabs()}
      <label class="locale" for="ui-locale">${icon("globe")}<span class="locale-copy">${t("uiLanguage")}</span>
        <select id="ui-locale">${uiLanguageOptions(settings.uiLocale)}</select>
      </label>
    </div></header>
    <div class="workspace">${activeTab === "about" ? renderAbout() : activeTab === "translate" ? renderTranslator() : renderSettings(profile)}</div>
    <div id="feedback" role="status"></div>`;
  bindTabs();
  document.querySelector<HTMLSelectElement>("#ui-locale")!.onchange = async (event) => {
    keepDraft();
    const uiLocale = (event.currentTarget as HTMLSelectElement).value as UiLocalePreference;
    await persist((current) => ({ ...current, uiLocale }));
    setLocale(uiLocale === "auto" ? null : uiLocale);
    render();
    document.querySelector<HTMLElement>("#ui-locale")!.focus();
  };
  if (activeTab === "about") return;
  if (activeTab === "translate") { bindTranslator(); return; }
  document.querySelectorAll<HTMLButtonElement>(".profile").forEach((button) => button.onclick = () => {
    if (editing?.id === button.dataset.id) return;
    keepDraft();
    editing = settings.profiles.find((item) => item.id === button.dataset.id) ?? null;
    render();
    document.querySelector<HTMLElement>(".profile.selected")?.focus();
  });
  document.querySelector("#activate")?.addEventListener("click", () => { if (editing) void activate(editing.id); });
  document.querySelector("#add")!.addEventListener("click", () => {
    keepDraft(); editing = null; render();
    document.querySelector<HTMLElement>("[name=name]")!.focus();
  });
  const form = document.querySelector<HTMLFormElement>("#profile-form")!;
  const baseUrlInput = form.elements.namedItem("baseUrl") as HTMLInputElement;
  const apiKeyInput = form.elements.namedItem("apiKey") as HTMLInputElement;
  const modelSelect = form.elements.namedItem("model") as HTMLSelectElement;
  const fetchModelsButton = document.querySelector<HTMLButtonElement>("#fetch-models")!;
  const modelStatus = document.querySelector<HTMLElement>("#model-fetch-status")!;
  if (remembered) for (const model of remembered.models) {
    if (model !== profile.model) modelSelect.add(new Option(model, model));
  }
  let fetchingModels = false;
  let credentialsVersion = 0;
  const syncFetchModelsButton = () => { fetchModelsButton.disabled = fetchingModels || !baseUrlInput.value.trim() || !apiKeyInput.value.trim(); };
  const credentialsChanged = () => {
    credentialsVersion++;
    modelSelect.innerHTML = modelOptions(""); modelStatus.textContent = "";
    syncFetchModelsButton();
  };
  baseUrlInput.addEventListener("input", credentialsChanged);
  apiKeyInput.addEventListener("input", credentialsChanged);
  syncFetchModelsButton();
  fetchModelsButton.addEventListener("click", async () => {
    if (fetchingModels || !baseUrlInput.value.trim() || !apiKeyInput.value.trim()) return;
    const error = validateBaseUrl(baseUrlInput.value.trim());
    if (error) { await showDialog(localizeUrlError(error)); return; }
    const requestVersion = credentialsVersion;
    fetchingModels = true; syncFetchModelsButton(); modelStatus.textContent = t("fetchingModels");
    try {
      const models = await fetchModels(baseUrlInput.value.trim(), apiKeyInput.value.trim());
      if (!form.isConnected || requestVersion !== credentialsVersion) return;
      const previousModel = modelSelect.value;
      modelSelect.innerHTML = `<option value="">${escape(t("selectModel"))}</option>${models.map((model) => `<option value="${escape(model)}">${escape(model)}</option>`).join("")}`;
      modelSelect.value = models.includes(previousModel) ? previousModel : "";
      modelStatus.textContent = format(t("modelsFetched"), { count: models.length });
    } catch (caught) {
      if (form.isConnected && requestVersion === credentialsVersion) modelStatus.textContent = errorText(caught, "modelFetchFailed");
    } finally { fetchingModels = false; syncFetchModelsButton(); }
  });
  const original = editing;
  const validate = async () => {
    const next = profileFromForm(form, profile);
    if (!next.name || !next.baseUrl || !next.apiKey || !next.model) { await showDialog(t("requiredFields")); return; }
    const error = validateBaseUrl(next.baseUrl);
    if (error) { await showDialog(localizeUrlError(error)); return; }
    return next;
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    const next = await validate();
    if (next && form.isConnected) await changeProfile(next);
  };
  async function changeProfile(next: Profile | null) {
    let conflict = false;
    let activeChanged = false;
    const id = profile.id;
    await persist((current) => {
      if (!sameProfile(original, current.profiles.find((p) => p.id === id) ?? null)) {
        conflict = true;
        return current;
      }
      const profiles = current.profiles.filter((p) => p.id !== id);
      if (next) profiles.push(next);
      const activeProfileId = !original && next ? id : !next && current.activeProfileId === id ? profiles[0]?.id ?? null : current.activeProfileId;
      const updated = { ...current, profiles, activeProfileId };
      activeChanged = !sameProfile(activeProfile(current), activeProfile(updated));
      return updated;
    });
    drafts.delete(original?.id ?? "");
    editing = !conflict && next ? next : activeProfile();
    if (activeChanged || conflict) {
      invalidateTranslation(); useProfileLanguages(activeProfile());
      if (activeChanged) await notifyProfileChange();
    }
    render();
    await showDialog(t(conflict ? "changed" : next ? "saved" : "deleted"));
  }
  document.querySelector("#delete")?.addEventListener("click", async () => {
    if (original && await showDialog(t("confirmDelete"), true) && form.isConnected) await changeProfile(null);
  });
  const testButton = document.querySelector<HTMLButtonElement>("#test")!;
  const status = document.querySelector<HTMLElement>("#connection-status")!;
  let testing: AbortController | null = null;
  form.oninput = () => {
    testing?.abort(); testButton.disabled = false;
    status.textContent = "";
  };
  testButton.onclick = async () => {
    if (!form.reportValidity()) return;
    const draft = await validate();
    if (!draft || !form.isConnected) return;
    const check = new AbortController();
    testing = check;
    testButton.disabled = true;
    status.textContent = "…";
    status.className = "";
    try {
      await translate(draft, "Hello", check.signal);
      if (!check.signal.aborted) status.textContent = t("tested");
    } catch (caught) {
      if (!check.signal.aborted) { status.className = "failed"; status.textContent = errorText(caught, "connectionFailed"); }
    } finally {
      if (testing === check) testButton.disabled = false;
    }
  };
}

getSettings().then((loaded) => {
  settings = loaded;
  setLocale(loaded.uiLocale && loaded.uiLocale !== "auto" ? loaded.uiLocale : null);
  editing = activeProfile();
  useProfileLanguages(editing);
  if (location.hash === "#settings") activeTab = "settings";
  render();
  if (activeTab === "settings") document.querySelector<HTMLElement>("[name=name]")!.focus();
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area === "local" && !writing && (changes.settings || changes.uiLocale || changes.translationHistory)) void syncSettings();
  });
});
