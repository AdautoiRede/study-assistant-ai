/**
 * Registro de provedores de IA.
 *
 * Cada provedor implementa a mesma interface:
 *   buildRequest(cfg, req)  -> { url, init }       (puro, testável sem rede)
 *   parseResponse(json)     -> { text, usage, model, truncated, costUSD? }
 *   modelsRequest(cfg)      -> { url, init }
 *   parseModels(json)       -> string[]
 *
 * Para adicionar um novo provedor, crie um módulo com essa interface e
 * registre-o em PROVIDERS. Nenhuma outra parte da extensão precisa mudar.
 */
import anthropic from './anthropic.js';
import gemini from './gemini.js';
import ollama from './ollama.js';
import { createOpenAICompatible } from './openai-compatible.js';
import { ProviderError, requestJSON } from './http.js';

const openai = createOpenAICompatible({
  id: 'openai',
  label: 'OpenAI',
  defaultBaseUrl: 'https://api.openai.com/v1',
  defaultModel: 'gpt-5.4-mini',
  suggestedModels: ['gpt-5.4-mini', 'gpt-5.4-nano', 'gpt-5-mini', 'gpt-5-nano'],
  tokenParam: 'max_completion_tokens',
  jsonMode: true,
  keyUrl: 'https://platform.openai.com/api-keys',
  keyPlaceholder: 'sk-...',
  modelFilter: (id) => /^(gpt|o\d|chatgpt)/i.test(id) &&
    !/(audio|realtime|tts|transcribe|image|embedding|search|moderation|dall-e|whisper)/i.test(id),
});

const openrouter = createOpenAICompatible({
  id: 'openrouter',
  label: 'OpenRouter',
  defaultBaseUrl: 'https://openrouter.ai/api/v1',
  defaultModel: 'openai/gpt-5.4-mini',
  suggestedModels: ['openai/gpt-5.4-mini', 'anthropic/claude-haiku-5.5', 'google/gemini-3.5-flash-lite'],
  tokenParam: 'max_tokens',
  jsonMode: false, // nem todos os modelos roteados aceitam response_format
  extraHeaders: { 'HTTP-Referer': 'https://github.com/study-assistant-ai', 'X-Title': 'Study Assistant AI' },
  extraBody: { usage: { include: true } },
  keyUrl: 'https://openrouter.ai/settings/keys',
  keyPlaceholder: 'sk-or-...',
});

export const PROVIDERS = { gemini, anthropic, openai, openrouter, ollama };
export const PROVIDER_IDS = Object.keys(PROVIDERS);

export function getProvider(id) {
  const p = PROVIDERS[id];
  if (!p) throw new ProviderError(`Provedor desconhecido: ${id}`, { code: 'unknown_provider' });
  return p;
}

function validate(cfg, p) {
  if (p.needsKey && !cfg.apiKey) {
    throw new ProviderError(`Configure a chave de API do ${p.label} nas Opções da extensão.`, {
      code: 'no_key',
      provider: p.id,
    });
  }
  if (!cfg.model) {
    throw new ProviderError(`Informe o modelo a ser usado no ${p.label}.`, { code: 'no_model', provider: p.id });
  }
}

/** Erros temporários que valem uma nova tentativa (limite de uso, sobrecarga, falha do servidor). */
export const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504, 529]);
/** Espera máxima aceitável antes de repetir; acima disso é melhor trocar de provedor. */
export const MAX_RETRY_WAIT_MS = 30000;

export function isRetryable(err, providerId) {
  if (!(err instanceof ProviderError)) return false;
  if (err.retryAfterMs != null && err.retryAfterMs > MAX_RETRY_WAIT_MS) return false;
  if (RETRYABLE_STATUS.has(err.status)) return true;
  // Falha de rede no Ollama quase sempre significa "serviço desligado": repetir não adianta
  return err.code === 'network' && providerId !== 'ollama';
}

function abortableSleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ProviderError('Análise cancelada.', { code: 'aborted' }));
      return;
    }
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new ProviderError('Análise cancelada.', { code: 'aborted' }));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Envia uma conversa ao provedor e retorna o texto gerado. Erros temporários
 * (429, 5xx) são repetidos automaticamente com espera exponencial, respeitando
 * o tempo sugerido pelo servidor (Retry-After).
 * @param {{provider:string, model:string, apiKey?:string, baseUrl?:string, maxTokens?:number, temperature?:number|null}} cfg
 * @param {{system:string, messages:{role:'user'|'assistant', content:string}[], images?:{mediaType:string,data:string}[], json?:boolean}} req
 * @param {{signal?:AbortSignal, fetchImpl?:typeof fetch, timeoutMs?:number, retries?:number, retryBaseMs?:number,
 *          onRetry?:(info:{attempt:number, delayMs:number, error:Error})=>void, sleep?:(ms:number, signal?:AbortSignal)=>Promise<void>}} [opts]
 */
export async function complete(cfg, req, opts = {}) {
  const { retries = 2, retryBaseMs = 1500, onRetry, sleep = abortableSleep, ...rest } = opts;
  for (let attempt = 0; ; attempt++) {
    try {
      return await completeOnce(cfg, req, rest);
    } catch (err) {
      if (attempt >= retries || rest.signal?.aborted || !isRetryable(err, cfg.provider)) throw err;
      const delayMs = Math.min(MAX_RETRY_WAIT_MS, err.retryAfterMs ?? retryBaseMs * 2 ** attempt);
      if (onRetry) onRetry({ attempt: attempt + 1, delayMs, error: err });
      await sleep(delayMs, rest.signal);
    }
  }
}

async function completeOnce(cfg, req, opts) {
  const p = getProvider(cfg.provider);
  validate(cfg, p);
  const { url, init } = p.buildRequest(cfg, req);
  const data = await requestJSON(url, init, {
    ...opts,
    provider: p.id,
    providerLabel: p.label,
  });
  const out = p.parseResponse(data);
  if (out.blocked) throw new ProviderError(out.blocked, { code: 'blocked', provider: p.id });
  if (!out.text || !out.text.trim()) {
    throw new ProviderError(
      out.truncated
        ? 'O modelo atingiu o limite de tokens antes de responder. Aumente "Máx. tokens de saída" nas Opções.'
        : 'O modelo retornou uma resposta vazia. Tente novamente ou escolha outro modelo.',
      { code: 'empty', provider: p.id },
    );
  }
  return { ...out, provider: p.id, model: out.model || cfg.model };
}

/** Lista os modelos disponíveis para a chave configurada. */
export async function listModels(cfg, opts = {}) {
  const p = getProvider(cfg.provider);
  if (p.needsKey && !cfg.apiKey) {
    throw new ProviderError(`Configure a chave de API do ${p.label} para listar os modelos.`, { code: 'no_key' });
  }
  const { url, init } = p.modelsRequest(cfg);
  const data = await requestJSON(url, init, { timeoutMs: 20000, ...opts, provider: p.id, providerLabel: p.label });
  return p.parseModels(data);
}

export { ProviderError };
