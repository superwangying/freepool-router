import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encryptSecret, decryptSecret, maskSecret, resetKeyCache } from '../src/secret/crypto.js';

const dataDir = mkdtempSync(join(tmpdir(), 'fp-crypto-'));

describe('密钥本地加密（FR-01② AES-256-GCM）', () => {
  it('加解密往返一致', async () => {
    const secret = 'sk-my-platform-api-key-1234567890';
    const enc = await encryptSecret(secret, dataDir);
    expect(enc).not.toContain(secret);
    const dec = await decryptSecret(enc, dataDir);
    expect(dec).toBe(secret);
  });

  it('密文 base64 结构（iv|tag|cipher）且两次加密密文不同', async () => {
    const enc1 = await encryptSecret('same-plain', dataDir);
    const enc2 = await encryptSecret('same-plain', dataDir);
    expect(enc1).not.toBe(enc2); // 随机 IV
    const buf = Buffer.from(enc1, 'base64');
    expect(buf.length).toBeGreaterThan(12 + 16);
  });

  it('密钥文件持久化：重置缓存后仍可解密（重启语义）', async () => {
    const secret = 'persist-me';
    const enc = await encryptSecret(secret, dataDir);
    resetKeyCache();
    expect(await decryptSecret(enc, dataDir)).toBe(secret);
  });

  it('面板脱敏展示', () => {
    expect(maskSecret('sk-abcdefghij')).toBe('sk-a****ghij');
    expect(maskSecret('short')).toBe('****');
  });
});
