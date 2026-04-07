import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const MASTER_KEY = process.env.MASTER_KEY || 'default-master-key-change-in-production';

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

function decryptDEK(encryptedData, masterKey, iv) {
  const authTag = encryptedData.slice(-AUTH_TAG_LENGTH);
  const encrypted = encryptedData.slice(0, -AUTH_TAG_LENGTH);
  const decipher = crypto.createDecipheriv('aes-256-gcm', masterKey, iv, { authTagLength: 16 });
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]);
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
  let filePath = url.pathname;
  
  if (filePath === '/') {
    filePath = '/index.html';
  }
  
  if (filePath === '/api/decrypt-token') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const { token } = JSON.parse(body);
        
        if (!token) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Token required' }));
          return;
        }
        
        const tokenBuffer = Buffer.from(token, 'base64url');
        const iv = tokenBuffer.slice(0, IV_LENGTH);
        const encryptedData = tokenBuffer.slice(IV_LENGTH);
        
        const masterKeyBuffer = Buffer.from(MASTER_KEY.padEnd(32).slice(0, 32));
        const decryptedJson = decryptDEK(encryptedData, masterKeyBuffer, iv);
        const keyData = JSON.parse(decryptedJson.toString());
        
        if (keyData.expiresAt && Date.now() > keyData.expiresAt) {
          res.writeHead(410, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Token expired' }));
          return;
        }
        
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          videoId: keyData.videoId,
          dek: keyData.dek,
          baseIv: keyData.baseIv
        }));
      } catch (error) {
        console.error('Token decrypt error:', error);
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid token' }));
      }
    });
    return;
  }
  
  if (filePath.startsWith('/videos/')) {
    const videoPath = path.join(__dirname, filePath);
    
    if (!fs.existsSync(videoPath)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    
    const stat = fs.statSync(videoPath);
    const range = req.headers.range;
    
    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
      const chunkSize = end - start + 1;
      
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': 'application/octet-stream'
      });
      
      const fd = fs.openSync(videoPath, 'r');
      const buffer = Buffer.alloc(chunkSize);
      fs.readSync(fd, buffer, 0, chunkSize, start);
      fs.closeSync(fd);
      res.end(buffer);
    } else {
      res.writeHead(200, {
        'Content-Length': stat.size,
        'Content-Type': 'application/octet-stream'
      });
      fs.createReadStream(videoPath).pipe(res);
    }
    return;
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
  console.log(`\nVideo Player Server running at http://localhost:${PORT}`);
  console.log(`Videos directory: ${path.join(__dirname, 'videos')}`);
  console.log('\nWaiting for play requests...');
});
