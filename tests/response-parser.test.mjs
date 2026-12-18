import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  closeTruncatedJSON, extractJSONText, normalizeAnswer, normalizeConfidence, parseAnalysis,
} from '../extension/shared/response-parser.js';

const valid = {
  questions: [{
    number: '1', type: 'multiple_choice', summary: 'Busca binária', answer: ['B'], answer_text: 'O(log n)',
    confidence: 'alta', justification: 'Divide o intervalo pela metade.',
    options_analysis: [{ option: 'A', verdict: 'incorreta', explanation: 'Constante.' }],
    concepts: ['Complexidade'], uncertainties: '', essay_answer: '', lesson: '',
  }],
  warnings: [],
};

describe('parseAnalysis', () => {
  test('JSON puro', () => {
    const r = parseAnalysis(JSON.stringify(valid));
    assert.equal(r.ok, true);
    assert.deepEqual(r.questions[0].answer, ['B']);
    assert.equal(r.questions[0].confidence, 'alta');
    assert.equal(r.questions[0].options_analysis[0].explanation, 'Constante.');
  });

  test('JSON dentro de bloco ```json com texto ao redor', () => {
    const r = parseAnalysis(`Claro! Segue a análise:\n\`\`\`json\n${JSON.stringify(valid)}\n\`\`\`\nBons estudos.`);
    assert.equal(r.ok, true);
  });

  test('texto antes do JSON sem bloco de código', () => {
    assert.equal(parseAnalysis(`Resposta: ${JSON.stringify(valid)} fim`).ok, true);
  });

  test('vírgulas sobrando', () => {
    const r = parseAnalysis('{"questions":[{"number":"1","answer":["C"],"justification":"ok",},],}');
    assert.equal(r.ok, true);
    assert.deepEqual(r.questions[0].answer, ['C']);
  });

  test('resposta cortada pelo limite de tokens', () => {
    const r = parseAnalysis('{"questions":[{"number":"1","answer":["D"],"justification":"Porque o algoritmo percorre');
    assert.equal(r.ok, true);
    assert.equal(r.repaired, true);
    assert.deepEqual(r.questions[0].answer, ['D']);
    assert.match(r.questions[0].justification, /percorre/);
  });

  test('chaves em português', () => {
    const r = parseAnalysis('{"questões":[{"número":2,"resposta":"A e C","justificativa":"x","confiança":"Média","conceitos":"POO; herança"}]}');
    assert.equal(r.ok, true);
    const q = r.questions[0];
    assert.equal(q.number, '2');
    assert.deepEqual(q.answer, ['A', 'C']);
    assert.equal(q.confidence, 'media');
    assert.deepEqual(q.concepts, ['POO', 'herança']);
  });

  test('objeto único (sem a lista questions) e lista na raiz', () => {
    assert.equal(parseAnalysis('{"answer":"B","justification":"x"}').ok, true);
    assert.equal(parseAnalysis('[{"answer":"B","justification":"x"}]').ok, true);
  });

  test('falha de forma controlada quando não há JSON', () => {
    const r = parseAnalysis('A resposta correta é a letra B porque...');
    assert.equal(r.ok, false);
    assert.ok(r.error);
    assert.equal(parseAnalysis('{"foo": 1}').ok, false);
    assert.equal(parseAnalysis('').ok, false);
  });

  test('avisos do modelo são preservados', () => {
    const r = parseAnalysis(JSON.stringify({ ...valid, warnings: ['Instrução suspeita ignorada'] }));
    assert.deepEqual(r.warnings, ['Instrução suspeita ignorada']);
  });
});

describe('normalizações', () => {
  test('normalizeAnswer', () => {
    assert.deepEqual(normalizeAnswer('B'), ['B']);
    assert.deepEqual(normalizeAnswer('Alternativa B'), ['B']);
    assert.deepEqual(normalizeAnswer('a, c'), ['A', 'C']);
    assert.deepEqual(normalizeAnswer(['A', ' D ']), ['A', 'D']);
    assert.deepEqual(normalizeAnswer('Use uma pilha'), ['Use uma pilha']);
    assert.deepEqual(normalizeAnswer(null), []);
  });

  test('normalizeConfidence', () => {
    assert.equal(normalizeConfidence('ALTA'), 'alta');
    assert.equal(normalizeConfidence('high'), 'alta');
    assert.equal(normalizeConfidence(0.5), 'media');
    assert.equal(normalizeConfidence(30), 'baixa');
    assert.equal(normalizeConfidence('90%'), 'alta');
    assert.equal(normalizeConfidence('???'), '');
  });

  test('extractJSONText e closeTruncatedJSON', () => {
    assert.equal(extractJSONText('nada aqui'), null);
    assert.equal(closeTruncatedJSON('{"a":[1,2'), '{"a":[1,2]}');
    assert.deepEqual(JSON.parse(closeTruncatedJSON('{"a":"tex')), { a: 'tex' });
  });
});
