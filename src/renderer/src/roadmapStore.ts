// Roadmaps on this device, and the work of having the local Claude write them. The plan is saved after its outline and
// again after each phase, so a failure or a closed window loses at most the phase being written; "Plan this phase" retries.
import { useSyncExternalStore } from 'react';
import { lang, promptLanguageLine } from '../../shared/i18n';
import {
  buildRoadmap, outlinePrompt, parseOutline, parsePhaseDays, phasePrompt, restoreRoadmaps, ROADMAPS_STORAGE_KEY, serializeRoadmaps, withPhaseDays,
  type Parsed, type Roadmap, type RoadmapInput,
} from '../../shared/roadmap';
import { bridge } from './platform';

let roadmaps: Roadmap[] = (() => { try { return restoreRoadmaps(localStorage.getItem(ROADMAPS_STORAGE_KEY)); } catch { return []; } })();
const listeners = new Set<() => void>();
const emit = (): void => listeners.forEach((l) => l());
const subscribe = (l: () => void): (() => void) => { listeners.add(l); return () => listeners.delete(l); };

// Which roadmap is open: null is the list of all roadmaps. Kept here so the sidebar can send you back to the list.
let openId: string | null = null;
const openListeners = new Set<() => void>();
export const openRoadmap = (id: string | null): void => { if (id !== openId) { openId = id; openListeners.forEach((l) => l()); } };
export const useOpenRoadmap = (): string | null => useSyncExternalStore((l) => (openListeners.add(l), () => openListeners.delete(l)), () => openId);

/** Saves and shows a new list of roadmaps. */
export function setRoadmaps(next: Roadmap[]): void {
  roadmaps = next;
  try { localStorage.setItem(ROADMAPS_STORAGE_KEY, serializeRoadmaps(next)); } catch { /* storage full or blocked: the session still has them */ }
  emit();
}
export const getRoadmaps = (): Roadmap[] => roadmaps;
export const useRoadmaps = (): Roadmap[] => useSyncExternalStore(subscribe, getRoadmaps);
export const updateRoadmap = (id: string, fn: (r: Roadmap) => Roadmap): void => setRoadmaps(roadmaps.map((r) => (r.id === id ? fn(r) : r)));
export const removeRoadmap = (id: string): void => setRoadmaps(roadmaps.filter((r) => r.id !== id));

/** Which phase of which roadmap the agent is writing now, and the last phase that failed with why. Lives outside React so leaving the page doesn't stop it. */
export interface Work { writing: string | null; failed: { phase: string; error: string } | null }
const idle: Work = { writing: null, failed: null };
let work = new Map<string, Work>();
const workListeners = new Set<() => void>();
const setWork = (id: string, w: Work): void => { work = new Map(work).set(id, w); workListeners.forEach((l) => l()); };
const subscribeWork = (l: () => void): (() => void) => { workListeners.add(l); return () => workListeners.delete(l); };
export const useWork = (id: string): Work => useSyncExternalStore(subscribeWork, () => work.get(id) ?? idle);

const ask = async (prompt: string): Promise<Parsed<string>> => {
  const r = await bridge.runLocalAgent({ agent: 'claude', model: 'default', prompt });
  return r.ok ? { ok: true, value: r.text } : { ok: false, error: r.error };
};

const newId = (): string => (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);

/** The roadmap being outlined now (the first step, before it has a page), or why the last one failed. */
export interface Building { busy: boolean; topic: string; error: string | null }
const noBuild: Building = { busy: false, topic: '', error: null };
let building = noBuild;
const buildListeners = new Set<() => void>();
const setBuilding = (b: Building): void => { building = b; buildListeners.forEach((l) => l()); };
export const useBuilding = (): Building => useSyncExternalStore((l) => (buildListeners.add(l), () => buildListeners.delete(l)), () => building);
export const clearBuildError = (): void => { if (building.error) setBuilding(noBuild); };

/** Asks Claude for the outline, saves the roadmap with its phases unplanned, then has Claude write each phase. Returns the new roadmap's id. */
export async function startRoadmap(input: RoadmapInput): Promise<string | null> {
  if (building.busy) return null;
  setBuilding({ busy: true, topic: input.topic, error: null });
  const said = await ask(outlinePrompt(input, promptLanguageLine(lang())));
  const outline = said.ok ? parseOutline(said.value, input.weeks * 7) : said;
  if (!outline.ok) { setBuilding({ busy: false, topic: input.topic, error: outline.error }); return null; }
  const r = buildRoadmap(input, outline.value, newId(), Date.now());
  setRoadmaps([r, ...roadmaps]);
  setBuilding(noBuild);
  void planAll(r.id);
  return r.id;
}

/** Has Claude write the days of one phase. */
export async function planPhase(id: string, phaseId: string): Promise<boolean> {
  const r = roadmaps.find((x) => x.id === id), phase = r?.phases.find((p) => p.id === phaseId);
  if (!r || !phase || work.get(id)?.writing) return false;
  setWork(id, { writing: phaseId, failed: null });
  const said = await ask(phasePrompt(r, phase, promptLanguageLine(lang())));
  const days = said.ok ? parsePhaseDays(said.value, phase) : said;
  if (!days.ok) { setWork(id, { writing: null, failed: { phase: phaseId, error: days.error } }); return false; }
  // Ticks made while Claude was writing belong to the roadmap as it is now, so only this phase's days are put in.
  updateRoadmap(id, (cur) => withPhaseDays(cur, phaseId, days.value));
  setWork(id, idle);
  return true;
}

/** Plans every phase still empty, in order, stopping at the first that fails. */
export async function planAll(id: string): Promise<void> {
  for (const phase of roadmaps.find((r) => r.id === id)?.phases ?? []) {
    if (!roadmaps.some((r) => r.id === id)) return;
    if (roadmaps.find((r) => r.id === id)?.phases.find((p) => p.id === phase.id)?.days.length) continue;
    if (!(await planPhase(id, phase.id))) return;
  }
}
