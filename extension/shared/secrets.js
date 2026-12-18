/**
 * Armazenamento das chaves de API.
 *
 * Por padrão as chaves ficam em chrome.storage.local, que é acessível somente
 * pela própria extensão (páginas web não conseguem lê-lo). Opcionalmente o
 * usuário pode ativar uma senha mestra: as chaves passam a ser cifradas com
 * AES-GCM e a chave de sessão fica só em memória (chrome.storage.session).
 *
 * As chaves nunca são enviadas a nenhum lugar além da API do próprio provedor.
 */
import {
  DEFAULT_ITERATIONS, decryptString, deriveKey, encryptString, exportKey, fromBase64, importKey,
  randomBytes, toBase64,
} from './crypto.js';
import { STORAGE_KEYS } from './settings.js';

const CHECK_VALUE = 'study-assistant-ai:ok';

export class LockedError extends Error {
  constructor() {
    super('As chaves de API estão protegidas por senha mestra. Desbloqueie para continuar.');
    this.name = 'LockedError';
    this.code = 'locked';
  }
}

/**
 * @param {{local: chrome.storage.StorageArea, session: chrome.storage.StorageArea, iterations?: number}} deps
 */
export function createSecretStore({ local, session, iterations = DEFAULT_ITERATIONS }) {
  const K = STORAGE_KEYS.secrets;
  const S = STORAGE_KEYS.sessionKey;

  async function read() {
    const r = await local.get(K);
    const v = r[K];
    return v && typeof v === 'object' ? v : { version: 1, encrypted: false, values: {} };
  }
  async function write(v) {
    await local.set({ [K]: v });
  }
  async function sessionKey() {
    const r = await session.get(S);
    return r[S] ? importKey(r[S]) : null;
  }

  async function status() {
    const s = await read();
    const r = s.encrypted ? await session.get(S) : {};
    return {
      encrypted: !!s.encrypted,
      locked: !!s.encrypted && !r[S],
      configured: Object.fromEntries(Object.keys(s.values || {}).map((k) => [k, true])),
    };
  }

  async function getKey(provider) {
    const s = await read();
    const v = (s.values || {})[provider];
    if (!v) return '';
    if (!s.encrypted) return v;
    const key = await sessionKey();
    if (!key) throw new LockedError();
    return decryptString(key, v);
  }

  async function setKey(provider, apiKey) {
    const s = await read();
    s.values = s.values || {};
    const trimmed = String(apiKey || '').trim();
    if (!trimmed) {
      delete s.values[provider];
    } else if (s.encrypted) {
      const key = await sessionKey();
      if (!key) throw new LockedError();
      s.values[provider] = await encryptString(key, trimmed);
    } else {
      s.values[provider] = trimmed;
    }
    await write(s);
  }

  /** Últimos 4 caracteres da chave, para exibição. */
  async function hint(provider) {
    try {
      const k = await getKey(provider);
      return k ? `…${k.slice(-4)}` : '';
    } catch (err) {
      if (err instanceof LockedError) return '…(bloqueada)';
      throw err;
    }
  }

  async function enableEncryption(passphrase) {
    if (String(passphrase || '').length < 8) throw new Error('A senha mestra deve ter pelo menos 8 caracteres.');
    const s = await read();
    if (s.encrypted) throw new Error('A proteção por senha já está ativa.');
    const salt = randomBytes(16);
    const key = await deriveKey(passphrase, salt, iterations);
    const values = {};
    for (const [p, v] of Object.entries(s.values || {})) values[p] = await encryptString(key, v);
    await write({
      version: 1,
      encrypted: true,
      kdf: { name: 'PBKDF2-SHA256', salt: toBase64(salt), iterations },
      check: await encryptString(key, CHECK_VALUE),
      values,
    });
    await session.set({ [S]: await exportKey(key) });
  }

  async function deriveAndVerify(passphrase) {
    const s = await read();
    if (!s.encrypted) return null;
    const key = await deriveKey(passphrase, fromBase64(s.kdf.salt), s.kdf.iterations);
    let ok = false;
    try {
      ok = (await decryptString(key, s.check)) === CHECK_VALUE;
    } catch (_) {
      ok = false;
    }
    if (!ok) throw new Error('Senha mestra incorreta.');
    return key;
  }

  async function unlock(passphrase) {
    const key = await deriveAndVerify(passphrase);
    if (key) await session.set({ [S]: await exportKey(key) });
    return true;
  }

  async function lock() {
    await session.remove(S);
  }

  async function disableEncryption(passphrase) {
    const key = await deriveAndVerify(passphrase);
    if (!key) return;
    const s = await read();
    const values = {};
    for (const [p, v] of Object.entries(s.values || {})) values[p] = await decryptString(key, v);
    await write({ version: 1, encrypted: false, values });
    await session.remove(S);
  }

  async function clearAll() {
    await local.remove(K);
    await session.remove(S);
  }

  return { status, getKey, setKey, hint, enableEncryption, unlock, lock, disableEncryption, clearAll };
}
