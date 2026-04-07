import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const MAGIC_HEADER = 'VENC001';
const PBKDF2_ITERATIONS = 100000;
const KEY_LENGTH = 32;
const IV_LENGTH = 12;
const SALT_LENGTH = 16;
const HEADER_SIZE = 8 + SALT_LENGTH + 16 + 4 + IV_LENGTH;

export function deriveKey(password, salt) {
  return crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, KEY_LENGTH, 'sha256');
}

export function generateKeyVerificationHash(key) {
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
}

export function parseEncFileHeader(filePath) {
  const fd = fs.openSync(filePath, 'r');
  
  try {
    const magicBuffer = Buffer.alloc(8);
    fs.readSync(fd, magicBuffer, 0, 8, 0);
    const magic = magicBuffer.toString('ascii');
    
    if (magic !== MAGIC_HEADER) {
      throw new Error('Invalid file format: magic header mismatch');
    }
    
    const salt = Buffer.alloc(SALT_LENGTH);
    fs.readSync(fd, salt, 0, SALT_LENGTH, 8);
    
    const keyVerificationBuffer = Buffer.alloc(16);
    fs.readSync(fd, keyVerificationBuffer, 0, 16, 8 + SALT_LENGTH);
    const keyVerification = keyVerificationBuffer.toString('hex');
    
    const metadataLenBuffer = Buffer.alloc(4);
    fs.readSync(fd, metadataLenBuffer, 0, 4, 8 + SALT_LENGTH + 16);
    const metadataLen = metadataLenBuffer.readUInt32BE(0);
    
    const metadataIv = Buffer.alloc(IV_LENGTH);
    fs.readSync(fd, metadataIv, 0, IV_LENGTH, 8 + SALT_LENGTH + 16 + 4);
    
    return {
      salt,
      keyVerification,
      metadataLen,
      metadataIv,
      headerSize: HEADER_SIZE
    };
  } finally {
    fs.closeSync(fd);
  }
}

export function verifyPassword(filePath, password) {
  const header = parseEncFileHeader(filePath);
  const key = deriveKey(password, header.salt);
  const verificationHash = generateKeyVerificationHash(key);
  
  return verificationHash === header.keyVerification;
}

export function getFileInfo(filePath) {
  const stats = fs.statSync(filePath);
  const header = parseEncFileHeader(filePath);
  
  return {
    size: stats.size,
    keyVerification: header.keyVerification,
    headerSize: header.headerSize,
    metadataLen: header.metadataLen
  };
}

export function generateTempKey() {
  return crypto.randomBytes(KEY_LENGTH);
}

export function encryptDEK(dek, masterKey, iv) {
  const cipher = crypto.createCipheriv('aes-256-gcm', masterKey, iv, { authTagLength: 16 });
  const encrypted = Buffer.concat([cipher.update(dek), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([encrypted, authTag]);
}

export function decryptDEK(encryptedDek, masterKey, iv) {
  const authTag = encryptedDek.slice(-16);
  const encrypted = encryptedDek.slice(0, -16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', masterKey, iv, { authTagLength: 16 });
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]);
}

export function readFileChunk(filePath, start, length) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, start);
    return buffer;
  } finally {
    fs.closeSync(fd);
  }
}

export function getEncryptedChunkRange(filePath, chunkIndex, chunkSize = 256 * 1024) {
  const header = parseEncFileHeader(filePath);
  const encryptedChunkSize = chunkSize + 16;
  const dataStartOffset = header.headerSize + header.metadataLen + IV_LENGTH;
  
  const start = dataStartOffset + (chunkIndex * encryptedChunkSize);
  const end = start + encryptedChunkSize - 1;
  
  return { start, end, size: encryptedChunkSize };
}

export function getVideoFiles(videosDir) {
  if (!fs.existsSync(videosDir)) {
    return [];
  }
  
  const files = fs.readdirSync(videosDir);
  return files
    .filter(f => f.endsWith('.enc'))
    .map(f => {
      const filePath = path.join(videosDir, f);
      const info = getFileInfo(filePath);
      return {
        id: path.basename(f, '.enc'),
        name: f,
        size: info.size,
        keyVerification: info.keyVerification
      };
    });
}
