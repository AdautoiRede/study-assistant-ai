/**
 * Provedor Anthropic Claude — Messages API.
 * https://docs.anthropic.com/en/api/messages
 */
import { lastUserIndex, trimSlash } from './http.js';

export default {
  id: 'anthropic',
  label: 'Anthropic Claude',
  needsKey: true,
  supportsImages: true,
  defaultBaseUrl: 'https://api.anthropic.com',
  defaultModel: 'claude-haiku-5-5',
  suggestedModels: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'],
  keyUrl: 'https://console.anthropic.com/settings/keys',
  keyPlaceholder: 'sk-ant-...',

  headers(cfg) {
    return {
      'content-type': 'application/json',
      'x-api-key': cfg.apiKey,
      'anthropic-version': '2023-06-01',
      // Necessário para chamadas feitas diretamente do navegador (extensão)
      'anthropic-dangerous-direct-browser-access': 'true',
    };
  },

  buildRequest(cfg, req) {
    const images = req.images || [];
    const lastUser = lastUserIndex(req.messages);
    const messages = req.messages.map((m, i) => {
      if (i === lastUser && images.length) {
        return {
          role: 'user',
          content: [
            ...images.map((img) => ({
              type: 'image',
              source: { type: 'base64', media_type: img.mediaType, data: img.data },
            })),
            { type: 'text', text: m.content },
          ],
        };
      }
      return { role: m.role, content: m.content };
    });
    const body = {
      model: cfg.model,
      max_tokens: cfg.maxTokens || 4096,
      system: req.system,
      messages,
    };
    if (cfg.temperature != null) body.temperature = cfg.temperature;
    return {
      url: `${trimSlash(cfg.baseUrl || this.defaultBaseUrl)}/v1/messages`,
      init: { method: 'POST', headers: this.headers(cfg), body: JSON.stringify(body) },
    };
  },

  parseResponse(data) {
    const text = (data.content || [])
      .filter((b) => b && b.type === 'text')
      .map((b) => b.text)
      .join('');
    return {
      text,
      model: data.model,
      truncated: data.stop_reason === 'max_tokens',
      usage: {
        inputTokens: data.usage?.input_tokens ?? 0,
        outputTokens: data.usage?.output_tokens ?? 0,
      },
    };
  },

  modelsRequest(cfg) {
    return {
      url: `${trimSlash(cfg.baseUrl || this.defaultBaseUrl)}/v1/models?limit=100`,
      init: { method: 'GET', headers: this.headers(cfg) },
    };
  },

  parseModels(data) {
    return (data.data || []).map((m) => m.id).filter(Boolean);
  },
};
