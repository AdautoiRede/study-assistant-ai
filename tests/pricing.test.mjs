import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { estimateCost, estimateTokens, findPrice, formatUSD, normalizeModelId } from '../extension/shared/pricing.js';

describe('findPrice', () => {
  test('modelo exato, snapshot com data e prefixo de roteador', () => {
    assert.equal(findPrice('gpt-5.4-mini').input, 0.75);
    assert.equal(findPrice('gpt-5.4-mini-2026-03-17').input, 0.75);
    assert.equal(findPrice('openai/gpt-5.4-nano').input, 0.20);
    assert.equal(findPrice('anthropic/claude-haiku-5.5').output, 0.50);
    assert.equal(findPrice('modelo-desconhecido'), null);
    assert.equal(findPrice(''), null);
  });

  test('preços personalizados têm prioridade e entradas inválidas são ignoradas', () => {
    const overrides = { 'gpt-5.4-mini': { input: 1, output: 2 }, 'meu-modelo': { input: 0.3, output: 0.6 }, ruim: { input: 'x' } };
    assert.equal(findPrice('gpt-5.4-mini', overrides).input, 1);
    assert.equal(findPrice('meu-modelo', overrides).output, 0.6);
    assert.equal(findPrice('ruim', overrides), null);
  });

  test('normalizeModelId', () => {
    assert.equal(normalizeModelId('models/gemini-3.5-flash-lite'), 'gemini-3.5-flash-lite');
    assert.equal(normalizeModelId('Anthropic/Claude-Sonnet-5.5'), 'claude-sonnet-5-5');
  });
});

describe('estimateCost', () => {
  const usage = { inputTokens: 2000, outputTokens: 500 };

  test('calcula pelo preço por milhão de tokens', () => {
    const c = estimateCost({ provider: 'anthropic', model: 'claude-haiku-5-5', usage });
    assert.ok(Math.abs(c.usd - (2000 * 0.10 + 500 * 0.50) / 1e6) < 1e-12);
  });

  test('aplica o multiplicador de contexto longo do Haiku 5.5', () => {
    const c = estimateCost({ provider: 'anthropic', model: 'claude-haiku-5-5', usage: { inputTokens: 120000, outputTokens: 0 } });
    assert.ok(Math.abs(c.usd - 120000 * 0.10 * 5 / 1e6) < 1e-12);
  });

  test('custo zero para Ollama, plano gratuito e modelos :free', () => {
    assert.equal(estimateCost({ provider: 'ollama', model: 'x', usage }).usd, 0);
    assert.equal(estimateCost({ provider: 'gemini', model: 'x', usage, freeTier: { gemini: true } }).label, 'plano gratuito');
    assert.equal(estimateCost({ provider: 'openrouter', model: 'meta/llama:free', usage }).usd, 0);
  });

  test('retorna null quando o preço é desconhecido', () => {
    assert.equal(estimateCost({ provider: 'gemini', model: 'x', usage, freeTier: { gemini: false } }), null);
    assert.equal(estimateCost({ provider: 'openai', model: 'gpt-5.4-mini', usage: null }), null);
  });
});

describe('formatação', () => {
  test('formatUSD', () => {
    assert.equal(formatUSD(null), 'n/d');
    assert.equal(formatUSD(0), 'US$ 0,00');
    assert.equal(formatUSD(0.00001), '< US$ 0,0001');
    assert.equal(formatUSD(0.0123), 'US$ 0,0123');
    assert.equal(formatUSD(12.5), 'US$ 12,50');
  });

  test('estimateTokens (~4 caracteres por token)', () => {
    assert.equal(estimateTokens('a'.repeat(400)), 100);
  });
});
