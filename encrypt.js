import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const adminPath = path.join(__dirname, 'admin', 'encrypt.js');

spawn('node', [adminPath], { stdio: 'inherit' });
