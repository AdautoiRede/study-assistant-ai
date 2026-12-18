/**
 * Utilitários HTTP compartilhados pelos provedores de IA.
 * Converte erros de rede/HTTP em mensagens claras em português.
 */

export class ProviderError extends Error {
  /**
   * @param {string} message
   * @param {{status?:number, provider?:string, code?:string, detail?:string}} [info]
   */
  constructor(message, info = {}) {
    super(message);
    this.name = 'ProviderError';
    this.status = info.status ?? null;
    this.provider = info.provider ?? null;
    this.code = info.code ?? null;
    this.detail = info.detail ?? null;
    this.retryAfterMs = info.retryAfterMs ?? null;
  }
}

/**
 * Tempo de espera sugerido pelo servidor: cabeçalho Retry-After (segundos ou data)
 * ou o campo retryDelay do Google ("37s").
 */
export function parseRetryAfter(headerValue, data) {
  if (headerValue) {
    const secs = Number(headerValue);
    if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
    const date = Date.parse(headerValue);
    if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  }
  const details = data?.error?.details;
  if (Array.isArray(details)) {
    for (const d of details) {
      const m = /^(\d+(?:\.\d+)?)s$/.exec(String(d?.retryDelay || ''));
      if (m) return Math.round(Number(m[1]) * 1000);
    }
  }
  return null;
}

/** Extrai a mensagem de erro dos formatos de resposta mais comuns. */
export function extractErrorMessage(data) {
  if (!data) return '';
  if (typeof data === 'string') return data;
  if (Array.isArray(data)) return extractErrorMessage(data[0]);
  const e = data.error;
  if (typeof e === 'string') return e;
  if (e && typeof e.message === 'string') return e.message;
  if (typeof data.message === 'string') return data.message;
  return '';
}

export function friendlyHttpError(status, detail, providerLabel) {
  const d = detail ? ` Detalhe: ${String(detail).slice(0, 300)}` : '';
  const p = providerLabel || 'provedor';
  if (status === 400) return `Requisição recusada pelo ${p} (verifique o nome do modelo e as configurações).${d}`;
  if (status === 401) return `Chave de API inválida ou ausente para ${p}. Confira a chave nas Opções.${d}`;
  if (status === 402) return `Créditos insuficientes na conta do ${p}.${d}`;
  if (status === 403) {
    return `Acesso negado pelo ${p} (chave sem permissão para este modelo ou origem bloqueada).${d}`;
  }
  if (status === 404) return `Modelo ou endpoint não encontrado no ${p}. Use "Buscar modelos" para ver os disponíveis.${d}`;
  if (status === 413) return `O conteúdo enviado é grande demais para o ${p}. Reduza o trecho analisado.${d}`;
  if (status === 429) return `Limite de uso ou cota excedido no ${p}. Aguarde alguns instantes ou verifique seu plano.${d}`;
  if (status >= 500) return `O servidor do ${p} está com problemas (HTTP ${status}). Tente novamente em instantes.${d}`;
  return `Erro HTTP ${status} do ${p}.${d}`;
}

/**
 * Faz uma requisição e retorna o JSON da resposta.
 * @param {string} url
 * @param {RequestInit} init
 * @param {{timeoutMs?:number, signal?:AbortSignal, fetchImpl?:typeof fetch, provider?:string, providerLabel?:string}} [opts]
 */
export async function requestJSON(url, init, opts = {}) {
  const { timeoutMs = 120000, signal, fetchImpl = globalThis.fetch, provider, providerLabel } = opts;
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);
  const onAbort = () => ctrl.abort();
  if (signal) {
    if (signal.aborted) ctrl.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    let res;
    try {
      res = await fetchImpl(url, { ...init, signal: ctrl.signal });
    } catch (err) {
      if (signal && signal.aborted) throw new ProviderError('Análise cancelada.', { code: 'aborted', provider });
      if (timedOut) {
        throw new ProviderError(`Tempo limite excedido aguardando o ${providerLabel || provider}.`, { code: 'timeout', provider });
      }
      const hint = provider === 'ollama'
        ? ' Verifique se o Ollama está em execução (ollama serve) e acessível no endereço configurado.'
        : ' Verifique sua conexão com a internet.';
      throw new ProviderError(`Falha de rede ao contatar ${providerLabel || provider}.${hint}`, {
        code: 'network',
        provider,
        detail: String(err && err.message ? err.message : err),
      });
    }

    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (_) {
      data = null;
    }

    if (!res.ok) {
      const detail = extractErrorMessage(data) || text.slice(0, 300);
      let message = friendlyHttpError(res.status, detail, providerLabel || provider);
      if (provider === 'ollama' && res.status === 403) {
        message += ' No Ollama, defina a variável de ambiente OLLAMA_ORIGINS=chrome-extension://* e reinicie o serviço.';
      }
      const retryAfterMs = parseRetryAfter(res.headers?.get?.('retry-after'), data);
      throw new ProviderError(message, { status: res.status, provider, detail, code: 'http', retryAfterMs });
    }
    if (data === null) {
      throw new ProviderError(`Resposta inválida do ${providerLabel || provider} (não é JSON).`, {
        provider,
        code: 'invalid_response',
        detail: text.slice(0, 300),
      });
    }
    return data;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

export function trimSlash(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

/** Junta o conteúdo de imagens à última mensagem do usuário. */
export function lastUserIndex(messages) {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === 'user') return i;
  return -1;
}
