import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import argon2 from 'argon2';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

export interface StoredRecoveryCode {
  hash: string;
  usedAt: string | null;
}

@Injectable()
export class CryptoService {
  private readonly encryptionKey: Buffer;

  constructor(private readonly config: ConfigService) {
    const rawKey = this.config.get<string>('MFA_ENCRYPTION_KEY', '');
    // Derive an exact 32-byte AES-256 key deterministically via SHA-256
    this.encryptionKey = createHash('sha256').update(rawKey).digest();
  }

  async hashPassword(plain: string): Promise<string> {
    return argon2.hash(plain, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });
  }

  async verifyPassword(hash: string, plain: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, plain);
    } catch {
      return false;
    }
  }

  generateOpaqueToken(bytes = 32): string {
    return randomBytes(bytes).toString('hex');
  }

  sha256Hex(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  encryptSecret(plaintext: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  decryptSecret(payload: string): string {
    const [ivHex, tagHex, dataHex] = payload.split(':');
    if (!ivHex || !tagHex || !dataHex) {
      throw new Error('Invalid encrypted secret payload');
    }
    const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  }

  generateRecoveryCodes(count = 8): { plaintext: string[]; stored: StoredRecoveryCode[] } {
    const plaintext: string[] = [];
    const stored: StoredRecoveryCode[] = [];
    for (let i = 0; i < count; i++) {
      const code = `${randomBytes(2).toString('hex').toUpperCase()}-${randomBytes(2)
        .toString('hex')
        .toUpperCase()}`;
      plaintext.push(code);
      stored.push({ hash: this.sha256Hex(code), usedAt: null });
    }
    return { plaintext, stored };
  }

  consumeRecoveryCode(
    inputCode: string,
    storedCodes: StoredRecoveryCode[],
  ): { matched: boolean; updated: StoredRecoveryCode[] } {
    const trimmed = inputCode.trim().toUpperCase();
    const compactHex = trimmed.replace(/[^0-9A-F]/g, '');
    const normalized =
      compactHex.length === 8 ? `${compactHex.slice(0, 4)}-${compactHex.slice(4)}` : trimmed;
    const candidateHash = Buffer.from(this.sha256Hex(normalized), 'hex');

    let matched = false;
    const updated = storedCodes.map((entry) => {
      if (entry.usedAt !== null || matched) {
        return entry;
      }
      const storedBuf = Buffer.from(entry.hash, 'hex');
      if (storedBuf.length === candidateHash.length && timingSafeEqual(storedBuf, candidateHash)) {
        matched = true;
        return { ...entry, usedAt: new Date().toISOString() };
      }
      return entry;
    });

    return { matched, updated };
  }
}
