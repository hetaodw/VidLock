import jwt from 'jsonwebtoken';
import crypto from 'crypto';

const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const JWT_EXPIRES_IN = '1h';
const TEMP_KEY_EXPIRES_IN = 3600;

const activeKeys = new Map();

export function generateToken(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
}

export function verifyToken(token) {
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch (error) {
    return null;
  }
}

export function createSession(userId, keyVerification) {
  const sessionId = crypto.randomBytes(16).toString('hex');
  const token = generateToken({
    sessionId,
    userId,
    keyVerification
  });
  
  return {
    token,
    expiresIn: JWT_EXPIRES_IN,
    sessionId
  };
}

export function storeTempKey(sessionId, videoId, dek, baseIv) {
  const keyId = `${sessionId}:${videoId}`;
  activeKeys.set(keyId, {
    dek,
    baseIv,
    createdAt: Date.now(),
    expiresAt: Date.now() + (TEMP_KEY_EXPIRES_IN * 1000)
  });
  
  setTimeout(() => {
    activeKeys.delete(keyId);
  }, TEMP_KEY_EXPIRES_IN * 1000);
}

export function getTempKey(sessionId, videoId) {
  const keyId = `${sessionId}:${videoId}`;
  const keyData = activeKeys.get(keyId);
  
  if (!keyData) {
    return null;
  }
  
  if (Date.now() > keyData.expiresAt) {
    activeKeys.delete(keyId);
    return null;
  }
  
  return keyData;
}

export function revokeTempKey(sessionId, videoId) {
  const keyId = `${sessionId}:${videoId}`;
  activeKeys.delete(keyId);
}

export function cleanupExpiredKeys() {
  const now = Date.now();
  for (const [keyId, keyData] of activeKeys.entries()) {
    if (now > keyData.expiresAt) {
      activeKeys.delete(keyId);
    }
  }
}

setInterval(cleanupExpiredKeys, 60000);
