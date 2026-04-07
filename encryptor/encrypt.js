import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { exec } from 'child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MAGIC_HEADER = 'VENC002';
const CHUNK_SIZE = 256 * 1024;
const PBKDF2_ITERATIONS = 100000;
const KEY_LENGTH = 32;
const IV_LENGTH = 12;
const SALT_LENGTH = 16;
const AUTH_TAG_LENGTH = 16;

const MASTER_KEY = process.env.MASTER_KEY || 'default-master-key-change-in-production';

function deriveKey(password, salt) {
  return crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, KEY_LENGTH, 'sha256');
}

function generateKeyVerificationHash(key) {
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
}

function encryptChunk(data, key, iv) {
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: AUTH_TAG_LENGTH });
  const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([encrypted, authTag]);
}

function extractMetadata(inputPath, fileSize) {
  let moovPosition = -1;
  let moovSize = 0;
  
  const chunk = Buffer.alloc(Math.min(1024 * 1024, fileSize));
  const fd = fs.openSync(inputPath, 'r');
  const bytesRead = fs.readSync(fd, chunk, 0, chunk.length, 0);
  fs.closeSync(fd);
  
  for (let i = 0; i < bytesRead - 8; i++) {
    const size = chunk.readUInt32BE(i);
    const type = chunk.slice(i + 4, i + 8).toString('ascii');
    if (type === 'moov') {
      moovPosition = i;
      moovSize = size;
      break;
    }
  }
  
  const totalChunks = Math.ceil(fileSize / CHUNK_SIZE);
  
  return {
    originalSize: fileSize,
    originalName: path.basename(inputPath),
    chunkSize: CHUNK_SIZE,
    totalChunks,
    moovPosition,
    moovSize,
    createdAt: new Date().toISOString()
  };
}

function encryptMetadata(metadata, key, iv) {
  const metadataJson = JSON.stringify(metadata);
  return encryptChunk(Buffer.from(metadataJson, 'utf8'), key, iv);
}

function encryptDEK(dek, masterKey, iv) {
  const cipher = crypto.createCipheriv('aes-256-gcm', masterKey, Buffer.from(masterKey.padEnd(32).slice(0, 32)), iv, { authTagLength: 16 });
  const encrypted = Buffer.concat([cipher.update(dek), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([encrypted, authTag]);
}

function openBrowser(url) {
  const platform = process.platform;
  let command;
  
  if (platform === 'win32') {
    command = `start "" "${url}"`;
  } else if (platform === 'darwin') {
    command = `open "${url}"`;
  } else {
    command = `xdg-open "${url}"`;
  }
  
  exec(command, (error) => {
    if (error) {
      console.log(`\nPlease open this URL manually: ${url}`);
    }
  });
}

async function encryptFile(inputPath, password, expiresIn = 3600, autoOpen = true) {
  console.log(`\nEncrypting: ${inputPath}`);
  
  const stats = fs.statSync(inputPath);
  const fileSize = stats.size;
  
  if (fileSize === 0) {
    throw new Error('Input file is empty');
  }
  
  const salt = crypto.randomBytes(SALT_LENGTH);
  const key = deriveKey(password, salt);
  const keyVerification = generateKeyVerificationHash(key);
  
  const metadataIv = crypto.randomBytes(IV_LENGTH);
  const metadata = extractMetadata(inputPath, fileSize);
  const encryptedMetadata = encryptMetadata(metadata, key, metadataIv);
  
  const baseIv = crypto.randomBytes(IV_LENGTH);
  
  const videosDir = path.join(__dirname, '..', 'player', 'videos');
  if (!fs.existsSync(videosDir)) {
    fs.mkdirSync(videosDir, { recursive: true });
  }
  
  const videoId = path.basename(inputPath, path.extname(inputPath)) + '_' + Date.now();
  const outputPath = path.join(videosDir, `${videoId}.enc`);
  
  const outputStream = fs.createWriteStream(outputPath);
  
  await new Promise((resolve, reject) => {
    outputStream.on('error', reject);
    outputStream.on('finish', resolve);
    
    outputStream.write(Buffer.from(MAGIC_HEADER, 'ascii'));
    outputStream.write(salt);
    outputStream.write(Buffer.from(keyVerification, 'hex'));
    
    const metadataLenBuffer = Buffer.alloc(4);
    metadataLenBuffer.writeUInt32BE(encryptedMetadata.length, 0);
    outputStream.write(metadataLenBuffer);
    outputStream.write(metadataIv);
    outputStream.write(encryptedMetadata);
    outputStream.write(baseIv);
    
    const fd = fs.openSync(inputPath, 'r');
    let bytesRead = 0;
    let chunkIndex = 0;
    const totalChunks = metadata.totalChunks;
    
    const writeChunk = () => {
      if (bytesRead >= fileSize) {
        fs.closeSync(fd);
        outputStream.end();
        return;
      }
      
      const remaining = fileSize - bytesRead;
      const currentChunkSize = Math.min(CHUNK_SIZE, remaining);
      const buffer = Buffer.alloc(currentChunkSize);
      
      const read = fs.readSync(fd, buffer, 0, currentChunkSize, bytesRead);
      
      const iv = Buffer.alloc(IV_LENGTH);
      baseIv.copy(iv);
      const counter = Buffer.alloc(4);
      counter.writeUInt32BE(chunkIndex, 0);
      for (let i = 0; i < 4; i++) {
        iv[IV_LENGTH - 4 + i] ^= counter[i];
      }
      
      const encryptedChunk = encryptChunk(buffer.slice(0, read), key, iv);
      outputStream.write(encryptedChunk);
      
      bytesRead += currentChunkSize;
      chunkIndex++;
      
      const progress = ((bytesRead / fileSize) * 100).toFixed(1);
      process.stdout.write(`\rProgress: ${progress}% (${chunkIndex}/${totalChunks} chunks)`);
      
      setImmediate(writeChunk);
    };
    
    writeChunk();
  });
  
  console.log('\n\nEncryption complete!');
  
  const expiresAt = Date.now() + (expiresIn * 1000);
  
  const keyData = {
    videoId,
    dek: key.toString('base64'),
    baseIv: baseIv.toString('base64'),
    expiresAt
  };
  
  const keyJson = JSON.stringify(keyData);
  const keyIv = crypto.randomBytes(IV_LENGTH);
  const masterKeyBuffer = Buffer.from(MASTER_KEY.padEnd(32).slice(0, 32));
  const encryptedKeyData = encryptDEK(Buffer.from(keyJson), masterKeyBuffer, keyIv);
  
  const playToken = Buffer.concat([keyIv, encryptedKeyData]).toString('base64url');
  
  const playerPort = process.env.PLAYER_PORT || 3000;
  const playUrl = `http://localhost:${playerPort}/play.html?token=${playToken}&id=${videoId}`;
  
  console.log(`\nVideo ID: ${videoId}`);
  console.log(`Encrypted file: ${outputPath}`);
  console.log(`\nPlay URL (expires in ${expiresIn}s):`);
  console.log(playUrl);
  
  if (autoOpen) {
    console.log('\nOpening browser...');
    setTimeout(() => openBrowser(playUrl), 500);
  }
  
  return {
    videoId,
    outputPath,
    playUrl,
    expiresAt
  };
}

function printUsage() {
  console.log(`
Usage: node encrypt.js <input_file> [options]

Options:
  -p, --password <pass>   Encryption password
  -e, --expires <seconds> Link expiration time (default: 3600 = 1 hour)
  --no-open               Don't auto-open browser after encryption
  -h, --help              Show this help

Examples:
  node encrypt.js video.mp4
  node encrypt.js video.mp4 -p mypassword -e 7200
`);
}

async function promptPassword() {
  return new Promise((resolve) => {
    process.stdout.write('Enter encryption password: ');
    process.stdin.setRawMode(true);
    process.stdin.resume();
    
    let password = '';
    process.stdin.on('data', (char) => {
      const c = char.toString('utf8');
      if (c === '\n' || c === '\r' || c === '\u0004') {
        process.stdout.write('\n');
        process.stdin.setRawMode(false);
        process.stdin.pause();
        resolve(password);
      } else if (c === '\u0003') {
        process.exit();
      } else {
        password += c;
      }
    });
  });
}

async function main() {
  const args = process.argv.slice(2);
  
  if (args.length === 0 || args[0] === '-h' || args[0] === '--help') {
    printUsage();
    process.exit(0);
  }
  
  const inputPath = path.resolve(args[0]);
  
  if (!fs.existsSync(inputPath)) {
    console.error(`Error: Input file not found: ${inputPath}`);
    process.exit(1);
  }
  
  let password = null;
  let expiresIn = 3600;
  let autoOpen = true;
  
  for (let i = 1; i < args.length; i++) {
    if ((args[i] === '-p' || args[i] === '--password') && args[i + 1]) {
      password = args[i + 1];
      i++;
    } else if ((args[i] === '-e' || args[i] === '--expires') && args[i + 1]) {
      expiresIn = parseInt(args[i + 1], 10);
      i++;
    } else if (args[i] === '--no-open') {
      autoOpen = false;
    }
  }
  
  if (!password) {
    password = await promptPassword();
    if (!password) {
      console.error('Error: Password is required');
      process.exit(1);
    }
  }
  
  try {
    await encryptFile(inputPath, password, expiresIn, autoOpen);
  } catch (error) {
    console.error(`\nError: ${error.message}`);
    process.exit(1);
  }
}

main();
