// Penyimpanan secret di database dengan AES-256-GCM.
// Kunci diturunkan dari SESSION_SECRET, jadi mengganti SESSION_SECRET akan
// membuat secret lama tidak bisa dibaca (harus disimpan ulang lewat UI).
const crypto = require('crypto');

const VERSION = 'v1';
const RAW_PREFIX = 'raw:';

function deriveKey() {
  const secret = String(process.env.SESSION_SECRET || '').trim();
  if (!secret) return null;
  return crypto.createHash('sha256').update(`artikelin-vault:${secret}`).digest();
}

function isAvailable() {
  return Boolean(deriveKey());
}

function encrypt(plain) {
  const value = String(plain ?? '');
  if (!value) return '';
  const key = deriveKey();
  // Tanpa SESSION_SECRET tetap bisa menyimpan, tapi ditandai plaintext.
  if (!key) return `${RAW_PREFIX}${value}`;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [
    VERSION,
    iv.toString('base64'),
    cipher.getAuthTag().toString('base64'),
    encrypted.toString('base64'),
  ].join(':');
}

function decrypt(stored) {
  const value = String(stored ?? '');
  if (!value) return '';
  if (value.startsWith(RAW_PREFIX)) return value.slice(RAW_PREFIX.length);
  const parts = value.split(':');
  if (parts.length !== 4 || parts[0] !== VERSION) return '';
  const key = deriveKey();
  if (!key) return '';
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parts[1], 'base64'));
    decipher.setAuthTag(Buffer.from(parts[2], 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function maskHint(value) {
  const v = String(value || '');
  if (!v) return '';
  return v.length <= 4 ? '••••' : `••••${v.slice(-4)}`;
}

module.exports = { isAvailable, encrypt, decrypt, maskHint };
