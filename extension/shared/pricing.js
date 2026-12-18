/**
 * Estimativa de custo das chamadas de IA.
 *
 * Preços em US$ por 1 milhão de tokens, levantados em dezembro de 2026 a partir
 * das páginas de preços dos provedores e de agregadores. Os preços mudam com
 * frequência: CONFIRME os valores oficiais e ajuste-os nas Opções
 * ("Preços personalizados") quando necessário.
 */

export const PRICE_TABLE_DATE = '2026-12';

export const DEFAULT_PRICES = {
  // Anthropic — Haiku 5.5 é cobrado 5x acima de 100 mil tokens de entrada por requisição
  'claude-haiku-5-5': { input: 0.10, output: 0.50, longContext: { threshold: 100000, multiplier: 5 } },
  'claude-sonnet-5-5': { input: 2.00, output: 10.00 },
  // OpenAI
  'gpt-5.4-mini': { input: 0.75, output: 4.50 },
  'gpt-5.4-nano': { input: 0.20, output: 1.25 },
  'gpt-5-mini': { input: 0.25, output: 2.00 },
  'gpt-5-nano': { input: 0.05, output: 0.40 },
};

/** Remove prefixos de roteadores (ex.: "openai/") e de API ("models/"). */
export function normalizeModelId(model) {
  return String(model || '').trim().toLowerCase()
    .replace(/^models\//, '')
    .replace(/^[a-z0-9_.-]+\//, '')
    .replace(/\.(?=\d)/g, (m, offset, s) => (/claude/.test(s) ? '-' : m)); // claude-haiku-5.5 -> claude-haiku-5-5
}

function validPrice(p) {
  return p && Number.isFinite(Number(p.input)) && Number.isFinite(Number(p.output));
}

/** Converte o objeto de preços personalizados das Opções, descartando entradas inválidas. */
export function normalizeOverrides(overrides) {
  const out = {};
  for (const [k, v] of Object.entries(overrides || {})) {
    if (validPrice(v)) out[normalizeModelId(k)] = { input: Number(v.input), output: Number(v.output) };
  }
  return out;
}

/** Encontra o preço de um modelo (exato ou pelo prefixo, ex.: snapshots com data). */
export function findPrice(model, overrides = {}) {
  const table = { ...DEFAULT_PRICES, ...normalizeOverrides(overrides) };
  const id = normalizeModelId(model);
  if (!id) return null;
  if (table[id]) return table[id];
  let best = null;
  for (const key of Object.keys(table)) {
    if (id.startsWith(`${key}-`) && (!best || key.length > best.length)) best = key;
  }
  return best ? table[best] : null;
}

/**
 * @param {{provider:string, model:string, usage:{inputTokens:number, outputTokens:number}, overrides?:object, freeTier?:Record<string,boolean>}} p
 * @returns {{usd:number, label:string|null}|null}
 */
export function estimateCost({ provider, model, usage, overrides, freeTier }) {
  if (!usage) return null;
  if (provider === 'ollama') return { usd: 0, label: 'local (gratuito)' };
  if (freeTier && freeTier[provider]) return { usd: 0, label: 'plano gratuito' };
  if (/:free$/i.test(String(model || ''))) return { usd: 0, label: 'modelo gratuito' };
  const price = findPrice(model, overrides);
  if (!price) return null;
  let mult = 1;
  if (price.longContext && (usage.inputTokens || 0) > price.longContext.threshold) mult = price.longContext.multiplier;
  const usd = (((usage.inputTokens || 0) * price.input) + ((usage.outputTokens || 0) * price.output)) * mult / 1e6;
  return { usd, label: null };
}

export function formatUSD(usd) {
  if (usd == null || Number.isNaN(usd)) return 'n/d';
  if (usd === 0) return 'US$ 0,00';
  if (usd < 0.0001) return '< US$ 0,0001';
  const digits = usd < 1 ? 4 : 2;
  return `US$ ${usd.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** Estimativa grosseira de tokens (~4 caracteres por token). */
export function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 4);
}
