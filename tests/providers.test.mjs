import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { PROVIDERS, complete, listModels } from '../extension/shared/providers/index.js';
import { parseRetryAfter } from '../extension/shared/providers/http.js';
import { fakeFetch } from './helpers.mjs';

const req = {
  system: 'SISTEMA',
  messages: [{ role: 'user', content: 'PERGUNTA' }],
  images: [{ mediaType: 'image/jpeg', data: 'QUJD' }],
  json: true,
};
const baseCfg = { model: 'm-1', apiKey: 'KEY', maxTokens: 1000, temperature: null };

describe('buildRequest — formato de cada provedor', () => {
  test('Anthropic', () => {
    const { url, init } = PROVIDERS.anthropic.buildRequest({ ...baseCfg, provider: 'anthropic' }, req);
    const body = JSON.parse(init.body);
    assert.equal(url, 'https://api.anthropic.com/v1/messages');
    assert.equal(init.headers['x-api-key'], 'KEY');
    assert.equal(init.headers['anthropic-version'], '2023-06-01');
    assert.equal(init.headers['anthropic-dangerous-direct-browser-access'], 'true');
    assert.equal(body.system, 'SISTEMA');
    assert.equal(body.max_tokens, 1000);
    assert.equal(body.messages[0].content[0].type, 'image');
    assert.equal(body.messages[0].content[0].source.data, 'QUJD');
    assert.equal(body.messages[0].content[1].text, 'PERGUNTA');
    assert.ok(!('temperature' in body), 'temperatura nula não deve ser enviada');
  });

  test('OpenAI', () => {
    const { url, init } = PROVIDERS.openai.buildRequest({ ...baseCfg, provider: 'openai', temperature: 0.2 }, req);
    const body = JSON.parse(init.body);
    assert.equal(url, 'https://api.openai.com/v1/chat/completions');
    assert.equal(init.headers.authorization, 'Bearer KEY');
    assert.equal(body.max_completion_tokens, 1000);
    assert.deepEqual(body.response_format, { type: 'json_object' });
    assert.equal(body.messages[0].role, 'system');
    assert.equal(body.messages[1].content[1].image_url.url, 'data:image/jpeg;base64,QUJD');
    assert.equal(body.temperature, 0.2);
  });

  test('OpenRouter', () => {
    const { url, init } = PROVIDERS.openrouter.buildRequest({ ...baseCfg, provider: 'openrouter' }, req);
    const body = JSON.parse(init.body);
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(body.max_tokens, 1000);
    assert.ok(!('response_format' in body));
    assert.deepEqual(body.usage, { include: true });
    assert.equal(init.headers['X-Title'], 'Study Assistant AI');
  });

  test('Gemini', () => {
    const { url, init } = PROVIDERS.gemini.buildRequest({ ...baseCfg, provider: 'gemini', model: 'gemini-x' }, req);
    const body = JSON.parse(init.body);
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent');
    assert.equal(init.headers['x-goog-api-key'], 'KEY');
    assert.equal(body.systemInstruction.parts[0].text, 'SISTEMA');
    assert.equal(body.contents[0].parts[1].inlineData.data, 'QUJD');
    assert.equal(body.generationConfig.responseMimeType, 'application/json');
    assert.equal(body.generationConfig.maxOutputTokens, 1000);
  });

  test('Ollama (URL base personalizada)', () => {
    const { url, init } = PROVIDERS.ollama.buildRequest({ ...baseCfg, apiKey: '', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/' }, req);
    const body = JSON.parse(init.body);
    assert.equal(url, 'http://127.0.0.1:11434/api/chat');
    assert.equal(body.stream, false);
    assert.equal(body.format, 'json');
    assert.deepEqual(body.messages[1].images, ['QUJD']);
    assert.equal(body.options.num_predict, 1000);
    assert.ok(!init.headers.authorization);
  });
});

describe('parseResponse', () => {
  test('lê texto, uso de tokens e truncamento', () => {
    const a = PROVIDERS.anthropic.parseResponse({ content: [{ type: 'text', text: 'oi' }], usage: { input_tokens: 10, output_tokens: 5 }, stop_reason: 'max_tokens' });
    assert.deepEqual([a.text, a.usage.inputTokens, a.usage.outputTokens, a.truncated], ['oi', 10, 5, true]);

    const o = PROVIDERS.openrouter.parseResponse({ choices: [{ message: { content: 'x' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 2, cost: 0.0012 } });
    assert.deepEqual([o.text, o.usage.inputTokens, o.costUSD, o.truncated], ['x', 3, 0.0012, false]);

    const g = PROVIDERS.gemini.parseResponse({
      candidates: [{ content: { parts: [{ text: 'pensando', thought: true }, { text: 'resposta' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 4, thoughtsTokenCount: 6 },
    });
    assert.equal(g.text, 'resposta');
    assert.equal(g.usage.outputTokens, 10, 'tokens de raciocínio são cobrados como saída');

    const l = PROVIDERS.ollama.parseResponse({ message: { content: 'ok' }, prompt_eval_count: 9, eval_count: 1, done_reason: 'stop' });
    assert.deepEqual([l.text, l.usage.inputTokens], ['ok', 9]);
  });

  test('Gemini bloqueado por filtro gera mensagem clara', () => {
    const g = PROVIDERS.gemini.parseResponse({ candidates: [], promptFeedback: { blockReason: 'SAFETY' } });
    assert.match(g.blocked, /SAFETY/);
  });
});

describe('complete()', () => {
  const anthropicOk = { content: [{ type: 'text', text: '{"ok":true}' }], usage: { input_tokens: 100, output_tokens: 20 }, model: 'claude-haiku-5-5' };

  test('fluxo feliz', async () => {
    const f = fakeFetch(() => ({ body: anthropicOk }));
    const r = await complete({ provider: 'anthropic', model: 'claude-haiku-5-5', apiKey: 'k' }, req, { fetchImpl: f });
    assert.equal(r.text, '{"ok":true}');
    assert.equal(r.provider, 'anthropic');
    assert.equal(f.calls.length, 1);
  });

  test('exige chave para provedores na nuvem, mas não para o Ollama', async () => {
    await assert.rejects(complete({ provider: 'openai', model: 'x' }, req), /chave de API/);
    const f = fakeFetch(() => ({ body: { message: { content: 'ok' } } }));
    const r = await complete({ provider: 'ollama', model: 'gemma3:4b' }, req, { fetchImpl: f });
    assert.equal(r.text, 'ok');
  });

  test('erros HTTP viram mensagens amigáveis', async () => {
    const cases = [[401, /Chave de API inválida/], [429, /Limite de uso/], [404, /Buscar modelos/], [503, /problemas/]];
    for (const [status, re] of cases) {
      const f = fakeFetch(() => ({ status, body: { error: { message: 'detalhe do servidor' } } }));
      await assert.rejects(complete({ provider: 'openai', model: 'x', apiKey: 'k' }, req, { fetchImpl: f, retries: 0 }), (err) => {
        assert.match(err.message, re);
        assert.equal(err.status, status);
        assert.match(err.message, /detalhe do servidor/);
        return true;
      });
    }
  });

  test('Ollama 403 sugere configurar OLLAMA_ORIGINS', async () => {
    const f = fakeFetch(() => ({ status: 403, body: '' }));
    await assert.rejects(complete({ provider: 'ollama', model: 'x' }, req, { fetchImpl: f }), /OLLAMA_ORIGINS/);
  });

  test('resposta vazia e resposta cortada', async () => {
    const empty = fakeFetch(() => ({ body: { choices: [{ message: { content: '' }, finish_reason: 'length' }] } }));
    await assert.rejects(complete({ provider: 'openai', model: 'x', apiKey: 'k' }, req, { fetchImpl: empty }), /limite de tokens/);
  });

  test('falha de rede', async () => {
    const broken = async () => { throw new TypeError('Failed to fetch'); };
    await assert.rejects(complete({ provider: 'gemini', model: 'x', apiKey: 'k' }, req, { fetchImpl: broken, retries: 0 }), (err) => err.code === 'network');
  });

  test('cancelamento pelo usuário', async () => {
    const ctrl = new AbortController();
    const slow = (url, init) => new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    });
    const p = complete({ provider: 'openai', model: 'x', apiKey: 'k' }, req, { fetchImpl: slow, signal: ctrl.signal });
    ctrl.abort();
    await assert.rejects(p, (err) => err.code === 'aborted');
  });

  test('tempo limite', async () => {
    const slow = (url, init) => new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    });
    await assert.rejects(complete({ provider: 'openai', model: 'x', apiKey: 'k' }, req, { fetchImpl: slow, timeoutMs: 20 }), (err) => err.code === 'timeout');
  });
});

describe('repetição automática', () => {
  const okBody = { choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] };
  const cfg = { provider: 'openai', model: 'x', apiKey: 'k' };

  function recorder() {
    const waits = [];
    const sleep = async (ms) => { waits.push(ms); };
    return { waits, sleep };
  }

  test('repete em 429/503 com espera crescente e avisa a interface', async () => {
    const f = fakeFetch((url, init, n) => (n < 3 ? { status: n === 1 ? 429 : 503, body: {} } : { body: okBody }));
    const { waits, sleep } = recorder();
    const events = [];
    const r = await complete(cfg, req, { fetchImpl: f, sleep, retryBaseMs: 100, onRetry: (e) => events.push(e.attempt) });
    assert.equal(r.text, 'ok');
    assert.equal(f.calls.length, 3);
    assert.deepEqual(waits, [100, 200]);
    assert.deepEqual(events, [1, 2]);
  });

  test('desiste após o número máximo de tentativas', async () => {
    const f = fakeFetch(() => ({ status: 503, body: {} }));
    const { sleep } = recorder();
    await assert.rejects(complete(cfg, req, { fetchImpl: f, sleep, retries: 2 }), (err) => err.status === 503);
    assert.equal(f.calls.length, 3);
  });

  test('não repete erros definitivos (401, 400)', async () => {
    for (const status of [400, 401]) {
      const f = fakeFetch(() => ({ status, body: {} }));
      const { sleep } = recorder();
      await assert.rejects(complete(cfg, req, { fetchImpl: f, sleep }));
      assert.equal(f.calls.length, 1);
    }
  });

  test('respeita Retry-After e o retryDelay do Gemini', async () => {
    const f = fakeFetch((url, init, n) => (n === 1 ? { status: 429, body: {}, headers: { 'retry-after': '3' } } : { body: okBody }));
    const a = recorder();
    await complete(cfg, req, { fetchImpl: f, sleep: a.sleep });
    assert.deepEqual(a.waits, [3000]);

    const gemOk = { candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] };
    const quota = { error: { code: 429, message: 'quota', details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '7s' }] } };
    const g = fakeFetch((url, init, n) => (n === 1 ? { status: 429, body: quota } : { body: gemOk }));
    const b = recorder();
    await complete({ provider: 'gemini', model: 'x', apiKey: 'k' }, req, { fetchImpl: g, sleep: b.sleep });
    assert.deepEqual(b.waits, [7000]);
  });

  test('não espera quando o servidor pede mais que o limite (cota diária esgotada)', async () => {
    const f = fakeFetch(() => ({ status: 429, body: {}, headers: { 'retry-after': '3600' } }));
    const { waits, sleep } = recorder();
    await assert.rejects(complete(cfg, req, { fetchImpl: f, sleep }), (err) => err.retryAfterMs === 3600000);
    assert.equal(f.calls.length, 1);
    assert.deepEqual(waits, []);
  });

  test('falha de rede: repete na nuvem, mas não no Ollama (provavelmente desligado)', async () => {
    let n = 0;
    const broken = async () => { n++; throw new TypeError('Failed to fetch'); };
    const { sleep } = recorder();
    await assert.rejects(complete(cfg, req, { fetchImpl: broken, sleep }));
    assert.equal(n, 3);
    n = 0;
    await assert.rejects(complete({ provider: 'ollama', model: 'x' }, req, { fetchImpl: broken, sleep }));
    assert.equal(n, 1);
  });
});

describe('parseRetryAfter', () => {
  test('segundos, data HTTP e retryDelay', () => {
    assert.equal(parseRetryAfter('5'), 5000);
    assert.equal(parseRetryAfter(null, { error: { details: [{ retryDelay: '1.5s' }] } }), 1500);
    const future = new Date(Date.now() + 10000).toUTCString();
    const ms = parseRetryAfter(future);
    assert.ok(ms > 8000 && ms <= 10000, String(ms));
    assert.equal(parseRetryAfter(null, {}), null);
    assert.equal(parseRetryAfter('lixo'), null);
  });
});

describe('listModels()', () => {
  test('filtra e normaliza as listas de modelos', async () => {
    const gem = fakeFetch(() => ({
      body: { models: [
        { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
      ] },
    }));
    assert.deepEqual(await listModels({ provider: 'gemini', apiKey: 'k' }, { fetchImpl: gem }), ['gemini-3.5-flash-lite']);

    const oai = fakeFetch(() => ({ body: { data: [{ id: 'gpt-5.4-mini' }, { id: 'whisper-1' }, { id: 'text-embedding-3-small' }] } }));
    assert.deepEqual(await listModels({ provider: 'openai', apiKey: 'k' }, { fetchImpl: oai }), ['gpt-5.4-mini']);

    const oll = fakeFetch(() => ({ body: { models: [{ name: 'qwen3:8b' }, { name: 'gemma3:4b' }] } }));
    assert.deepEqual(await listModels({ provider: 'ollama' }, { fetchImpl: oll }), ['gemma3:4b', 'qwen3:8b']);
  });
});
