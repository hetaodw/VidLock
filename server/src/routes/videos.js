import { Router } from 'express';
import { getVideoFiles, parseEncFileHeader, readFileChunk, getEncryptedChunkRange } from '../services/crypto.js';
import { verifyToken } from '../services/auth.js';
import path from 'path';
import fs from 'fs';

const router = Router();

const VIDEOS_DIR = path.join(process.cwd(), 'videos');
const CHUNK_SIZE = 256 * 1024;

router.get('/', async (req, res) => {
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
    
    const videos = getVideoFiles(VIDEOS_DIR);
    res.json({ videos });
  } catch (error) {
    console.error('Get videos error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/:id/info', async (req, res) => {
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
    
    const { id } = req.params;
    const videoPath = path.join(VIDEOS_DIR, `${id}.enc`);
    
    if (!fs.existsSync(videoPath)) {
      return res.status(404).json({ error: 'Video not found' });
    }
    
    const stats = fs.statSync(videoPath);
    const header = parseEncFileHeader(videoPath);
    
    const fd = fs.openSync(videoPath, 'r');
    const encryptedMetadata = Buffer.alloc(header.metadataLen);
    fs.readSync(fd, encryptedMetadata, 0, header.metadataLen, header.headerSize);
    fs.closeSync(fd);
    
    res.json({
      id,
      size: stats.size,
      headerSize: header.headerSize,
      metadataLen: header.metadataLen,
      chunkSize: CHUNK_SIZE,
      totalChunks: Math.ceil((stats.size - header.headerSize - header.metadataLen - 12) / (CHUNK_SIZE + 16))
    });
  } catch (error) {
    console.error('Get video info error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/:id/stream', async (req, res) => {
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
    
    const { id } = req.params;
    const videoPath = path.join(VIDEOS_DIR, `${id}.enc`);
    
    if (!fs.existsSync(videoPath)) {
      return res.status(404).json({ error: 'Video not found' });
    }
    
    const stats = fs.statSync(videoPath);
    const fileSize = stats.size;
    
    const range = req.headers.range;
    
    if (!range) {
      res.setHeader('Content-Length', fileSize);
      res.setHeader('Content-Type', 'application/octet-stream');
      fs.createReadStream(videoPath).pipe(res);
      return;
    }
    
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    
    if (start >= fileSize || end >= fileSize || start > end) {
      return res.status(416).json({ error: 'Requested range not satisfiable' });
    }
    
    const chunkSize = end - start + 1;
    
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', chunkSize);
    res.setHeader('Content-Type', 'application/octet-stream');
    
    const fd = fs.openSync(videoPath, 'r');
    const buffer = Buffer.alloc(chunkSize);
    fs.readSync(fd, buffer, 0, chunkSize, start);
    fs.closeSync(fd);
    
    res.send(buffer);
  } catch (error) {
    console.error('Stream video error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
