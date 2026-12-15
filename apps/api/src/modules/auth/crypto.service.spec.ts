import { ConfigService } from '@nestjs/config';
import { CryptoService } from './crypto.service';

describe('CryptoService', () => {
  const mockConfig = {
    get: jest.fn((key: string, fallback?: string) => {
      if (key === 'MFA_ENCRYPTION_KEY') {
        return 'test-mfa-encryption-key-minimum-32-characters';
      }
      return fallback;
    }),
  } as unknown as ConfigService;

  const crypto = new CryptoService(mockConfig);

  it('hashes and verifies passwords with Argon2id', async () => {
    const hash = await crypto.hashPassword('CorrectHorseBatteryStaple!2026');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await crypto.verifyPassword(hash, 'CorrectHorseBatteryStaple!2026')).toBe(true);
    expect(await crypto.verifyPassword(hash, 'wrong-password')).toBe(false);
  });

  it('encrypts and decrypts TOTP secrets using AES-256-GCM', () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    const encrypted = crypto.encryptSecret(secret);
    expect(encrypted).not.toContain(secret);
    expect(crypto.decryptSecret(encrypted)).toBe(secret);
  });

  it('generates and enforces single-use recovery codes (case-insensitive, optional hyphen)', () => {
    const { plaintext, stored } = crypto.generateRecoveryCodes(4);
    expect(plaintext).toHaveLength(4);
    expect(stored).toHaveLength(4);

    const compactLower = `  ${plaintext[0]!.replace('-', '').toLowerCase()}  `;
    const firstUse = crypto.consumeRecoveryCode(compactLower, stored);
    expect(firstUse.matched).toBe(true);

    // Reusing the exact same code must fail
    const replayUse = crypto.consumeRecoveryCode(plaintext[0]!, firstUse.updated);
    expect(replayUse.matched).toBe(false);
  });
});
