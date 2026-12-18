/**
 * Orquestração de uma análise: prompt -> provedor -> interpretação -> custo.
 * Independente da interface (testável com um fetch simulado).
 *
 * Resiliência:
 *  - erros temporários são repetidos automaticamente em providers/index.js;
 *  - se o provedor principal falhar mesmo assim, um provedor reserva
 *    (fallbackConfig) é usado, quando configurado.
 */
import { buildAnalysisPrompt, buildFollowUpSystem, wrapFollowUpQuestion } from './prompts.js';
import { complete } from './providers/index.js';
import { parseAnalysis } from './response-parser.js';
import { estimateCost } from './pricing.js';

function costOf(config, res, pricing = {}) {
  if (typeof res.costUSD === 'number') return { usd: res.costUSD, label: 'informado pelo provedor' };
  return estimateCost({
    provider: config.provider,
    model: res.model || config.model,
    usage: res.usage,
    overrides: pricing.overrides,
    freeTier: pricing.freeTier,
  });
}

/** Erros em que vale tentar outro provedor (não faz sentido após o usuário cancelar). */
export function shouldFallback(err) {
  return !!err && err.code !== 'aborted';
}

/**
 * Chama o provedor principal e, se falhar, o reserva.
 * @returns {Promise<{res:object, config:object, fallback:null|{from:string, to:string, reason:string}}>}
 */
export async function completeWithFallback({ config, fallbackConfig, request, signal, fetchImpl, onRetry, onFallback, sleep }) {
  const opts = { signal, fetchImpl, onRetry, sleep };
  try {
    return { res: await complete(config, request, opts), config, fallback: null };
  } catch (err) {
    if (!fallbackConfig || fallbackConfig.provider === config.provider || !shouldFallback(err)) throw err;
    const fallback = { from: config.provider, to: fallbackConfig.provider, reason: err.message };
    if (onFallback) onFallback(fallback);
    return { res: await complete(fallbackConfig, request, opts), config: fallbackConfig, fallback };
  }
}

/**
 * @param {object} p
 * @param {object} p.config  {provider, model, apiKey, baseUrl, maxTokens, temperature}
 * @param {object} [p.fallbackConfig]  provedor reserva (mesmo formato)
 * @param {object} p.input   dados extraídos (kind, questions, pageText, selection, areaText, title, host, course)
 * @param {string} p.mode    quick | detailed | learning
 * @param {{mediaType:string, data:string}} [p.image]
 * @param {AbortSignal} [p.signal]
 * @param {typeof fetch} [p.fetchImpl]
 * @param {{overrides?:object, freeTier?:object}} [p.pricing]
 * @param {Function} [p.onRetry]
 * @param {Function} [p.onFallback]
 */
export async function runAnalysis({ config, fallbackConfig, input, mode, image, images, signal, fetchImpl, pricing, onRetry, onFallback, sleep }) {
  // image = captura de tela; images = imagens da própria questão (baixadas da página)
  const attached = (images || []).filter(Boolean);
  const prompt = buildAnalysisPrompt({ ...input, mode, hasImage: !!image, attachedImages: attached.length });
  const started = Date.now();
  const { res, config: used, fallback } = await completeWithFallback({
    config,
    fallbackConfig,
    request: {
      system: prompt.system,
      messages: [{ role: 'user', content: prompt.user }],
      images: (image ? [image] : []).concat(attached),
      json: true,
    },
    signal,
    fetchImpl,
    onRetry,
    onFallback,
    sleep,
  });
  return {
    prompt,
    mode: prompt.mode,
    parsed: parseAnalysis(res.text),
    raw: res.text,
    usage: res.usage,
    cost: costOf(used, res, pricing),
    model: res.model,
    provider: res.provider,
    truncated: !!res.truncated,
    fallback,
    durationMs: Date.now() - started,
  };
}

/** Mantém a análise original e as últimas trocas para controlar o custo. */
export function trimConversation(conversation, keepRecent = 6) {
  if (conversation.length <= 2 + keepRecent) return conversation.slice();
  return conversation.slice(0, 2).concat(conversation.slice(-keepRecent));
}

/**
 * Pergunta complementar sobre a última análise (resposta em Markdown).
 * @param {object} p
 * @param {{role:string, content:string}[]} p.conversation  [prompt original, resposta original, ...]
 * @param {string} p.question
 */
export async function runFollowUp({ config, fallbackConfig, conversation, question, signal, fetchImpl, pricing, onRetry, onFallback, sleep }) {
  const userMessage = wrapFollowUpQuestion(question);
  const messages = trimConversation(conversation).concat([{ role: 'user', content: userMessage }]);
  const started = Date.now();
  const { res, config: used, fallback } = await completeWithFallback({
    config,
    fallbackConfig,
    request: { system: buildFollowUpSystem(), messages, json: false },
    signal,
    fetchImpl,
    onRetry,
    onFallback,
    sleep,
  });
  return {
    userMessage,
    text: res.text,
    usage: res.usage,
    cost: costOf(used, res, pricing),
    model: res.model,
    provider: res.provider,
    truncated: !!res.truncated,
    fallback,
    durationMs: Date.now() - started,
  };
}
