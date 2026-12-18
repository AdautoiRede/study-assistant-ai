/**
 * Criptografia das chaves de API (opcional, com senha mestra).
 *
 * - Derivação de chave: PBKDF2-SHA256 (310.000 iterações) + sal aleatório.
 * - Cifra: AES-GCM 256 bits com IV aleatório por valor.
 * - A chave derivada fica apenas em chrome.storage.session (memória, apagada ao
 *   fechar o navegador e inacessível a content scripts).
 * Usa somente a Web Crypto API nativa (sem dependências).
 */

const te = new TextEncoder();
const td = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;

export const DEFAULT_ITERATIONS = 310000;

export function toBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s);
}

export function fromBase64(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function randomBytes(n) {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

export async function deriveKey(passphrase, salt, iterations = DEFAULT_ITERATIONS) {
  const base = await subtle().importKey('raw', te.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  );
}

export async function exportKey(key) {
  return toBase64(await subtle().exportKey('raw', key));
}

export async function importKey(b64) {
  return subtle().importKey('raw', fromBase64(b64), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptString(key, plaintext) {
  const iv = randomBytes(12);
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, key, te.encode(plaintext));
  return { iv: toBase64(iv), ct: toBase64(ct) };
}

export async function decryptString(key, payload) {
  const pt = await subtle().decrypt({ name: 'AES-GCM', iv: fromBase64(payload.iv) }, key, fromBase64(payload.ct));
  return td.decode(pt);
}
