import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { runAnalysis, runFollowUp, trimConversation } from '../extension/shared/analyzer.js';
import { mergeFrameResults, pickDefaultQuestion, summarizeQuestion } from '../extension/shared/page-data.js';
import { createSettingsStore, mergeSettings, DEFAULT_SETTINGS } from '../extension/shared/settings.js';
import { formatQuestionForClipboard } from '../extension/shared/format.js';
import { fakeFetch, memoryArea } from './helpers.mjs';

const config = { provider: 'anthropic', model: 'claude-haiku-5-5', apiKey: 'k', maxTokens: 2048, temperature: null };
const question = {
  number: '1', type: 'multiple_choice', statement: 'Qual é a complexidade da busca binária?',
  options: [{ key: 'A', text: 'O(n)' }, { key: 'B', text: 'O(log n)' }],
};
const modelAnswer = {
  questions: [{
    number: '1', type: 'multiple_choice', summary: 'Busca binária', answer: ['B'], answer_text: 'O(log n)',
    confidence: 'alta', justification: 'Divide o espaço de busca pela metade.', options_analysis: [], concepts: [],
    uncertainties: '', essay_answer: '', lesson: '',
  }],
  warnings: [],
};

describe('runAnalysis (ponta a ponta com fetch simulado)', () => {
  test('envia o prompt, interpreta a resposta e estima o custo', async () => {
    const f = fakeFetch(() => ({
      body: { content: [{ type: 'text', text: JSON.stringify(modelAnswer) }], usage: { input_tokens: 1800, output_tokens: 350 }, model: 'claude-haiku-5-5' },
    }));
    const r = await runAnalysis({
      config, mode: 'detailed', fetchImpl: f,
      input: { kind: 'question', questions: [question], course: 'Algoritmos', title: 'Quiz', host: 'ava.edu' },
    });
    const sent = f.calls[0].body;
    assert.match(sent.messages[0].content, /busca binária/);
    assert.match(sent.messages[0].content, /Algoritmos/);
    assert.match(sent.system, /MODO DETALHADO/);
    assert.equal(r.parsed.ok, true);
    assert.deepEqual(r.parsed.questions[0].answer, ['B']);
    assert.equal(r.mode, 'detailed');
    assert.ok(Math.abs(r.cost.usd - (1800 * 0.10 + 350 * 0.50) / 1e6) < 1e-12);
    assert.ok(r.durationMs >= 0);
  });

  test('anexa a imagem quando informada', async () => {
    const f = fakeFetch(() => ({ body: { candidates: [{ content: { parts: [{ text: JSON.stringify(modelAnswer) }] } }], usageMetadata: {} } }));
    await runAnalysis({
      config: { ...config, provider: 'gemini', model: 'gemini-x' }, mode: 'quick', fetchImpl: f,
      input: { kind: 'image', questions: [] }, image: { mediaType: 'image/jpeg', data: 'AAAA' },
    });
    assert.equal(f.calls[0].body.contents[0].parts[1].inlineData.data, 'AAAA');
  });

  test('usa o custo informado pelo provedor (OpenRouter)', async () => {
    const f = fakeFetch(() => ({ body: { choices: [{ message: { content: JSON.stringify(modelAnswer) } }], usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.002 } } }));
    const r = await runAnalysis({ config: { ...config, provider: 'openrouter', model: 'x/y' }, mode: 'quick', fetchImpl: f, input: { kind: 'question', questions: [question] } });
    assert.deepEqual(r.cost, { usd: 0.002, label: 'informado pelo provedor' });
  });
});

describe('runFollowUp', () => {
  test('envia a conversa anterior e pede Markdown (sem modo JSON)', async () => {
    const f = fakeFetch(() => ({ body: { choices: [{ message: { content: 'Porque **O(n)** é linear.' } }], usage: {} } }));
    const conversation = [{ role: 'user', content: 'PROMPT ORIGINAL' }, { role: 'assistant', content: '{"questions":[]}' }];
    const r = await runFollowUp({ config: { ...config, provider: 'openai', model: 'gpt-5.4-mini' }, conversation, question: 'Por que A está errada?', fetchImpl: f });
    const body = f.calls[0].body;
    assert.ok(!('response_format' in body));
    assert.equal(body.messages.length, 4); // system + 2 anteriores + pergunta
    assert.match(body.messages[3].content, /Por que A está errada\?/);
    assert.match(body.messages[0].content, /Markdown/);
    assert.equal(r.text, 'Porque **O(n)** é linear.');
  });

  test('trimConversation mantém a análise original e as trocas recentes', () => {
    const conv = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: String(i) }));
    const t = trimConversation(conv, 4);
    assert.deepEqual(t.map((m) => m.content), ['0', '1', '8', '9', '10', '11']);
  });
});

describe('page-data', () => {
  test('mescla frames, renumera questões e ignora frames vazios/erros', () => {
    const merged = mergeFrameResults([
      { frameId: 3, result: { title: 'iframe', host: 'quiz.edu', questions: [{ id: 'q1', statement: 'B' }], pageText: 'texto iframe' } },
      { frameId: 0, result: { title: 'Principal', host: 'ava.edu', questions: [{ id: 'q1', statement: 'A' }], pageText: 'texto principal', selection: 'sel' } },
      { frameId: 5, result: { title: 'anúncio', questions: [], pageText: '' } },
      { frameId: 6, result: { error: 'falhou' } },
    ]);
    assert.equal(merged.title, 'Principal');
    assert.deepEqual(merged.questions.map((q) => `${q.id}:${q.statement}`), ['q1:A', 'q2:B']);
    assert.equal(merged.frameCount, 2);
    assert.match(merged.pageText, /texto principal[\s\S]*texto iframe/);
    assert.equal(merged.selection, 'sel');
    assert.deepEqual(merged.errors, ['falhou']);
  });

  test('sem resultados', () => {
    assert.equal(mergeFrameResults([]).questions.length, 0);
    assert.equal(mergeFrameResults(null).frameCount, 0);
  });

  test('pickDefaultQuestion prefere a questão com foco, depois a mais visível', () => {
    assert.equal(pickDefaultQuestion([{ inView: 0.2 }, { inView: 0.9 }, { inView: 0.5 }]), 1);
    assert.equal(pickDefaultQuestion([{ inView: 1 }, { inView: 0, focused: true }]), 1);
    assert.equal(pickDefaultQuestion([]), -1);
  });

  test('summarizeQuestion encurta e oculta blocos de código', () => {
    assert.equal(summarizeQuestion({ statement: 'Veja:\n```py\nx=1\n```\nfim' }), 'Veja: [código] fim');
    assert.equal(summarizeQuestion({ statement: 'a'.repeat(300) }, 10).length, 10);
  });
});

describe('settings', () => {
  test('mergeSettings aplica padrões e valida valores', () => {
    const s = mergeSettings({ activeProvider: 'inexistente', maxTokens: 10, temperature: '', providers: { openai: { model: 'meu' } } });
    assert.equal(s.activeProvider, DEFAULT_SETTINGS.activeProvider);
    assert.equal(s.maxTokens, 256);
    assert.equal(s.temperature, null);
    assert.equal(s.providers.openai.model, 'meu');
    assert.equal(s.providers.anthropic.model, 'claude-haiku-5-5');
    assert.equal(s.providers.ollama.baseUrl, 'http://localhost:11434');
  });

  test('store salva e atualiza provedores sem perder os demais', async () => {
    const store = createSettingsStore(memoryArea());
    await store.save({ mode: 'learning' });
    await store.updateProvider('gemini', { model: 'gemini-novo' });
    const s = await store.load();
    assert.equal(s.mode, 'learning');
    assert.equal(s.providers.gemini.model, 'gemini-novo');
    assert.equal(s.providers.openai.model, DEFAULT_SETTINGS.providers.openai.model);
  });
});

describe('format', () => {
  test('texto para a área de transferência', () => {
    const t = formatQuestionForClipboard({ ...modelAnswer.questions[0], options_analysis: [{ option: 'A', verdict: 'incorreta', explanation: 'linear' }] });
    assert.match(t, /^Questão 1 \(Múltipla escolha\)\nResposta sugerida: B — O\(log n\)\nConfiança: Alta/);
    assert.match(t, /- A \(incorreta\): linear/);
  });
});
