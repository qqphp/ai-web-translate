import type { Profile, Settings } from "./types";

const KEY = "settings";
export const emptySettings: Settings = { profiles: [], activeProfileId: null };

const readStorage = () => chrome.storage.local.get([KEY, "uiLocale", "translationHistory"]);

function parseSettings(data: Awaited<ReturnType<typeof readStorage>>): Settings {
  const stored = data[KEY] as Settings | undefined;
  const settings = stored && Array.isArray(stored.profiles) ? stored : emptySettings;
  return {
    ...settings,
    uiLocale: data.uiLocale ?? settings.uiLocale ?? "auto",
    translationHistory: data.translationHistory ?? settings.translationHistory ?? []
  };
}

export async function getSettings(): Promise<Settings> {
  return parseSettings(await readStorage());
}

export async function getActiveProfile(): Promise<Profile | null> {
  const data = await chrome.storage.local.get(KEY);
  const settings = data[KEY] as Settings | undefined;
  return settings?.profiles?.find((profile) => profile.id === settings.activeProfileId) ?? null;
}

// All option tabs share the extension origin. Serialize read/modify/write across tabs.
export async function updateSettings(change: (current: Settings) => Settings): Promise<Settings> {
  return navigator.locks.request("translation-settings", async () => {
    const data = await readStorage();
    const current = parseSettings(data);
    const legacy = data[KEY]?.uiLocale !== undefined || data[KEY]?.translationHistory !== undefined;
    const next = change(current);
    const patch: Record<string, unknown> = {};
    if (legacy || next.profiles !== current.profiles || next.activeProfileId !== current.activeProfileId) {
      patch[KEY] = { profiles: next.profiles, activeProfileId: next.activeProfileId };
    }
    if (legacy || next.uiLocale !== current.uiLocale) patch.uiLocale = next.uiLocale;
    if (legacy || next.translationHistory !== current.translationHistory) patch.translationHistory = next.translationHistory;
    if (Object.keys(patch).length) await chrome.storage.local.set(patch);
    return next;
  });
}

export function validateBaseUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.username || url.password) return "Base URL must not contain embedded credentials.";
    if (url.search || url.hash) return "Base URL must not contain a query string or fragment.";
    if (url.protocol === "https:") return null;
    if (url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]")) return null;
    return "Base URL must use HTTPS (HTTP is only allowed for localhost).";
  } catch { return "Base URL must be a valid absolute URL."; }
}

export function profileLabel(profile: Profile): string {
  return `${profile.name} · ${profile.model} · ${profile.sourceLanguage} → ${profile.targetLanguage}`;
}
