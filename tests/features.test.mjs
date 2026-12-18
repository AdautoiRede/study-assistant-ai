import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { runAnalysis, runFollowUp, completeWithFallback } from '../extension/shared/analyzer.js';
import { compareAnalyses, describeComparison, hasLowConfidence } from '../extension/shared/compare.js';
import { computeCrop, fitWithin } from '../extension/shared/image.js';
import { buildHistoryEntries, questionFingerprint, findCachedEntry, historyToAnki } from '../extension/shared/history.js';
import { mergeSettings } from '../extension/shared/settings.js';
import { fakeFetch } from './helpers.mjs';

const noSleep = async () => {};
const question = {
  number: '1', type: 'multiple_choice', statement: 'Qual é a complexidade da busca binária em um vetor ordenado?',
  options: [{ key: 'A', text: 'O(n)' }, { key: 'B', text: 'O(log n)' }],
};
const answerJSON = (letter, confidence = 'alta') => JSON.stringify({
  questions: [{ number: '1', type: 'multiple_choice', summary: 'Busca binária', answer: [letter], answer_text: '', confidence, justification: 'Porque sim.', options_analysis: [], concepts: [], uncertainties: '', essay_answer: '', lesson: '' }],
  warnings: [],
});

describe('provedor reserva (fallback)', () => {
  const primary = { provider: 'gemini', model: 'g', apiKey: 'k' };
  const backup = { provider: 'openai', model: 'o', apiKey: 'k2' };

  test('usa o reserva quando o principal falha e informa a interface', async () => {
    const f = fakeFetch((url) => (url.includes('generativelanguage')
      ? { status: 503, body: {} }
      : { body: { choices: [{ message: { content: answerJSON('B') } }], usage: {} } }));
    const events = [];
    const r = await runAnalysis({
      config: primary, fallbackConfig: backup, mode: 'quick', fetchImpl: f, sleep: noSleep,
      input: { kind: 'question', questions: [question] }, onFallback: (e) => events.push(e),
    });
    assert.equal(r.provider, 'openai');
    assert.deepEqual(r.parsed.questions[0].answer, ['B']);
    assert.equal(r.fallback.from, 'gemini');
    assert.equal(r.fallback.to, 'openai');
    assert.match(r.fallback.reason, /problemas|indispon/i);
    assert.equal(events.length, 1);
    // 3 tentativas no principal (1 + 2 repetições) e 1 no reserva
    assert.equal(f.calls.length, 4);
  });

  test('não troca de IA quando o usuário cancela', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const f = fakeFetch(() => ({ body: {} }));
    await assert.rejects(
      completeWithFallback({ config: primary, fallbackConfig: backup, request: { messages: [{ role: 'user', content: 'x' }] }, signal: ctrl.signal, fetchImpl: f }),
      (err) => err.code === 'aborted',
    );
    assert.equal(f.calls.length, 0);
  });

  test('sem reserva configurado, o erro original é propagado', async () => {
    const f = fakeFetch(() => ({ status: 401, body: {} }));
    await assert.rejects(runFollowUp({ config: primary, conversation: [], question: 'oi', fetchImpl: f, sleep: noSleep }), (err) => err.status === 401);
  });

  test('settings valida os novos campos', () => {
    const s = mergeSettings({ fallbackProvider: 'xpto', secondOpinionProvider: 'openai', autoSecondOpinion: 'sim', reuseHistory: false });
    assert.equal(s.fallbackProvider, '');
    assert.equal(s.secondOpinionProvider, 'openai');
    assert.equal(s.autoSecondOpinion, true);
    assert.equal(s.reuseHistory, false);
    assert.equal(mergeSettings({}).reuseHistory, true);
  });
});

describe('segunda opinião', () => {
  const parsed = (answers, confidence = 'alta') => ({
    questions: answers.map((a, i) => ({ number: String(i + 1), answer: a, confidence })),
  });

  test('concordância e divergência', () => {
    const same = compareAnalyses(parsed([['B']]), parsed([['b']]));
    assert.equal(same.allAgree, true);
    assert.match(describeComparison(same), /concordam: B/);

    const diff = compareAnalyses(parsed([['B']]), parsed([['C']]));
    assert.equal(diff.disagreeCount, 1);
    assert.match(describeComparison(diff, { primary: 'Gemini', secondary: 'GPT' }), /Gemini → B; GPT → C/);
  });

  test('múltiplas respostas em ordem diferente são iguais; discursivas não são comparáveis', () => {
    const c = compareAnalyses(parsed([['A', 'C'], []]), parsed([['C', 'A'], []]));
    assert.equal(c.items[0].agree, true);
    assert.equal(c.items[1].agree, null);
    assert.match(describeComparison(c), /Concordam em 1 de 1/);
    assert.match(describeComparison(compareAnalyses(parsed([[]]), parsed([[]]))), /Não há alternativas/);
  });

  test('associa pelo número da questão mesmo fora de ordem', () => {
    const a = { questions: [{ number: '1', answer: ['A'] }, { number: '2', answer: ['B'] }] };
    const b = { questions: [{ number: '2', answer: ['B'] }, { number: '1', answer: ['D'] }] };
    const c = compareAnalyses(a, b);
    assert.deepEqual(c.items.map((x) => x.agree), [false, true]);
    assert.match(describeComparison(c), /Q1: A × D/);
  });

  test('confiança baixa dispara a segunda opinião automática', () => {
    assert.equal(hasLowConfidence(parsed([['A']], 'baixa')), true);
    assert.equal(hasLowConfidence(parsed([['A']], 'media')), false);
  });
});

describe('recorte de imagem', () => {
  test('converte pixels CSS em pixels da captura (tela 2x) com margem', () => {
    const c = computeCrop({ x: 100, y: 50, width: 300, height: 200 }, { width: 1000, height: 800 }, 2000, 1600, 10);
    assert.deepEqual(c, { sx: 180, sy: 80, sw: 640, sh: 440 });
  });

  test('limita às bordas e recusa recortes inúteis', () => {
    const c = computeCrop({ x: -50, y: 700, width: 300, height: 400 }, { width: 1000, height: 800 }, 1000, 800, 0);
    assert.deepEqual(c, { sx: 0, sy: 700, sw: 250, sh: 100 });
    assert.equal(computeCrop({ x: 0, y: 900, width: 100, height: 100 }, { width: 1000, height: 800 }, 1000, 800), null);
    assert.equal(computeCrop({ x: 0, y: 0, width: 1000, height: 800 }, { width: 1000, height: 800 }, 1000, 800), null);
    assert.equal(computeCrop(null, { width: 1, height: 1 }, 1, 1), null);
  });

  test('fitWithin preserva a proporção', () => {
    assert.deepEqual(fitWithin(3200, 1600, 1600), { width: 1600, height: 800 });
    assert.deepEqual(fitWithin(800, 600, 1600), { width: 800, height: 600 });
  });
});

describe('reaproveitar respostas do histórico', () => {
  test('a impressão digital ignora acentos, numeração e espaços, mas não o conteúdo', () => {
    const fp = questionFingerprint(question);
    const variant = { ...question, number: '7', statement: 'Questão 7  qual e a complexidade da BUSCA binaria em um vetor ordenado?' };
    assert.equal(questionFingerprint(variant), fp);
    const otherOptions = { ...question, options: [{ key: 'A', text: 'O(n)' }, { key: 'B', text: 'O(n log n)' }] };
    assert.notEqual(questionFingerprint(otherOptions), fp);
    assert.equal(questionFingerprint({ statement: 'curta' }), null);
  });

  test('as entradas do histórico guardam a análise e são encontradas pelo modo', async () => {
    const f = fakeFetch(() => ({ body: { choices: [{ message: { content: answerJSON('B') } }], usage: {} } }));
    const result = await runAnalysis({ config: { provider: 'openai', model: 'o', apiKey: 'k' }, mode: 'quick', fetchImpl: f, input: { kind: 'question', questions: [question] } });
    const entries = buildHistoryEntries({ result, input: { kind: 'question', questions: [question] } });
    const fp = questionFingerprint(question);
    assert.equal(entries[0].fingerprint, fp);
    assert.deepEqual(entries[0].analysis.answer, ['B']);
    assert.equal(findCachedEntry(entries, fp, 'quick'), entries[0]);
    assert.equal(findCachedEntry(entries, fp, 'detailed'), null);
    assert.equal(findCachedEntry(entries, null, 'quick'), null);
  });
});

describe('flashcards (Anki)', () => {
  test('gera o arquivo com cabeçalhos, HTML escapado e etiqueta do curso', () => {
    const txt = historyToAnki([
      {
        course: 'Banco de Dados II',
        question: { statement: 'Linha 1\nUse <b>JOIN</b>\tagora', options: ['A) x', 'B) y'] },
        answer: { answer: ['B'], answerText: 'y', justification: 'Porque\nsim' },
      },
      { question: { statement: 'Sem resposta' }, answer: {} },
    ]);
    const lines = txt.split('\n');
    assert.deepEqual(lines.slice(0, 3), ['#separator:tab', '#html:true', '#tags column:3']);
    assert.equal(lines.length, 4);
    const [front, back, tags] = lines[3].split('\t');
    assert.equal(front, 'Linha 1<br>Use &lt;b&gt;JOIN&lt;/b&gt; agora<br><br>A) x<br>B) y');
    assert.equal(back, '<b>Resposta:</b> B — y<br><br>Porque<br>sim');
    assert.equal(tags, 'study-assistant banco_de_dados_ii');
  });
});

describe('imagens anexadas da questão', () => {
  test('o prompt avisa sobre as imagens e todas vão na requisição, depois da captura', async () => {
    const { buildAnalysisPrompt } = await import('../extension/shared/prompts.js');
    assert.match(buildAnalysisPrompt({ kind: 'question', questions: [question], attachedImages: 2 }).user, /As 2 imagens da própria questão foram anexadas/);
    assert.doesNotMatch(buildAnalysisPrompt({ kind: 'question', questions: [question] }).user, /imagens? da própria questão/);
    const f = fakeFetch(() => ({ body: { choices: [{ message: { content: answerJSON('B') } }], usage: {} } }));
    await runAnalysis({
      config: { provider: 'openai', model: 'o', apiKey: 'k' }, mode: 'quick', fetchImpl: f,
      input: { kind: 'question', questions: [question] },
      images: [{ mediaType: 'image/jpeg', data: 'AAA' }, { mediaType: 'image/jpeg', data: 'BBB' }],
    });
    const content = f.calls[0].body.messages.at(-1).content;
    const urls = content.filter((p) => p.type === 'image_url').map((p) => p.image_url.url);
    assert.deepEqual(urls, ['data:image/jpeg;base64,AAA', 'data:image/jpeg;base64,BBB']);
    assert.match(content.find((p) => p.type === 'text').text, /As 2 imagens/);
  });
});
