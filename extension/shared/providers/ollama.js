/**
 * Provedor Ollama — modelos executados localmente (gratuito, offline, privado).
 * https://github.com/ollama/ollama/blob/main/docs/api.md
 */
import { lastUserIndex, trimSlash } from './http.js';

export default {
  id: 'ollama',
  label: 'Ollama (local)',
  needsKey: false,
  supportsImages: true, // requer um modelo multimodal (ex.: gemma3, llava, qwen2.5vl)
  defaultBaseUrl: 'http://localhost:11434',
  defaultModel: 'gemma3:4b',
  suggestedModels: ['gemma3:4b', 'gemma3:12b', 'qwen3:8b', 'llama3.2:3b', 'qwen2.5vl:7b'],
  keyUrl: 'https://ollama.com/download',
  keyPlaceholder: '(opcional) token de um proxy',

  headers(cfg) {
    const h = { 'content-type': 'application/json' };
    if (cfg.apiKey) h.authorization = `Bearer ${cfg.apiKey}`;
    return h;
  },

  buildRequest(cfg, req) {
    const images = req.images || [];
    const lastUser = lastUserIndex(req.messages);
    const messages = [{ role: 'system', content: req.system }];
    req.messages.forEach((m, i) => {
      const msg = { role: m.role, content: m.content };
      if (i === lastUser && images.length) msg.images = images.map((img) => img.data);
      messages.push(msg);
    });
    const options = { num_predict: cfg.maxTokens || 4096 };
    if (cfg.temperature != null) options.temperature = cfg.temperature;
    const body = { model: cfg.model, messages, stream: false, options };
    if (req.json) body.format = 'json';
    return {
      url: `${trimSlash(cfg.baseUrl || this.defaultBaseUrl)}/api/chat`,
      init: { method: 'POST', headers: this.headers(cfg), body: JSON.stringify(body) },
    };
  },

  parseResponse(data) {
    return {
      text: data.message?.content || '',
      model: data.model,
      truncated: data.done_reason === 'length',
      usage: {
        inputTokens: data.prompt_eval_count ?? 0,
        outputTokens: data.eval_count ?? 0,
      },
    };
  },

  modelsRequest(cfg) {
    return {
      url: `${trimSlash(cfg.baseUrl || this.defaultBaseUrl)}/api/tags`,
      init: { method: 'GET', headers: this.headers(cfg) },
    };
  },

  parseModels(data) {
    return (data.models || []).map((m) => m.name).filter(Boolean).sort();
  },
};
