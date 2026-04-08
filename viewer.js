import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const viewerPath = path.join(__dirname, 'viewer', 'server.js');

spawn('node', [viewerPath], { stdio: 'inherit' });
