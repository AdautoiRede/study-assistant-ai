/**
 * Utilitários compartilhados pelos testes (Node test runner + jsdom).
 */
import { JSDOM } from 'jsdom';

/** Carrega o extrator (script clássico/IIFE) e retorna a API globalThis.__SAA__. */
export async function loadExtractor() {
  await import('../extension/content/extractor.js');
  return globalThis.__SAA__;
}

export function makeDoc(bodyHtml, { url = 'https://ava.exemplo.edu.br/quiz', title = 'Teste' } = {}) {
  const dom = new JSDOM(`<!DOCTYPE html><html><head><title>${title}</title></head><body>${bodyHtml}</body></html>`, { url });
  return dom.window.document;
}

export function docFromHtml(html, url = 'https://ava.exemplo.edu.br/quiz') {
  return new JSDOM(html, { url }).window.document;
}

/** Implementação em memória de chrome.storage.StorageArea. */
export function memoryArea(initial = {}) {
  const data = structuredClone(initial);
  return {
    _data: data,
    async get(keys) {
      if (keys == null) return structuredClone(data);
      const list = Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys);
      const out = {};
      for (const k of list) if (k in data) out[k] = structuredClone(data[k]);
      return out;
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) data[k] = structuredClone(v);
    },
    async remove(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete data[k];
    },
    async clear() {
      for (const k of Object.keys(data)) delete data[k];
    },
  };
}

/**
 * fetch simulado. O handler recebe (url, init, n) e retorna {status?, body}.
 * As chamadas ficam em fn.calls (com o corpo JSON já interpretado).
 */
export function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, init = {}) => {
    if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
    const r = await handler(url, init, calls.length);
    const body = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    return new Response(body, { status: r.status || 200, headers: { 'content-type': 'application/json', ...(r.headers || {}) } });
  };
  fn.calls = calls;
  return fn;
}
