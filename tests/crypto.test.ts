import { describe, expect, it } from 'vitest';
import { constantTimeEqual, decryptSecret, encryptSecret, sha256, verifySha256 } from '../src/security/crypto';

const masterKey = btoa('01234567890123456789012345678901');
const otherMasterKey = btoa('abcdefghijklmnopqrstuvwxyz123456');

describe('WebCrypto secret primitives', () => {
  it('encrypts and decrypts a secret with an authenticated unique nonce', async () => {
    const first = await encryptSecret('provider-api-key', masterKey);
    const second = await encryptSecret('provider-api-key', masterKey);

    expect(first.nonce).not.toBe(second.nonce);
    expect(first.ciphertext).not.toContain('provider-api-key');
    expect(await decryptSecret(first, masterKey)).toBe('provider-api-key');
    expect(await decryptSecret(second, masterKey)).toBe('provider-api-key');
  });

  it('rejects a wrong master key without returning plaintext', async () => {
    const encrypted = await encryptSecret('sensitive-value', masterKey);
    await expect(decryptSecret(encrypted, otherMasterKey)).rejects.toThrow('Unable to decrypt secret');
  });

  it('hashes access tokens and verifies them without storing the token', async () => {
    const hash = await sha256('access-token-value');
    expect(hash).not.toContain('access-token-value');
    expect(await verifySha256('access-token-value', hash)).toBe(true);
    expect(await verifySha256('different-token', hash)).toBe(false);
  });

  it('compares strings without an early length-based return', () => {
    expect(constantTimeEqual('same', 'same')).toBe(true);
    expect(constantTimeEqual('same', 'different')).toBe(false);
    expect(constantTimeEqual('same', 'sam')).toBe(false);
  });
});
