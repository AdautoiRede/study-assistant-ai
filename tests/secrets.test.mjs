import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createSecretStore, LockedError } from '../extension/shared/secrets.js';
import { decryptString, deriveKey, encryptString, randomBytes } from '../extension/shared/crypto.js';
import { memoryArea } from './helpers.mjs';

// Iterações reduzidas apenas para o teste ficar rápido
const make = () => {
  const local = memoryArea();
  const session = memoryArea();
  return { local, session, store: createSecretStore({ local, session, iterations: 1000 }) };
};

describe('crypto', () => {
  test('cifra e decifra com AES-GCM (IV diferente a cada vez)', async () => {
    const key = await deriveKey('senha-forte', randomBytes(16), 1000);
    const a = await encryptString(key, 'sk-segredo');
    const b = await encryptString(key, 'sk-segredo');
    assert.notEqual(a.ct, b.ct);
    assert.equal(await decryptString(key, a), 'sk-segredo');
  });

  test('chave errada não decifra', async () => {
    const salt = randomBytes(16);
    const payload = await encryptString(await deriveKey('certa', salt, 1000), 'x');
    await assert.rejects(decryptString(await deriveKey('errada', salt, 1000), payload));
  });
});

describe('createSecretStore', () => {
  test('salva, lê, mascara e remove chaves', async () => {
    const { store } = make();
    await store.setKey('openai', '  sk-1234567890abcd  ');
    assert.equal(await store.getKey('openai'), 'sk-1234567890abcd');
    assert.equal(await store.hint('openai'), '…abcd');
    assert.deepEqual((await store.status()).configured, { openai: true });
    await store.setKey('openai', '');
    assert.equal(await store.getKey('openai'), '');
  });

  test('senha mestra: cifra, bloqueia, desbloqueia e desativa', async () => {
    const { store, local } = make();
    await store.setKey('anthropic', 'sk-ant-segredo');
    await store.enableEncryption('minha-senha-123');

    const raw = JSON.stringify(local._data);
    assert.ok(!raw.includes('sk-ant-segredo'), 'a chave não pode ficar em texto puro');
    assert.equal(await store.getKey('anthropic'), 'sk-ant-segredo', 'continua desbloqueada na sessão atual');

    await store.lock();
    assert.deepEqual(await store.status(), { encrypted: true, locked: true, configured: { anthropic: true } });
    await assert.rejects(store.getKey('anthropic'), LockedError);
    await assert.rejects(store.setKey('openai', 'x'), LockedError);
    assert.equal(await store.hint('anthropic'), '…(bloqueada)');

    await assert.rejects(store.unlock('senha-errada'), /incorreta/);
    await store.unlock('minha-senha-123');
    assert.equal(await store.getKey('anthropic'), 'sk-ant-segredo');

    await store.setKey('openai', 'sk-novo');
    assert.ok(!JSON.stringify(local._data).includes('sk-novo'));

    await store.disableEncryption('minha-senha-123');
    assert.equal((await store.status()).encrypted, false);
    assert.equal(await store.getKey('openai'), 'sk-novo');
  });

  test('rejeita senha mestra curta', async () => {
    const { store } = make();
    await assert.rejects(store.enableEncryption('123'), /pelo menos 8/);
  });
});
