/**
 * 密钥本地加密存储（FR-01②，借鉴 FreeLLMAPI AES-256-GCM 实践）
 * 主密钥生成于数据目录 keyfile，文件系统权限收紧；零遥测，数据不出本机。
 */
import { webcrypto as crypto } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';

const ALGO = 'AES-GCM';
const IV_BYTES = 12;
const KEY_BYTES = 32;

let cachedKey: Uint8Array<ArrayBuffer> | null = null;

function asBufferView(u8: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength)) as Uint8Array<ArrayBuffer>;
}

/** 获取或生成主密钥（32 字节），存于 <dataDir>/master.key */
function getMasterKey(dataDir: string): Uint8Array<ArrayBuffer> {
  if (cachedKey) return cachedKey;
  mkdirSync(dataDir, { recursive: true });
  const keyFile = join(dataDir, 'master.key');
  if (existsSync(keyFile)) {
    // keyfile 存的是 hex 文本，需解析回 32 字节原始密钥
    const key = new Uint8Array(Buffer.from(readFileSync(keyFile).toString('utf-8'), 'hex'));
    cachedKey = key;
    return key;
  }
  const key = new Uint8Array(new ArrayBuffer(KEY_BYTES));
  crypto.getRandomValues(key);
  // 存 hex 文本，便于跨工具恢复；收紧权限（Windows 上 chmod 是 best-effort）
  writeFileSync(keyFile, Buffer.from(key).toString('hex'), { mode: 0o600 });
  try { chmodSync(keyFile, 0o600); } catch { /* Windows 忽略 */ }
  cachedKey = key;
  return key;
}

/** AES-256-GCM 加密 → base64(iv|tag|ciphertext) */
export async function encryptSecret(plaintext: string, dataDir: string): Promise<string> {
  const key = getMasterKey(dataDir);
  const iv = new Uint8Array(new ArrayBuffer(IV_BYTES));
  crypto.getRandomValues(iv);
  const cryptoKey = await crypto.subtle.importKey('raw', key, ALGO, false, ['encrypt']);
  const enc = await crypto.subtle.encrypt(
    { name: ALGO, iv },
    cryptoKey,
    new TextEncoder().encode(plaintext),
  );
  const cipher = new Uint8Array(enc);
  // GCM subtle 输出已含 tag 尾部（16 字节），与 WebCrypto 语义一致
  const packed = new Uint8Array(new ArrayBuffer(IV_BYTES + cipher.length));
  packed.set(iv, 0);
  packed.set(cipher, IV_BYTES);
  return Buffer.from(packed).toString('base64');
}

/** 解密；密文损坏或主密钥不匹配时抛错（密钥失效 → 源转停用） */
export async function decryptSecret(packed: string, dataDir: string): Promise<string> {
  const key = getMasterKey(dataDir);
  const buf = asBufferView(new Uint8Array(Buffer.from(packed, 'base64')));
  const iv = buf.slice(0, IV_BYTES);
  const cipher = buf.slice(IV_BYTES);
  const cryptoKey = await crypto.subtle.importKey('raw', key, ALGO, false, ['decrypt']);
  const dec = await crypto.subtle.decrypt({ name: ALGO, iv }, cryptoKey, cipher);
  return new TextDecoder().decode(dec);
}

/** 测试/换库用：重置内存缓存（不删 keyfile） */
export function resetKeyCache(): void {
  cachedKey = null;
}

/** 面板脱敏展示（共享规则：密钥安全） */
export function maskSecret(plain: string): string {
  if (plain.length <= 8) return '****';
  return plain.slice(0, 4) + '****' + plain.slice(-4);
}
