import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';

import authRoutes from './src/routes/auth.js';
import videoRoutes from './src/routes/videos.js';

const app = express();
const PORT = process.env.PORT || 8080;

app.use(cors({
  origin: ['http://localhost:3000', 'http://127.0.0.1:3000'],
  credentials: true
}));

app.use(express.json());

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.use('/api/auth', authRoutes);
app.use('/api/videos', videoRoutes);

const videosDir = path.join(process.cwd(), 'videos');
if (!fs.existsSync(videosDir)) {
  fs.mkdirSync(videosDir, { recursive: true });
  console.log(`Created videos directory: ${videosDir}`);
}

app.listen(PORT, () => {
  console.log(`Video encryption server running on http://localhost:${PORT}`);
  console.log(`Videos directory: ${videosDir}`);
  console.log('\nAPI Endpoints:');
  console.log('  POST /api/auth/verify - Verify key and get token');
  console.log('  POST /api/auth/key    - Get temporary decryption key');
  console.log('  GET  /api/videos      - List available videos');
  console.log('  GET  /api/videos/:id/info   - Get video info');
  console.log('  GET  /api/videos/:id/stream - Stream video with Range support');
});
