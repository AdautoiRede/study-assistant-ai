import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHistoryEntries, createHistoryStore, csvCell, distinctCourses, filterHistory, historyToCSV, historyToJSON,
} from '../extension/shared/history.js';
import { memoryArea } from './helpers.mjs';

const input = {
  kind: 'page',
  course: 'Banco de Dados',
  title: 'Prova 1',
  host: 'ava.edu',
  questions: [
    { number: '1', type: 'multiple_choice', statement: 'O que é normalização?', options: [{ key: 'A', text: 'x' }, { key: 'B', text: 'y' }] },
    { number: '2', type: 'essay', statement: 'Explique índices.', options: [] },
  ],
};
const result = {
  provider: 'anthropic',
  model: 'claude-haiku-5-5',
  mode: 'quick',
  usage: { inputTokens: 1000, outputTokens: 400 },
  cost: { usd: 0.0004, label: null },
  raw: '{}',
  parsed: {
    ok: true,
    warnings: [],
    questions: [
      { number: '1', type: 'multiple_choice', answer: ['B'], answer_text: 'y', confidence: 'alta', justification: 'Porque sim.', essay_answer: '', summary: '' },
      { number: '2', type: 'essay', answer: [], answer_text: '', confidence: 'media', justification: '', essay_answer: 'Índices aceleram buscas.', summary: '' },
    ],
  },
};

describe('buildHistoryEntries', () => {
  test('gera uma entrada por questão, dividindo uso e custo', () => {
    const entries = buildHistoryEntries({ result, input });
    assert.equal(entries.length, 2);
    assert.equal(entries[0].question.statement, 'O que é normalização?');
    assert.deepEqual(entries[0].question.options, ['A) x', 'B) y']);
    assert.deepEqual(entries[0].answer.answer, ['B']);
    assert.equal(entries[1].answer.essayAnswer, 'Índices aceleram buscas.');
    assert.equal(entries[0].usage.inputTokens, 500);
    assert.equal(entries[0].costUSD, 0.0002);
    assert.equal(entries[0].course, 'Banco de Dados');
    assert.equal(entries[0].model, 'claude-haiku-5-5');
    assert.notEqual(entries[0].id, entries[1].id);
    assert.ok(!Number.isNaN(Date.parse(entries[0].createdAt)));
  });

  test('registra a resposta bruta quando o JSON falha', () => {
    const entries = buildHistoryEntries({ result: { ...result, parsed: { ok: false }, raw: 'texto livre' }, input });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].raw, 'texto livre');
    assert.equal(entries[0].question.statement, 'O que é normalização?');
  });
});

describe('filterHistory e cursos', () => {
  const entries = buildHistoryEntries({ result, input }).concat(
    buildHistoryEntries({ result, input: { ...input, course: 'Algoritmos' } }),
  );

  test('pesquisa sem diferenciar acentos e maiúsculas', () => {
    assert.equal(filterHistory(entries, { query: 'NORMALIZACAO' }).length, 2);
    assert.equal(filterHistory(entries, { query: 'indices aceleram' }).length, 2);
    assert.equal(filterHistory(entries, { query: 'inexistente' }).length, 0);
  });

  test('filtra por curso', () => {
    assert.equal(filterHistory(entries, { course: 'Algoritmos' }).length, 2);
    assert.deepEqual(distinctCourses(entries), ['Algoritmos', 'Banco de Dados']);
  });
});

describe('exportação', () => {
  test('CSV com BOM, ponto e vírgula, aspas escapadas e proteção contra fórmulas', () => {
    const csv = historyToCSV(buildHistoryEntries({ result, input }));
    assert.ok(csv.startsWith('\uFEFF"data";"curso"'));
    assert.equal(csv.split('\r\n').length, 3);
    assert.equal(csvCell('diz "olá"'), '"diz ""olá"""');
    assert.equal(csvCell('=HYPERLINK("http://x")'), `"'=HYPERLINK(""http://x"")"`);
    assert.equal(csvCell('-1+1'), `"'-1+1"`);
  });

  test('JSON contém metadados e entradas', () => {
    const data = JSON.parse(historyToJSON(buildHistoryEntries({ result, input })));
    assert.equal(data.app, 'Study Assistant AI');
    assert.equal(data.entries.length, 2);
  });
});

describe('createHistoryStore', () => {
  test('adiciona (mais recentes primeiro), respeita o limite, remove e limpa', async () => {
    const store = createHistoryStore(memoryArea(), { limit: 3 });
    await store.add([{ id: 'a' }]);
    await store.add([{ id: 'b' }, { id: 'c' }]);
    await store.add({ id: 'd' });
    assert.deepEqual((await store.list()).map((e) => e.id), ['d', 'b', 'c']);
    await store.remove('b');
    assert.deepEqual((await store.list()).map((e) => e.id), ['d', 'c']);
    await store.clear();
    assert.deepEqual(await store.list(), []);
  });
});
