/// <reference types="vite/client" />
import styles from "./content.css?inline";
import type { PageNode, PageTaskType, RuntimeMessage, TaskSummary, TranslationMode, TranslationResult } from "./shared/types";
import { contentMessages } from "./generated/content-locales";

const ATTR = "data-llm-web-translator";
// Content scripts also run on HTTP pages, where randomUUID is unavailable.
const requestToken = () => crypto.getRandomValues(new Uint32Array(4)).join("-");
let currentMode: TranslationMode = "replace";
let activeTaskId: string | null = null;
type TranslationTarget = ({ kind: "text"; node: Text } | { kind: "paragraph"; element: HTMLElement }) & { source: string };
let session = "";
let pageUrl = "";
let maxRequests = 200;
let requestsUsed = 0;
let paused = false;
let collapsed = false;
const failures = new Map<string, PageNode>();
let lastFailure = "";
let staleResults = 0;
const nodeMap = new Map<string, TranslationTarget>();
const originalText = new Map<Text, string>();
let preservedTranslations = new WeakMap<HTMLElement, HTMLElement>();
let popover: HTMLDivElement | null = null;
let progressPanel: HTMLDivElement | null = null;
let progressLabel: HTMLDivElement | null = null;
let progressBar: HTMLDivElement | null = null;
let progressPercent: HTMLSpanElement | null = null;
let progressTotal = 0;
let progressProcessed = 0;
let progressFailed = 0;
let firstTaskError = "";
let selectionRequestId: string | null = null;
let nextNodeId = 0;
let trackedText = new WeakMap<Text, string>();
const pendingDynamicNodes = new Set<Text>();
let dynamicObserver: MutationObserver | null = null;
let dynamicTimer: number | null = null;
let watchingDynamicContent = false;
let taskInProgress = false;
let cumulativeTranslated = 0;
let selectionPopoverX = 16;
let selectionPopoverY = 16;
let selectionTop = 16;

const language = (chrome.i18n?.getUILanguage?.() || navigator.language).toLowerCase();
type ContentLocale = keyof typeof contentMessages;
function resolveContentLocale(value: string): ContentLocale {
  const normalized = value.toLowerCase();
  if (normalized.startsWith("zh-tw") || normalized.startsWith("zh-hk") || normalized.startsWith("zh-hant")) return "zh-TW";
  if (normalized.startsWith("zh")) return "zh-CN";
  const primary = normalized.split("-")[0];
  return Object.prototype.hasOwnProperty.call(contentMessages, primary) ? primary as ContentLocale : "en";
}
const browserLocale = resolveContentLocale(language);
let ui = contentMessages[browserLocale];
function applyLocalePreference(preference: unknown) {
  const locale = typeof preference === "string" && preference !== "auto" ? resolveContentLocale(preference) : browserLocale;
  ui = contentMessages[locale];
}
const formatMessage = (template: string, values: Record<string, string | number>) => template.replace(/\{([a-z]+)\}/g, (placeholder, key: string) => key in values ? String(values[key]) : placeholder);

type IconName = "close" | "cancel" | "restore" | "settings" | "retry";
const iconPaths: Record<IconName, string> = {
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  cancel: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>',
  restore: '<path d="M4 9V4m0 0h5M4 4l4 4a7 7 0 1 1-2 7"/>',
  settings: '<path d="M4 7h10M4 12h16M16 7h4M4 17h4M10 17h10"/><circle cx="12" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  retry: '<path d="M20 7V3m0 0h-4M20 3l-3 3a7 7 0 0 0-11 2M4 17v4m0 0h4m-4 0 3-3a7 7 0 0 0 11-2"/>'
};

function createIcon(name: IconName) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "llmwt-icon"); svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none"); svg.setAttribute("stroke", "currentColor"); svg.setAttribute("stroke-width", "1.9"); svg.setAttribute("stroke-linecap", "round"); svg.setAttribute("stroke-linejoin", "round");
  svg.innerHTML = iconPaths[name];
  return svg;
}

function addStyles() {
  const style = document.createElement("style");
  style.textContent = styles;
  document.documentElement.append(style);
}

const excluded = `[${ATTR}],script,style,noscript,template,pre,code,kbd,samp,textarea,input,select,option,button,[contenteditable]:not([contenteditable="false" i]),[role="textbox"],[role="searchbox"],[hidden],[inert]`;

function isVisible(node: Text, cache?: Map<HTMLElement, boolean>): boolean {
  const parent = node.parentElement;
  if (!parent || !node.isConnected || !document.body.contains(parent) || parent.isContentEditable || parent.closest(excluded)) return false;
  const cached = cache?.get(parent);
  if (cached !== undefined) return cached;
  let visible = parent.getClientRects().length > 0;
  for (let el: HTMLElement | null = parent; visible && el; el = el.parentElement) {
    const style = getComputedStyle(el);
    visible = style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0" && style.contentVisibility !== "hidden";
  }
  cache?.set(parent, visible);
  return visible;
}

const paragraphTags = new Set(["P", "LI", "BLOCKQUOTE", "FIGCAPTION", "DT", "DD", "H1", "H2", "H3", "H4", "H5", "H6", "TD", "TH", "CAPTION", "DIV"]);

function paragraphFor(text: Text): HTMLElement | null {
  let element = text.parentElement;
  const fallback = element;
  while (element && element !== document.body) {
    if (paragraphTags.has(element.tagName)) return element;
    element = element.parentElement;
  }
  return fallback;
}

function paragraphText(element: HTMLElement): string {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const cache = new Map<HTMLElement, boolean>();
  let value = "";
  let text: Text | null;
  while ((text = walker.nextNode() as Text | null)) {
    if (paragraphFor(text) === element && isVisible(text, cache)) value += text.data;
  }
  return value.trim();
}

function currentSource(target: TranslationTarget) {
  return target.kind === "text" ? (isVisible(target.node) ? target.node.data : "") : paragraphText(target.element);
}

function createPageNodes(textNodes: Text[], mode: TranslationMode): PageNode[] {
  const nodes: PageNode[] = [];
  const paragraphs = new Set<HTMLElement>();
  for (const text of textNodes) {
    if (mode === "preserve") {
      const paragraph = paragraphFor(text);
      if (paragraph) paragraphs.add(paragraph);
    } else {
      if (!/[\p{L}\p{N}]/u.test(text.data)) continue;
      const id = `node-${nextNodeId++}`;
      nodeMap.set(id, { kind: "text", node: text, source: text.data });
      nodes.push({ id, text: text.data });
    }
  }
  for (const element of paragraphs) {
    const source = paragraphText(element);
    if (!/[\p{L}\p{N}]/u.test(source)) continue;
    const id = `node-${nextNodeId++}`;
    nodeMap.set(id, { kind: "paragraph", element, source });
    nodes.push({ id, text: source });
  }
  return nodes;
}

function collectNodes(mode: TranslationMode): PageNode[] {
  nodeMap.clear();
  trackedText = new WeakMap<Text, string>();
  nextNodeId = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  const visibilityCache = new Map<HTMLElement, boolean>();
  let text: Text | null;
  while ((text = walker.nextNode() as Text | null)) {
    if (!text.data.trim() || !isVisible(text, visibilityCache)) continue;
    trackedText.set(text, text.data);
    textNodes.push(text);
  }
  return createPageNodes(textNodes, mode);
}

function stopDynamicMonitoring() {
  window.removeEventListener("popstate", checkRoute);
  window.removeEventListener("hashchange", checkRoute);
  dynamicObserver?.disconnect(); dynamicObserver = null;
  if (dynamicTimer !== null) { window.clearTimeout(dynamicTimer); dynamicTimer = null; }
  pendingDynamicNodes.clear();
  watchingDynamicContent = false;
}

function checkRoute() {
  if (pageUrl && location.href !== pageUrl) {
    restoreAndCancel();
    return false;
  }
  return true;
}

function scheduleDynamicTranslation() {
  if (!watchingDynamicContent) return;
  if (dynamicTimer !== null) window.clearTimeout(dynamicTimer);
  dynamicTimer = window.setTimeout(flushDynamicNodes, 400);
}

function queueDynamicText(text: Text) {
  if (!watchingDynamicContent || trackedText.get(text) === text.data || !text.data.trim() || !isVisible(text)) return;
  if (currentMode === "replace") originalText.delete(text);
  trackedText.set(text, text.data);
  pendingDynamicNodes.add(text);
  scheduleDynamicTranslation();
}

function scanDynamicContent(root: Node) {
  if (root instanceof Text) { queueDynamicText(root); return; }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let text: Text | null;
  while ((text = walker.nextNode() as Text | null)) queueDynamicText(text);
}

function flushDynamicNodes() {
  dynamicTimer = null;
  if (!checkRoute() || !watchingDynamicContent || taskInProgress) return;
  for (const text of pendingDynamicNodes) if (!text.isConnected || !text.data.trim() || !isVisible(text) || originalText.has(text) && text.data === trackedText.get(text)) pendingDynamicNodes.delete(text);
  const texts = Array.from(pendingDynamicNodes);
  if (!texts.length) return;
  pendingDynamicNodes.clear();
  const nodes = createPageNodes(texts, currentMode);
  if (!nodes.length) return;
  taskInProgress = true;
  showPanel(ui.newContent, []);
  chrome.runtime.sendMessage({ kind: "appendPage", nodes, session, remaining: maxRequests - requestsUsed } satisfies RuntimeMessage);
}

function startDynamicMonitoring() {
  stopDynamicMonitoring();
  watchingDynamicContent = true;
  window.addEventListener("popstate", checkRoute);
  window.addEventListener("hashchange", checkRoute);
  dynamicObserver = new MutationObserver((records) => {
    if (!checkRoute()) return;
    for (const record of records) {
      if (record.type === "childList") for (const node of record.addedNodes) scanDynamicContent(node);
      else if (record.type === "characterData") queueDynamicText(record.target as Text);
      else if (record.type === "attributes") scanDynamicContent(record.target);
    }
  });
  dynamicObserver.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "style", "hidden", "contenteditable", "role"] });
}

function errorMessage(error: string): string {
  if (ui === contentMessages.en && !/\((401|403|429)\)/.test(error)) return error;
  if (error.includes("No active")) return ui.noProfile;
  if (error.includes("request limit")) return ui.exhausted;
  if (error.includes("batch translation")) return ui.batchError;
  if (error.includes("empty translation")) return ui.emptyTranslation;
  if (error.includes("truncated")) return ui.truncated;
  if (error.includes("invalid JSON")) return ui.invalidJson;
  const status = error.match(/\((\d{3})\)/)?.[1];
  if (status) return `${status} · ${status === "401" || status === "403" ? ui.auth : status === "429" ? ui.rate : ui.failure}`;
  return /fetch|timed out/i.test(error) ? ui.network : ui.failure;
}

function placePopover() {
  if (!popover) return;
  const { width, height } = popover.getBoundingClientRect();
  const maxY = window.innerHeight - height - 8;
  const top = selectionPopoverY <= maxY ? selectionPopoverY : selectionTop - height - 10;
  popover.style.left = `${Math.max(8, Math.min(selectionPopoverX, window.innerWidth - width - 8))}px`;
  popover.style.top = `${Math.max(8, Math.min(top, maxY))}px`;
}

function dismissPopover(event: KeyboardEvent) {
  if (event.key === "Escape") popover?.querySelector("button")?.click();
}

function removePopover() {
  popover?.remove(); popover = null;
  window.removeEventListener("resize", placePopover);
  document.removeEventListener("keydown", dismissPopover);
}

function showPopover(message: string, onClose?: () => void) {
  removePopover();
  popover = document.createElement("div");
  popover.className = "llmwt-popover";
  popover.setAttribute(ATTR, "");
  const close = document.createElement("button");
  close.type = "button"; close.className = "llmwt-popover-close"; close.setAttribute("aria-label", ui.close);
  close.append(createIcon("close"));
  close.onclick = () => { onClose?.(); removePopover(); };
  const output = document.createElement("span");
  output.dir = "auto"; output.textContent = message;
  popover.append(close, output);
  document.documentElement.append(popover);
  placePopover();
  window.addEventListener("resize", placePopover);
  document.addEventListener("keydown", dismissPopover);
}

function updatePopoverText(message: string) {
  if (popover?.lastChild) popover.lastChild.textContent = message;
  placePopover();
}

function addToggle(panel: HTMLDivElement) {
  const toggle = document.createElement("button");
  toggle.className = "llmwt-toggle"; toggle.type = "button";
  const sync = () => {
    panel.classList.toggle("llmwt-collapsed", collapsed);
    toggle.setAttribute("aria-label", collapsed ? ui.expand : ui.collapse);
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.textContent = collapsed ? "译 · " + (taskInProgress ? ui.running : ui.expand) : "−";
  };
  toggle.onclick = () => { collapsed = !collapsed; sync(); };
  panel.prepend(toggle);
  sync();
}

type ButtonStyle = "primary" | "secondary" | "danger";
type PanelButton = [label: string, handler: () => void, style: ButtonStyle | undefined, icon: IconName];

function createActionButton(label: string, handler: () => void, style: ButtonStyle | undefined, icon: IconName) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `llmwt-action llmwt-${style ?? "secondary"}`;
  button.append(createIcon(icon), document.createTextNode(label));
  button.onclick = handler;
  return button;
}

function showPanel(message: string, buttons: PanelButton[]) {
  document.querySelector(".llmwt-panel")?.remove();
  const panel = document.createElement("div"); panel.className = "llmwt-panel"; panel.setAttribute(ATTR, "");
  const text = document.createElement("div"); text.className = "llmwt-panel-message"; text.textContent = message; panel.append(text);
  if (buttons.length) {
    const actions = document.createElement("div"); actions.className = "llmwt-panel-actions";
    for (const [label, handler, style, icon] of buttons) actions.append(createActionButton(label, () => { handler(); panel.remove(); }, style, icon));
    panel.append(actions);
  }
  addToggle(panel);
  document.documentElement.append(panel);
  return panel;
}

function showProgressPanel(taskId: string, taskType: PageTaskType) {
  document.querySelector(".llmwt-panel")?.remove();
  const panel = document.createElement("div"); panel.className = "llmwt-panel llmwt-progress-panel"; panel.setAttribute(ATTR, "");
  const head = document.createElement("div"); head.className = "llmwt-progress-head";
  progressLabel = document.createElement("div"); progressLabel.className = "llmwt-progress-label";
  progressPercent = document.createElement("span"); progressPercent.className = "llmwt-progress-percent";
  head.append(progressLabel, progressPercent);
  const track = document.createElement("div"); track.className = "llmwt-progress-track";
  progressBar = document.createElement("div"); progressBar.className = "llmwt-progress-bar"; progressBar.setAttribute("role", "progressbar"); progressBar.setAttribute("aria-valuemin", "0"); progressBar.setAttribute("aria-valuemax", "100");
  track.append(progressBar);
  const actions = document.createElement("div"); actions.className = "llmwt-panel-actions";
  actions.append(
    createActionButton(ui.restore, () => { restoreAndCancel(); panel.remove(); }, "secondary", "restore"),
    createActionButton(ui.cancel, () => { stopDynamicMonitoring(); chrome.runtime.sendMessage({ kind: "cancelTask", taskId } satisfies RuntimeMessage); panel.remove(); }, "danger", "cancel")
  );
  if (taskType === "append") { const notice = document.createElement("div"); notice.className = "llmwt-panel-notice"; notice.textContent = ui.newContent; panel.append(notice); }
  panel.append(head, track, actions);
  addToggle(panel);
  document.documentElement.append(panel);
  progressPanel = panel;
  updateProgress();
  return panel;
}

function updateProgress() {
  if (!progressPanel?.isConnected) return;
  const label = `${ui.running}: ${progressProcessed}/${progressTotal}${progressFailed ? ` (${ui.failed}: ${progressFailed})` : ""}`;
  const percentage = progressTotal > 0 ? Math.min(100, Math.round((progressProcessed / progressTotal) * 100)) : 100;
  if (progressLabel) progressLabel.textContent = label;
  if (progressPercent) progressPercent.textContent = `${percentage}%`;
  if (progressBar) { progressBar.style.width = `${percentage}%`; progressBar.setAttribute("aria-valuenow", String(percentage)); }
}

const inheritedTranslationProperties = [
  "color", "direction", "font-family", "font-size", "font-stretch", "font-style", "font-variant", "font-weight", "letter-spacing", "line-height",
  "text-align", "text-decoration", "text-shadow", "text-transform", "white-space", "word-break", "word-spacing", "writing-mode"
] as const;

function matchSourceStyle(result: HTMLElement, source: HTMLElement) {
  const computed = getComputedStyle(source);
  for (const property of inheritedTranslationProperties) {
    const value = computed.getPropertyValue(property);
    if (value) result.style.setProperty(property, value);
  }
  result.style.setProperty("display", "block");
  result.style.setProperty("margin", "0");
  result.style.setProperty("margin-block-start", ".35em");
  result.style.setProperty("margin-inline-start", "0");
}

function applyTranslations(results: TranslationResult[]) {
  if (!checkRoute()) return;
  // Finish visibility and style reads before the first DOM write invalidates layout.
  const writes = results.map(prepareTranslation);
  for (const write of writes) write?.();
}

function prepareTranslation({ nodeId, text: translation }: TranslationResult) {
  const target = nodeMap.get(nodeId);
  if (!target || currentSource(target) !== target.source) { staleResults++; return; }
  failures.delete(nodeId);
  if (target.kind === "text") {
    const node = target.node;
    if (!node.parentNode) return;
    if (!originalText.has(node)) originalText.set(node, node.data);
    const leading = target.source.match(/^\s*/)?.[0] ?? "";
    const trailing = target.source.match(/\s*$/)?.[0] ?? "";
    const value = leading + translation.trim() + trailing;
    trackedText.set(node, value);
    return () => { node.data = value; };
  }
  const source = target.element;
  if (!source.isConnected) return;
  let result = preservedTranslations.get(source);
  if (!result?.isConnected) {
    result = document.createElement("span");
    result.setAttribute(ATTR, "translation");
    result.className = "llmwt-translation";
    matchSourceStyle(result, source);
    preservedTranslations.set(source, result);
  }
  return () => {
    result.textContent = translation;
    if (!result.isConnected) source.append(result);
  };
}

function restorePage() {
  stopDynamicMonitoring();
  originalText.forEach((original, node) => {
    if (node.data === trackedText.get(node) && !node.parentElement?.closest(excluded) && !node.parentElement?.isContentEditable) node.data = original;
  });
  failures.clear();
  lastFailure = ""; requestsUsed = 0; paused = false; collapsed = false; pageUrl = ""; session = "";
  originalText.clear();
  document.querySelectorAll(`[${ATTR}="translation"]`).forEach((element) => element.remove());
  document.querySelector(".llmwt-panel")?.remove();
  nodeMap.clear(); trackedText = new WeakMap<Text, string>(); preservedTranslations = new WeakMap<HTMLElement, HTMLElement>(); activeTaskId = null; taskInProgress = false; cumulativeTranslated = 0; firstTaskError = "";
}

function restoreAndCancel() {
  if (activeTaskId) chrome.runtime.sendMessage({ kind: "cancelTask", taskId: activeTaskId } satisfies RuntimeMessage);
  restorePage();
}

function translateSelectionFromMenu(text: string) {
  const selection = window.getSelection();
  const rect = selection?.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : new DOMRect(16, 16);
  selectionTop = rect.top; selectionPopoverX = rect.left; selectionPopoverY = rect.bottom + 10;
  if (selectionRequestId) chrome.runtime.sendMessage({ kind: "cancelSelection", requestId: selectionRequestId } satisfies RuntimeMessage);
  const requestId = requestToken(); selectionRequestId = requestId;
  showPopover(ui.translating, () => { chrome.runtime.sendMessage({ kind: "cancelSelection", requestId } satisfies RuntimeMessage); if (selectionRequestId === requestId) selectionRequestId = null; });
  chrome.runtime.sendMessage({ kind: "translateSelection", requestId, text } satisfies RuntimeMessage);
}

addStyles();

chrome.runtime.onMessage.addListener((message: RuntimeMessage) => {
  if ("uiLocale" in message) applyLocalePreference(message.uiLocale);
  if (message.kind === "preparePage") {
    restoreAndCancel(); currentMode = message.mode;
    pageUrl = location.href;
    session = requestToken();
    maxRequests = message.maxRequests;
    const scanStartedAt = performance.now();
    const nodes = collectNodes(message.mode);
    const scanMs = performance.now() - scanStartedAt;
    startDynamicMonitoring();
    showPanel(`${nodes.length} ${ui.nodes}; ${formatMessage(ui.requestLimit, { count: message.maxRequests })}. ${ui.starting}`, []);
    taskInProgress = true;
    chrome.runtime.sendMessage({ kind: "startPage", nodes, scanMs, session } satisfies RuntimeMessage);
  }
  if (message.kind === "translateSelectionFromMenu") translateSelectionFromMenu(message.text);
  if (message.kind === "selectionChunk" && message.requestId === selectionRequestId) updatePopoverText(message.text);
  if (message.kind === "selectionResult" && message.requestId === selectionRequestId) { selectionRequestId = null; showPopover(message.text); }
  if (message.kind === "selectionError" && message.requestId === selectionRequestId) { selectionRequestId = null; showPopover(errorMessage(message.error)); }
  if (message.kind === "taskError" && (!message.session || message.session === session)) {
    taskInProgress = false; stopDynamicMonitoring();
    showPanel(errorMessage(message.error), [[ui.close, () => {}, "secondary", "close"], [ui.openSettings, () => chrome.runtime.sendMessage({ kind: "openSettings" } satisfies RuntimeMessage), "primary", "settings"]]);
  }
  if (message.kind === "taskStarted") {
    if (message.session && message.session !== session) return;
    staleResults = 0;
    currentMode = message.mode;
    activeTaskId = message.taskId;
    taskInProgress = true;
    progressTotal = message.total;
    progressProcessed = progressFailed = 0;
    firstTaskError = "";
    showProgressPanel(message.taskId, message.taskType);
  }
  if (message.kind === "nodeResult" && message.taskId === activeTaskId) { applyTranslations([message]); progressProcessed += 1; updateProgress(); }
  if (message.kind === "batchResult" && message.taskId === activeTaskId) {
    applyTranslations(message.results);
    progressProcessed += message.results.length;
    updateProgress();
  }
  if (message.kind === "nodeFailed" && message.taskId === activeTaskId) {
    progressProcessed += message.count ?? 1;
    progressFailed += message.count ?? 1;
    firstTaskError ||= message.error;
    updateProgress();
  }
  if (message.kind === "taskFinished" && message.summary.taskId === activeTaskId) {
    taskInProgress = false;
    if (message.summary.performance) console.debug("[LLMWT performance]", message.summary.performance);
    showTaskSummary(message.summary);
    if (watchingDynamicContent && pendingDynamicNodes.size) scheduleDynamicTranslation();
  }
  if (message.kind === "restorePage") { selectionRequestId = null; removePopover(); restorePage(); }
});

function showTaskSummary(summary: TaskSummary) {
  if (summary.taskId !== activeTaskId) return;
  activeTaskId = null;
  cumulativeTranslated += Math.max(0, summary.succeeded - staleResults);
  requestsUsed += summary.performance?.requests ?? 0;
  for (const node of summary.failed) failures.set(node.id, node);
  for (const [id] of failures) {
    const target = nodeMap.get(id);
    if (!target || currentSource(target) !== target.source) failures.delete(id);
  }
  if (firstTaskError) lastFailure = firstTaskError;
  if (requestsUsed >= maxRequests || summary.cancelled) { stopDynamicMonitoring(); paused = true; }
  for (const id of nodeMap.keys()) if (!failures.has(id)) nodeMap.delete(id);
  for (const text of originalText.keys()) if (!text.isConnected) originalText.delete(text);
  renderSummary(summary);
}

function renderSummary(summary: TaskSummary) {
  const failed = Array.from(failures.values());
  const exhausted = requestsUsed >= maxRequests;
  const failedPreview = failed.slice(0, 3).map((node) => node.text.trim().slice(0, 40)).join(" · ");
  let message = formatMessage(failed.length ? ui.partialCompletion : ui.completion, { count: cumulativeTranslated, failed: failed.length });
  if (paused) message = `${ui.stopped} · ${cumulativeTranslated}`;
  if (summary.cancelled) message = `${ui.cancelled} · ${summary.succeeded}/${summary.total}`;
  const actions: PanelButton[] = [[ui.restore, restorePage, "secondary", "restore"]];
  if (!paused) actions.push([ui.stopWatching, () => { stopDynamicMonitoring(); paused = true; renderSummary(summary); }, "secondary", "cancel"]);
  if (failed.length && !exhausted) actions.push([ui.retry, () => {
    if (!checkRoute()) return;
    const nodes = failed.filter(({ id }) => {
      const target = nodeMap.get(id);
      return target && currentSource(target) === target.source;
    });
    failures.clear();
    for (const node of nodes) failures.set(node.id, node);
    if (!nodes.length) { renderSummary(summary); return; }
    taskInProgress = true;
    chrome.runtime.sendMessage({ kind: "retryNodes", nodes, session, remaining: maxRequests - requestsUsed } satisfies RuntimeMessage);
  }, "primary", "retry"]);
  const panel = showPanel(`${message}${failedPreview ? ` ${ui.failed}: ${failedPreview}` : ""}`, actions);
  const usage = document.createElement("div");
  usage.className = "llmwt-usage"; usage.textContent = `${ui.requests} · ${requestsUsed} / ${maxRequests}`;
  panel.querySelector(".llmwt-panel-message")!.after(usage);
  if (exhausted || failed.length && lastFailure) {
    const error = document.createElement("div");
    error.className = "llmwt-panel-error"; error.setAttribute("role", "alert");
    error.textContent = exhausted ? ui.exhausted : errorMessage(lastFailure);
    usage.after(error);
  }
}
