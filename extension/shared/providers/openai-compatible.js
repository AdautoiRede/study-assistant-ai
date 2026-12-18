/**
 * Fábrica de provedores compatíveis com a API Chat Completions da OpenAI.
 * Usada para OpenAI e OpenRouter (e serve para outros serviços compatíveis,
 * como Groq, DeepSeek, LM Studio etc., bastando alterar a URL base).
 */
import { lastUserIndex, trimSlash } from './http.js';

/**
 * @param {object} def
 * @param {string} def.id
 * @param {string} def.label
 * @param {string} def.defaultBaseUrl
 * @param {string} def.defaultModel
 * @param {string[]} def.suggestedModels
 * @param {'max_completion_tokens'|'max_tokens'} [def.tokenParam]
 * @param {boolean} [def.jsonMode] envia response_format json_object
 * @param {Record<string,string>} [def.extraHeaders]
 * @param {object} [def.extraBody]
 * @param {(id:string)=>boolean} [def.modelFilter]
 */
export function createOpenAICompatible(def) {
  const {
    tokenParam = 'max_completion_tokens',
    jsonMode = true,
    extraHeaders = {},
    extraBody = {},
    modelFilter = () => true,
  } = def;

  return {
    id: def.id,
    label: def.label,
    needsKey: def.needsKey !== false,
    supportsImages: true,
    defaultBaseUrl: def.defaultBaseUrl,
    defaultModel: def.defaultModel,
    suggestedModels: def.suggestedModels,
    keyUrl: def.keyUrl,
    keyPlaceholder: def.keyPlaceholder || 'sk-...',

    headers(cfg) {
      const h = { 'content-type': 'application/json', ...extraHeaders };
      if (cfg.apiKey) h.authorization = `Bearer ${cfg.apiKey}`;
      return h;
    },

    buildRequest(cfg, req) {
      const images = req.images || [];
      const lastUser = lastUserIndex(req.messages);
      const messages = [{ role: 'system', content: req.system }];
      req.messages.forEach((m, i) => {
        if (i === lastUser && images.length) {
          messages.push({
            role: 'user',
            content: [
              { type: 'text', text: m.content },
              ...images.map((img) => ({
                type: 'image_url',
                image_url: { url: `data:${img.mediaType};base64,${img.data}` },
              })),
            ],
          });
        } else {
          messages.push({ role: m.role, content: m.content });
        }
      });
      const body = { model: cfg.model, messages, ...extraBody };
      body[tokenParam] = cfg.maxTokens || 4096;
      if (cfg.temperature != null) body.temperature = cfg.temperature;
      if (req.json && jsonMode) body.response_format = { type: 'json_object' };
      return {
        url: `${trimSlash(cfg.baseUrl || def.defaultBaseUrl)}/chat/completions`,
        init: { method: 'POST', headers: this.headers(cfg), body: JSON.stringify(body) },
      };
    },

    parseResponse(data) {
      const choice = (data.choices || [])[0] || {};
      let content = choice.message?.content ?? '';
      if (Array.isArray(content)) {
        content = content.map((p) => (typeof p === 'string' ? p : p.text || '')).join('');
      }
      const usage = data.usage || {};
      const out = {
        text: String(content || ''),
        model: data.model,
        truncated: choice.finish_reason === 'length',
        usage: {
          inputTokens: usage.prompt_tokens ?? 0,
          outputTokens: usage.completion_tokens ?? 0,
        },
      };
      // OpenRouter informa o custo real da chamada (em US$)
      if (typeof usage.cost === 'number') out.costUSD = usage.cost;
      return out;
    },

    modelsRequest(cfg) {
      return {
        url: `${trimSlash(cfg.baseUrl || def.defaultBaseUrl)}/models`,
        init: { method: 'GET', headers: this.headers(cfg) },
      };
    },

    parseModels(data) {
      return (data.data || []).map((m) => m.id).filter((id) => id && modelFilter(id)).sort();
    },
  };
}
