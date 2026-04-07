import { Router } from 'express';
import { verifyPassword, deriveKey, generateKeyVerificationHash, parseEncFileHeader, readFileChunk } from '../services/crypto.js';
import { createSession, storeTempKey, getTempKey, generateToken, verifyToken } from '../services/auth.js';
import path from 'path';
import fs from 'fs';

const router = Router();

const VIDEOS_DIR = path.join(process.cwd(), 'videos');
const MASTER_KEY = process.env.MASTER_KEY || 'default-master-key-change-in-production';

router.post('/verify', async (req, res) => {
  try {
    const { key, videoId } = req.body;
    
    if (!key) {
      return res.status(400).json({ error: 'Key is required' });
    }
    
    if (!videoId) {
      return res.status(400).json({ error: 'Video ID is required' });
    }
    
    const videoPath = path.join(VIDEOS_DIR, `${videoId}.enc`);
    if (!fs.existsSync(videoPath)) {
      return res.status(404).json({ error: 'Video not found' });
    }
    
    const isValid = verifyPassword(videoPath, key);
    
    if (!isValid) {
      return res.status(401).json({ error: 'Invalid key' });
    }
    
    const header = parseEncFileHeader(videoPath);
    const fileKey = deriveKey(key, header.salt);
    const keyVerification = generateKeyVerificationHash(fileKey);
    
    const session = createSession('user', keyVerification);
    
    storeTempKey(session.sessionId, videoId, fileKey, header.metadataIv);
    
    res.json({
      success: true,
      token: session.token,
      expiresIn: session.expiresIn
    });
  } catch (error) {
    console.error('Auth verify error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/key', async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'No token provided' });
    }
    
    const token = authHeader.slice(7);
    const decoded = verifyToken(token);
    
    if (!decoded) {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
    
    const { videoId } = req.body;
    
    if (!videoId) {
      return res.status(400).json({ error: 'Video ID is required' });
    }
    
    const keyData = getTempKey(decoded.sessionId, videoId);
    
    if (!keyData) {
      return res.status(404).json({ error: 'Key not found or expired' });
    }
    
    const videoPath = path.join(VIDEOS_DIR, `${videoId}.enc`);
    const header = parseEncFileHeader(videoPath);
    
    const baseIvBuffer = Buffer.alloc(12);
    const fd = fs.openSync(videoPath, 'r');
    fs.readSync(fd, baseIvBuffer, 0, 12, header.headerSize + header.metadataLen);
    fs.closeSync(fd);
    
    res.json({
      dek: keyData.dek.toString('base64'),
      iv: baseIvBuffer.toString('base64'),
      expiresIn: 3600
    });
  } catch (error) {
    console.error('Get key error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
