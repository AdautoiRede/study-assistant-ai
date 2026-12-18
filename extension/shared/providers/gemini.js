/**
 * Provedor Google Gemini — Gemini API (generateContent).
 * https://ai.google.dev/api/generate-content
 *
 * Possui plano gratuito (com limites de uso) via Google AI Studio.
 */
import { trimSlash } from './http.js';

export default {
  id: 'gemini',
  label: 'Google Gemini',
  needsKey: true,
  supportsImages: true,
  defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  defaultModel: 'gemini-3.5-flash-lite',
  suggestedModels: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3-flash-preview'],
  keyUrl: 'https://aistudio.google.com/app/apikey',
  keyPlaceholder: 'AIza...',

  headers(cfg) {
    return { 'content-type': 'application/json', 'x-goog-api-key': cfg.apiKey };
  },

  buildRequest(cfg, req) {
    const images = req.images || [];
    let lastUser = -1;
    req.messages.forEach((m, i) => { if (m.role === 'user') lastUser = i; });
    const contents = req.messages.map((m, i) => {
      const parts = [{ text: m.content }];
      if (i === lastUser) {
        images.forEach((img) => parts.push({ inlineData: { mimeType: img.mediaType, data: img.data } }));
      }
      return { role: m.role === 'assistant' ? 'model' : 'user', parts };
    });
    const generationConfig = { maxOutputTokens: cfg.maxTokens || 4096 };
    if (req.json) generationConfig.responseMimeType = 'application/json';
    if (cfg.temperature != null) generationConfig.temperature = cfg.temperature;
    const body = {
      systemInstruction: { parts: [{ text: req.system }] },
      contents,
      generationConfig,
    };
    const base = trimSlash(cfg.baseUrl || this.defaultBaseUrl);
    return {
      url: `${base}/models/${encodeURIComponent(cfg.model)}:generateContent`,
      init: { method: 'POST', headers: this.headers(cfg), body: JSON.stringify(body) },
    };
  },

  parseResponse(data) {
    const cand = (data.candidates || [])[0] || {};
    const parts = cand.content?.parts || [];
    const text = parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('');
    const u = data.usageMetadata || {};
    const out = {
      text,
      model: data.modelVersion,
      truncated: cand.finishReason === 'MAX_TOKENS',
      usage: {
        inputTokens: u.promptTokenCount ?? 0,
        outputTokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
      },
    };
    if (!text && data.promptFeedback?.blockReason) {
      out.blocked = `Conteúdo bloqueado pelo filtro do Gemini (${data.promptFeedback.blockReason}).`;
    } else if (!text && cand.finishReason && cand.finishReason !== 'STOP' && cand.finishReason !== 'MAX_TOKENS') {
      out.blocked = `O Gemini interrompeu a resposta (${cand.finishReason}).`;
    }
    return out;
  },

  modelsRequest(cfg) {
    const base = trimSlash(cfg.baseUrl || this.defaultBaseUrl);
    return { url: `${base}/models?pageSize=200`, init: { method: 'GET', headers: this.headers(cfg) } };
  },

  parseModels(data) {
    return (data.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter((id) => /^gemini|^gemma/i.test(id))
      .sort();
  },
};
