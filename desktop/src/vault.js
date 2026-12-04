'use strict';
/**
 * Encryption at rest for the database file.
 *
 * The database already lives entirely in memory while the app runs (sql.js loads the whole file
 * into a WebAssembly heap), so sealing it on disk costs nothing extra: read the file, decrypt,
 * hand the bytes to SQLite; on save, export, encrypt, write. Plaintext never touches the disk.
 *
 * This is a container, not a replacement for SQLCipher. It protects the file at rest - a stolen
 * laptop, a copied backup, a synced folder - which is the actual exposure. It does not protect a
 * running app from a process that can already read its memory, and no file-level scheme can.
 *
 * Format: "CKV1" + iv(12) + ciphertext + GCM tag(16), AES-256-GCM with a 32-byte key.
 */

const crypto = require('crypto');

const MAGIC = Buffer.from('CKV1', 'utf8');
const IV_LEN = 12;
const TAG_LEN = 16;
const KEY_LEN = 32;

function generateKey() {
  return crypto.randomBytes(KEY_LEN);
}

function keyFromString(s) {
  const buf = Buffer.from(String(s || ''), 'base64');
  if (buf.length !== KEY_LEN) throw new Error('The key must be 32 bytes, base64 encoded.');
  return buf;
}

function isEncrypted(buf) {
  return Buffer.isBuffer(buf) && buf.length > MAGIC.length + IV_LEN + TAG_LEN
    && buf.slice(0, MAGIC.length).equals(MAGIC);
}

function isPlainSqlite(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 16 && buf.slice(0, 15).toString('utf8') === 'SQLite format 3';
}

function encryptBuffer(plain, key) {
  if (!Buffer.isBuffer(key) || key.length !== KEY_LEN) throw new Error('encryptBuffer needs a 32-byte key.');
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, iv, body, cipher.getAuthTag()]);
}

function decryptBuffer(sealed, key) {
  if (!isEncrypted(sealed)) throw new Error('This file is not a CashKhata encrypted database.');
  if (!Buffer.isBuffer(key) || key.length !== KEY_LEN) throw new Error('decryptBuffer needs a 32-byte key.');
  const iv = sealed.slice(MAGIC.length, MAGIC.length + IV_LEN);
  const tag = sealed.slice(sealed.length - TAG_LEN);
  const body = sealed.slice(MAGIC.length + IV_LEN, sealed.length - TAG_LEN);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(body), decipher.final()]);
  } catch (e) {
    throw new Error('The database could not be opened: wrong key, or the file has been altered.');
  }
}

module.exports = {
  MAGIC, KEY_LEN, generateKey, keyFromString, isEncrypted, isPlainSqlite, encryptBuffer, decryptBuffer
};
