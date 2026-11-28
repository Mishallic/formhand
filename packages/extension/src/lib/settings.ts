import type { Clip, ClipKind, RememberedAnswer, SeedEntry } from '@formhand/core';
import { browser } from 'wxt/browser';
import { PROVIDERS, type ProviderId } from './ai/providers';

export interface ProviderSettings {
  apiKey: string;
  model: string;
  baseUrl: string;
}

export interface Settings {
  provider: ProviderId;
  /** Per-provider overrides; missing values fall back to the preset. */
  providers: Partial<Record<ProviderId, Partial<ProviderSettings>>>;
  /** `ports` overrides the helper's default ports; only tests and unusual setups need it. */
  bridge: { enabled: boolean; pairingCode: string; ports?: number[] };
  /** Whether answers you approve are kept for later forms. */
  memory: { enabled: boolean };
  /** The Clip tab: whether images are copied too (off: clips stay small). */
  clip: { images: boolean };
}

export interface Profile {
  id: string;
  name: string;
  text: string;
}

export const DEFAULT_SETTINGS: Settings = {
  provider: 'anthropic',
  providers: {},
  bridge: { enabled: false, pairingCode: '' },
  memory: { enabled: true },
  clip: { images: false },
};

const KEYS = { settings: 'settings', profiles: 'profiles', activeProfile: 'activeProfile', draft: 'draft', memory: 'memory', seeds: 'seeds', clips: 'clips', clipTargets: 'clipTargets' } as const;

export async function loadSettings(): Promise<Settings> {
  const stored = (await browser.storage.local.get(KEYS.settings))[KEYS.settings] as Partial<Settings> | undefined;
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    providers: { ...stored?.providers },
    bridge: { ...DEFAULT_SETTINGS.bridge, ...stored?.bridge },
    memory: { ...DEFAULT_SETTINGS.memory, ...stored?.memory },
    clip: { ...DEFAULT_SETTINGS.clip, ...stored?.clip },
  };
}

export async function saveSettings(settings: Settings): Promise<void> {
  await browser.storage.local.set({ [KEYS.settings]: settings });
}

/** The settings to call `id` with: the user's values over the preset's defaults. */
export function providerConfig(settings: Settings, id: ProviderId = settings.provider): ProviderSettings & { id: ProviderId } {
  const preset = PROVIDERS[id];
  const own = settings.providers[id] ?? {};
  return {
    id,
    apiKey: own.apiKey?.trim() ?? '',
    model: own.model?.trim() || preset.defaultModel,
    baseUrl: (own.baseUrl?.trim() || preset.baseUrl).replace(/\/+$/, ''),
  };
}

/** Why the current provider can't be used yet, or undefined when it can. */
export function providerProblem(settings: Settings): string | undefined {
  const preset = PROVIDERS[settings.provider];
  const config = providerConfig(settings);
  if (preset.needsKey && !config.apiKey) return `Add your ${preset.label} API key in Settings.`;
  if (!config.baseUrl) return 'Set the server address in Settings.';
  if (!config.model) return 'Pick a model in Settings.';
  return undefined;
}

export async function loadProfiles(): Promise<{ profiles: Profile[]; activeId?: string }> {
  const got = await browser.storage.local.get([KEYS.profiles, KEYS.activeProfile]);
  return { profiles: (got[KEYS.profiles] as Profile[] | undefined) ?? [], activeId: got[KEYS.activeProfile] as string | undefined };
}

export async function saveProfiles(profiles: Profile[], activeId?: string): Promise<void> {
  await browser.storage.local.set({ [KEYS.profiles]: profiles });
  if (activeId) await browser.storage.local.set({ [KEYS.activeProfile]: activeId });
  else await browser.storage.local.remove(KEYS.activeProfile);
}

/** Unsaved text in the Fill box, kept so closing the panel doesn't lose it. */
export async function loadDraft(): Promise<string> {
  return ((await browser.storage.local.get(KEYS.draft))[KEYS.draft] as string | undefined) ?? '';
}

export async function saveDraft(text: string): Promise<void> {
  await browser.storage.local.set({ [KEYS.draft]: text });
}

/** Answers kept from earlier fills, newest first. */
export async function loadMemory(): Promise<RememberedAnswer[]> {
  return ((await browser.storage.local.get(KEYS.memory))[KEYS.memory] as RememberedAnswer[] | undefined) ?? [];
}

export async function saveMemory(memory: RememberedAnswer[]): Promise<void> {
  await browser.storage.local.set({ [KEYS.memory]: memory });
}

export function onMemoryChanged(listener: (memory: RememberedAnswer[]) => void): () => void {
  const handler = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area === 'local' && KEYS.memory in changes) listener((changes[KEYS.memory]!.newValue as RememberedAnswer[] | undefined) ?? []);
  };
  browser.storage.onChanged.addListener(handler);
  return () => browser.storage.onChanged.removeListener(handler);
}

export function onSettingsChanged(listener: (settings: Settings) => void): () => void {
  const handler = (changes: Record<string, unknown>, area: string) => {
    if (area === 'local' && KEYS.settings in changes) void loadSettings().then(listener);
  };
  browser.storage.onChanged.addListener(handler);
  return () => browser.storage.onChanged.removeListener(handler);
}

/** A seed entry that was filled into a page, kept so the test account can be used again. */
export interface SeedRecord extends SeedEntry {
  site: string;
  at: string;
}

export const SEED_HISTORY_LIMIT = 30;

/** Seed entries filled so far, newest first. */
export async function loadSeeds(): Promise<SeedRecord[]> {
  return ((await browser.storage.local.get(KEYS.seeds))[KEYS.seeds] as SeedRecord[] | undefined) ?? [];
}

export async function saveSeeds(seeds: SeedRecord[]): Promise<void> {
  await browser.storage.local.set({ [KEYS.seeds]: seeds.slice(0, SEED_HISTORY_LIMIT) });
}

/** Clips kept from pages, newest first. */
export async function loadClips(): Promise<Clip[]> {
  return ((await browser.storage.local.get(KEYS.clips))[KEYS.clips] as Clip[] | undefined) ?? [];
}

export async function saveClips(clips: Clip[]): Promise<void> {
  await browser.storage.local.set({ [KEYS.clips]: clips });
}

export function onClipsChanged(listener: (clips: Clip[]) => void): () => void {
  const handler = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area === 'local' && KEYS.clips in changes) listener((changes[KEYS.clips]!.newValue as Clip[] | undefined) ?? []);
  };
  browser.storage.onChanged.addListener(handler);
  return () => browser.storage.onChanged.removeListener(handler);
}

/** What the person last typed in the Clip tab on a site, so it is there next time. */
export interface ClipTargetMemory {
  kind: ClipKind;
  value: string;
}

export const CLIP_TARGET_SITES_LIMIT = 50;

export async function loadClipTarget(site: string): Promise<ClipTargetMemory | undefined> {
  const all = ((await browser.storage.local.get(KEYS.clipTargets))[KEYS.clipTargets] as Record<string, ClipTargetMemory> | undefined) ?? {};
  return all[site];
}

export async function saveClipTarget(site: string, target: ClipTargetMemory): Promise<void> {
  if (!site) return;
  const all = ((await browser.storage.local.get(KEYS.clipTargets))[KEYS.clipTargets] as Record<string, ClipTargetMemory> | undefined) ?? {};
  delete all[site];
  // Newest last; the oldest sites drop off past the limit.
  const entries = [...Object.entries(all), [site, target] as const].slice(-CLIP_TARGET_SITES_LIMIT);
  await browser.storage.local.set({ [KEYS.clipTargets]: Object.fromEntries(entries) });
}
