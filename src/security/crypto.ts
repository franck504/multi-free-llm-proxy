const MASTER_KEY_BYTES = 32;
const NONCE_BYTES = 12;

export type EncryptedSecret = {
  ciphertext: string;
  nonce: string;
};

export class CryptoConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CryptoConfigError';
  }
}

function toBase64(bytes: Uint8Array) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string, label: string) {
  try {
    const binary = atob(value);
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    throw new CryptoConfigError(`${label} must be valid base64`);
  }
}

async function importMasterKey(masterKey: string) {
  const raw = fromBase64(masterKey, 'MASTER_KEY');
  if (raw.length !== MASTER_KEY_BYTES) throw new CryptoConfigError('MASTER_KEY must decode to exactly 32 bytes');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(plaintext: string, masterKey: string): Promise<EncryptedSecret> {
  const key = await importMasterKey(masterKey);
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce },
    key,
    new TextEncoder().encode(plaintext),
  );
  return { ciphertext: toBase64(new Uint8Array(ciphertext)), nonce: toBase64(nonce) };
}

export async function decryptSecret(encrypted: EncryptedSecret, masterKey: string): Promise<string> {
  const key = await importMasterKey(masterKey);
  const nonce = fromBase64(encrypted.nonce, 'nonce');
  if (nonce.length !== NONCE_BYTES) throw new CryptoConfigError('AES-GCM nonce must be 12 bytes');
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: nonce },
      key,
      fromBase64(encrypted.ciphertext, 'ciphertext'),
    );
    return new TextDecoder().decode(plaintext);
  } catch {
    throw new CryptoConfigError('Unable to decrypt secret');
  }
}

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return toBase64(new Uint8Array(digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function constantTimeEqual(left: string, right: string) {
  const encoder = new TextEncoder();
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  return difference === 0;
}

export async function verifySha256(value: string, expectedHash: string) {
  return constantTimeEqual(await sha256(value), expectedHash);
}
