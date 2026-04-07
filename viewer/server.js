import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import { exec } from 'child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const KEY_LENGTH = 32;
const PBKDF2_ITERATIONS = 100000;
const MAGIC_HEADER = 'VENC003';

const LICENSES_DIR = path.join(__dirname, 'licenses');
const VIDEOS_DIR = path.join(__dirname, 'videos');

if (!fs.existsSync(LICENSES_DIR)) {
  fs.mkdirSync(LICENSES_DIR, { recursive: true });
}
if (!fs.existsSync(VIDEOS_DIR)) {
  fs.mkdirSync(VIDEOS_DIR, { recursive: true });
}

function decryptLicense(licenseKey, masterKey) {
  try {
    const licenseBuffer = Buffer.from(licenseKey, 'base64url');
    const iv = licenseBuffer.slice(0, IV_LENGTH);
    const encrypted = licenseBuffer.slice(IV_LENGTH, -AUTH_TAG_LENGTH);
    const authTag = licenseBuffer.slice(-AUTH_TAG_LENGTH);
    
    const decipher = crypto.createDecipheriv('aes-256-gcm', masterKey, iv, { authTagLength: 16 });
    decipher.setAuthTag(authTag);
    
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return JSON.parse(decrypted.toString());
  } catch (error) {
    return null;
  }
}

function deriveKey(videoKey, salt) {
  return crypto.pbkdf2Sync(videoKey, salt, PBKDF2_ITERATIONS, KEY_LENGTH, 'sha256');
}

const MIME_TYPES = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.enc': 'application/octet-stream'
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  
  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return;
  }
  
  if (url.pathname === '/api/verify-license' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const { licenseKey } = JSON.parse(body);
        
        if (!licenseKey) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'License key required' }));
          return;
        }
        
        const masterKey = crypto.scryptSync('video-player-2024', 'license-verify', 32);
        const licenseData = decryptLicense(licenseKey, masterKey);
        
        if (!licenseData) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid license key' }));
          return;
        }
        
        if (licenseData.expiresAt && Date.now() > licenseData.expiresAt) {
          res.writeHead(410, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'License expired', expiresAt: licenseData.expiresAt }));
          return;
        }
        
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          valid: true,
          videoId: licenseData.videoId,
          dek: licenseData.dek,
          expiresAt: licenseData.expiresAt,
          licenseId: licenseData.licenseId
        }));
      } catch (error) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Server error' }));
      }
    });
    return;
  }
  
  if (url.pathname === '/api/video-info' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const { videoPath } = JSON.parse(body);
        
        if (!fs.existsSync(videoPath)) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Video not found' }));
          return;
        }
        
        const fd = fs.openSync(videoPath, 'r');
        const headerBuffer = Buffer.alloc(8 + 16 + 32 + 4);
        fs.readSync(fd, headerBuffer, 0, headerBuffer.length, 0);
        fs.closeSync(fd);
        
        const magic = headerBuffer.slice(0, 8).toString('ascii');
        if (magic !== MAGIC_HEADER) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid video format' }));
          return;
        }
        
        const videoId = headerBuffer.slice(8 + 16, 8 + 16 + 32).toString('hex');
        const metadataLen = headerBuffer.readUInt32BE(8 + 16 + 32);
        
        const stat = fs.statSync(videoPath);
        
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          videoId,
          size: stat.size,
          metadataLen,
          headerSize: 8 + 16 + 32 + 4 + metadataLen + IV_LENGTH
        }));
      } catch (error) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Server error' }));
      }
    });
    return;
  }
  
  if (url.pathname === '/api/stream' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const { videoPath, start, end } = JSON.parse(body);
        
        if (!fs.existsSync(videoPath)) {
          res.writeHead(404);
          res.end();
          return;
        }
        
        const fd = fs.openSync(videoPath, 'r');
        const length = end - start + 1;
        const buffer = Buffer.alloc(length);
        fs.readSync(fd, buffer, 0, length, start);
        fs.closeSync(fd);
        
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(buffer);
      } catch (error) {
        res.writeHead(500);
        res.end();
      }
    });
    return;
  }
  
  if (url.pathname === '/api/list-licenses' && req.method === 'GET') {
    const files = fs.readdirSync(LICENSES_DIR).filter(f => f.endsWith('.license'));
    const licenses = files.map(f => ({
      name: f,
      path: path.join(LICENSES_DIR, f)
    }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ licenses }));
    return;
  }
  
  if (url.pathname === '/api/list-videos' && req.method === 'GET') {
    const files = fs.readdirSync(VIDEOS_DIR).filter(f => f.endsWith('.enc'));
    const videos = files.map(f => ({
      name: f,
      path: path.join(VIDEOS_DIR, f)
    }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ videos }));
    return;
  }
  
  let filePath = url.pathname;
  if (filePath === '/') {
    filePath = '/index.html';
  }
  
  const fullPath = path.join(__dirname, 'public', filePath);
  
  fs.readFile(fullPath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    
    const ext = path.extname(filePath);
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    
    res.writeHead(200, { 'Content-Type': contentType });
    res.end(data);
  });
});

server.listen(PORT, () => {
  console.log(`\n╔══════════════════════════════════════════════════════════╗`);
  console.log(`║          视频加密播放系统 - 用户端                        ║`);
  console.log(`╚══════════════════════════════════════════════════════════╝`);
  console.log(`\n播放器地址: http://localhost:${PORT}`);
  console.log(`\n许可证目录: ${LICENSES_DIR}`);
  console.log(`视频目录: ${VIDEOS_DIR}`);
  console.log(`\n提示: 将许可证文件(.license)放入 licenses 目录`);
  console.log(`      将加密视频(.enc)放入 videos 目录`);
  
  setTimeout(() => {
    const platform = process.platform;
    let command;
    if (platform === 'win32') {
      command = `start http://localhost:${PORT}`;
    } else if (platform === 'darwin') {
      command = `open http://localhost:${PORT}`;
    } else {
      command = `xdg-open http://localhost:${PORT}`;
    }
    exec(command);
  }, 1000);
});
