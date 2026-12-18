/**
 * Configurações da extensão (chrome.storage.local).
 * As chaves de API NÃO ficam aqui: veja secrets.js.
 */
import { PROVIDERS } from './providers/index.js';

export const STORAGE_KEYS = {
  settings: 'saa:settings',
  secrets: 'saa:secrets',
  history: 'saa:history',
  sessionKey: 'saa:sessionKey',
  pendingAction: 'saa:pendingAction',
};

function defaultProviders() {
  const out = {};
  for (const [id, p] of Object.entries(PROVIDERS)) {
    out[id] = { model: p.defaultModel, baseUrl: id === 'ollama' ? p.defaultBaseUrl : '' };
  }
  return out;
}

export const DEFAULT_SETTINGS = Object.freeze({
  version: 1,
  activeProvider: 'gemini',
  providers: defaultProviders(),
  mode: 'quick',
  theme: 'system',
  maxTokens: 4096,
  temperature: null,
  maxPageChars: 15000,
  redactPII: true,
  saveHistory: true,
  historyLimit: 500,
  course: '',
  freeTier: { gemini: true },
  priceOverrides: {},
  /** Provedor reserva usado quando o principal falha ('' = nenhum). */
  fallbackProvider: '',
  /** Provedor da "segunda opinião" ('' = automático: outro provedor com chave). */
  secondOpinionProvider: '',
  /** Pede segunda opinião automaticamente quando a confiança for baixa. */
  autoSecondOpinion: false,
  /** Reaproveita respostas do histórico para a mesma questão e o mesmo modo. */
  reuseHistory: true,
});

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

/** Mescla as configurações salvas com os padrões (tolerante a versões antigas). */
export function mergeSettings(stored) {
  const base = clone(DEFAULT_SETTINGS);
  const s = stored && typeof stored === 'object' ? stored : {};
  const out = { ...base, ...s };
  out.providers = { ...base.providers };
  for (const id of Object.keys(base.providers)) {
    out.providers[id] = { ...base.providers[id], ...((s.providers || {})[id] || {}) };
  }
  out.freeTier = { ...base.freeTier, ...(s.freeTier || {}) };
  out.priceOverrides = { ...(s.priceOverrides || {}) };
  if (!PROVIDERS[out.activeProvider]) out.activeProvider = base.activeProvider;
  if (!['quick', 'detailed', 'learning'].includes(out.mode)) out.mode = base.mode;
  if (!['system', 'light', 'dark'].includes(out.theme)) out.theme = base.theme;
  if (out.fallbackProvider && !PROVIDERS[out.fallbackProvider]) out.fallbackProvider = '';
  if (out.secondOpinionProvider && !PROVIDERS[out.secondOpinionProvider]) out.secondOpinionProvider = '';
  out.autoSecondOpinion = !!out.autoSecondOpinion;
  out.reuseHistory = out.reuseHistory !== false;
  out.maxTokens = clampInt(out.maxTokens, 256, 32000, base.maxTokens);
  out.maxPageChars = clampInt(out.maxPageChars, 2000, 100000, base.maxPageChars);
  out.historyLimit = clampInt(out.historyLimit, 10, 5000, base.historyLimit);
  out.temperature = out.temperature === '' || out.temperature == null || Number.isNaN(Number(out.temperature))
    ? null
    : Math.min(2, Math.max(0, Number(out.temperature)));
  return out;
}

function clampInt(v, min, max, fallback) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** @param {chrome.storage.StorageArea} area */
export function createSettingsStore(area) {
  const KEY = STORAGE_KEYS.settings;
  async function load() {
    const r = await area.get(KEY);
    return mergeSettings(r[KEY]);
  }
  async function save(patch) {
    const current = await load();
    const next = mergeSettings({
      ...current,
      ...patch,
      providers: { ...current.providers, ...(patch.providers || {}) },
    });
    await area.set({ [KEY]: next });
    return next;
  }
  async function updateProvider(id, patch) {
    const current = await load();
    return save({ providers: { [id]: { ...current.providers[id], ...patch } } });
  }
  async function reset() {
    await area.set({ [KEY]: clone(DEFAULT_SETTINGS) });
    return mergeSettings(null);
  }
  return { load, save, updateProvider, reset };
}
