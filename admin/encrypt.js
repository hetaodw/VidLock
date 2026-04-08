import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';
import readline from 'readline';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MAGIC_HEADER = 'VENC003';
const CHUNK_SIZE = 256 * 1024;
const PBKDF2_ITERATIONS = 100000;
const KEY_LENGTH = 32;
const IV_LENGTH = 12;
const SALT_LENGTH = 16;
const AUTH_TAG_LENGTH = 16;

const CONFIG_FILE = path.join(__dirname, 'admin.config');
const LICENSES_DIR = path.join(__dirname, '..', 'viewer', 'licenses');
const VIDEOS_DIR = path.join(__dirname, '..', 'viewer', 'videos');

let adminPasswordHash = null;

function hashPassword(password, salt = null) {
  if (!salt) {
    salt = crypto.randomBytes(SALT_LENGTH);
  }
  const hash = crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, KEY_LENGTH, 'sha256');
  return { hash, salt };
}

function verifyPassword(password, storedHash, salt) {
  const { hash } = hashPassword(password, salt);
  return hash.equals(storedHash);
}

function loadOrCreateAdminConfig() {
  if (fs.existsSync(CONFIG_FILE)) {
    const config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    adminPasswordHash = {
      hash: Buffer.from(config.hash, 'hex'),
      salt: Buffer.from(config.salt, 'hex')
    };
    return false;
  }
  return true;
}

function saveAdminConfig(password) {
  const { hash, salt } = hashPassword(password);
  const config = {
    hash: hash.toString('hex'),
    salt: salt.toString('hex'),
    createdAt: new Date().toISOString()
  };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
  adminPasswordHash = { hash, salt };
}

function generateVideoKey() {
  return crypto.randomBytes(KEY_LENGTH);
}

function generateLicenseKey(videoId, videoKey, expiresAt, machineId = null) {
  const licenseId = crypto.randomBytes(16).toString('hex');
  const licenseData = {
    licenseId,
    videoId,
    dek: videoKey.toString('base64'),
    expiresAt,
    machineId,
    createdAt: Date.now()
  };
  
  const masterKey = crypto.scryptSync('video-player-2024', 'license-verify', 32);
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv('aes-256-gcm', masterKey, iv, { authTagLength: 16 });
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(licenseData)), cipher.final()]);
  const authTag = cipher.getAuthTag();
  
  const licenseKey = Buffer.concat([iv, encrypted, authTag]).toString('base64url');
  
  return {
    licenseId,
    licenseKey,
    expiresAt
  };
}

function encryptChunk(data, key, iv) {
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: AUTH_TAG_LENGTH });
  const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([encrypted, authTag]);
}

function extractMetadata(inputPath, fileSize) {
  const chunk = Buffer.alloc(Math.min(1024 * 1024, fileSize));
  const fd = fs.openSync(inputPath, 'r');
  const bytesRead = fs.readSync(fd, chunk, 0, chunk.length, 0);
  fs.closeSync(fd);
  
  let moovPosition = -1;
  for (let i = 0; i < bytesRead - 8; i++) {
    const type = chunk.slice(i + 4, i + 8).toString('ascii');
    if (type === 'moov') {
      moovPosition = i;
      break;
    }
  }
  
  return {
    originalSize: fileSize,
    originalName: path.basename(inputPath),
    chunkSize: CHUNK_SIZE,
    totalChunks: Math.ceil(fileSize / CHUNK_SIZE),
    moovPosition,
    createdAt: new Date().toISOString()
  };
}

function convertToFMP4(inputPath) {
  console.log('Converting to Fragmented MP4 (fMP4) format for MSE playback...');
  
  const tempPath = path.join(path.dirname(inputPath), `fmp4_${Date.now()}_${path.basename(inputPath)}`);
  
  try {
    execSync(`ffmpeg -i "${inputPath}" -c copy -movflags empty_moov+default_base_moof+frag_keyframe "${tempPath}" -y`, {
      stdio: 'pipe'
    });
    
    const tempStats = fs.statSync(tempPath);
    
    if (tempStats.size > 0) {
      console.log('✓ Converted to fMP4 format successfully');
      return tempPath;
    } else {
      fs.unlinkSync(tempPath);
      console.log('Warning: fMP4 conversion failed, using original file');
      return inputPath;
    }
  } catch (error) {
    if (fs.existsSync(tempPath)) {
      fs.unlinkSync(tempPath);
    }
    console.log('Warning: ffmpeg not available or failed, using original file');
    console.log('Note: MSE requires fMP4 format. Video may not play correctly.');
    return inputPath;
  }
}

async function encryptVideo(inputPath, validityDays = 30) {
  const processedPath = convertToFMP4(inputPath);
  const isTempFile = processedPath !== inputPath;
  
  const stats = fs.statSync(processedPath);
  const fileSize = stats.size;
  
  if (fileSize === 0) {
    if (isTempFile && fs.existsSync(processedPath)) {
      fs.unlinkSync(processedPath);
    }
    throw new Error('Input file is empty');
  }
  
  const videoId = crypto.randomBytes(16).toString('hex');
  const videoKey = generateVideoKey();
  const salt = crypto.randomBytes(SALT_LENGTH);
  
  const derivedKey = crypto.pbkdf2Sync(videoKey, salt, PBKDF2_ITERATIONS, KEY_LENGTH, 'sha256');
  
  const metadataIv = crypto.randomBytes(IV_LENGTH);
  const metadata = extractMetadata(processedPath, fileSize);
  const encryptedMetadata = encryptChunk(Buffer.from(JSON.stringify(metadata)), derivedKey, metadataIv);
  
  const baseIv = crypto.randomBytes(IV_LENGTH);
  
  if (!fs.existsSync(VIDEOS_DIR)) {
    fs.mkdirSync(VIDEOS_DIR, { recursive: true });
  }
  
  const outputPath = path.join(VIDEOS_DIR, `${videoId}.enc`);
  
  console.log(`\nEncrypting: ${processedPath}`);
  console.log(`Video ID: ${videoId}`);
  
  try {
    await new Promise((resolve, reject) => {
      const outputStream = fs.createWriteStream(outputPath);
      
      outputStream.on('error', reject);
      outputStream.on('finish', resolve);
      
      outputStream.write(Buffer.from(MAGIC_HEADER.padEnd(8, '\0'), 'ascii'));
      outputStream.write(salt);
      outputStream.write(Buffer.from(videoId, 'hex'));
      
      const metadataLenBuffer = Buffer.alloc(4);
      metadataLenBuffer.writeUInt32BE(encryptedMetadata.length, 0);
      outputStream.write(metadataLenBuffer);
      outputStream.write(metadataIv);
      outputStream.write(encryptedMetadata);
      outputStream.write(baseIv);
      
      const fd = fs.openSync(processedPath, 'r');
      let bytesRead = 0;
      let chunkIndex = 0;
      
      const writeChunk = () => {
        if (bytesRead >= fileSize) {
          fs.closeSync(fd);
          outputStream.end();
          return;
        }
        
        const remaining = fileSize - bytesRead;
        const currentChunkSize = Math.min(CHUNK_SIZE, remaining);
        const buffer = Buffer.alloc(currentChunkSize);
        
        fs.readSync(fd, buffer, 0, currentChunkSize, bytesRead);
        
        const iv = Buffer.alloc(IV_LENGTH);
        baseIv.copy(iv);
        const counter = Buffer.alloc(4);
        counter.writeUInt32BE(chunkIndex, 0);
        for (let i = 0; i < 4; i++) {
          iv[IV_LENGTH - 4 + i] ^= counter[i];
        }
        
        const encryptedChunk = encryptChunk(buffer, derivedKey, iv);
        outputStream.write(encryptedChunk);
        
        bytesRead += currentChunkSize;
        chunkIndex++;
        
        const progress = ((bytesRead / fileSize) * 100).toFixed(1);
        process.stdout.write(`\rProgress: ${progress}% (${chunkIndex}/${metadata.totalChunks})`);
        
        setImmediate(writeChunk);
      };
      
      writeChunk();
    });
    
    const expiresAt = Date.now() + (validityDays * 24 * 60 * 60 * 1000);
    const license = generateLicenseKey(videoId, derivedKey, expiresAt);
    
    if (!fs.existsSync(LICENSES_DIR)) {
      fs.mkdirSync(LICENSES_DIR, { recursive: true });
    }
    
    const licenseFile = path.join(LICENSES_DIR, `${license.licenseId}.license`);
    fs.writeFileSync(licenseFile, license.licenseKey);
    
    console.log('\n\n✓ Encryption complete!');
    console.log(`\nEncrypted video: ${outputPath}`);
    console.log(`License file: ${licenseFile}`);
    console.log(`License ID: ${license.licenseId}`);
    console.log(`Valid until: ${new Date(expiresAt).toLocaleString()}`);
    
    return {
      videoId,
      outputPath,
      licenseId: license.licenseId,
      licenseFile,
      expiresAt
    };
  } finally {
    if (isTempFile && fs.existsSync(processedPath)) {
      fs.unlinkSync(processedPath);
      console.log('Temporary file cleaned up');
    }
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

function question(prompt) {
  return new Promise(resolve => rl.question(prompt, resolve));
}

async function main() {
  console.log('\n╔══════════════════════════════════════════════════════════╗');
  console.log('║          视频加密管理系统 - 管理员端                      ║');
  console.log('╚══════════════════════════════════════════════════════════╝\n');
  
  const isNew = loadOrCreateAdminConfig();
  
  if (isNew) {
    console.log('首次使用，请设置管理员密码\n');
    const password = await question('请输入管理员密码: ');
    const confirmPassword = await question('请再次输入密码: ');
    
    if (password !== confirmPassword) {
      console.log('\n密码不匹配，请重试');
      rl.close();
      return;
    }
    
    if (password.length < 6) {
      console.log('\n密码长度至少6位');
      rl.close();
      return;
    }
    
    saveAdminConfig(password);
    console.log('\n✓ 管理员密码设置成功\n');
  }
  
  const password = await question('请输入管理员密码验证身份: ');
  
  if (!verifyPassword(password, adminPasswordHash.hash, adminPasswordHash.salt)) {
    console.log('\n密码错误');
    rl.close();
    return;
  }
  
  console.log('\n✓ 身份验证成功\n');
  
  while (true) {
    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('  1. 加密视频并生成许可证');
    console.log('  2. 为已加密视频生成新许可证');
    console.log('  3. 查看已生成的许可证');
    console.log('  4. 退出');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    
    const choice = await question('\n请选择操作: ');
    
    if (choice === '1') {
      let videoPath = await question('请输入视频文件路径: ');
      videoPath = videoPath.replace(/^["']|["']$/g, '').trim();
      
      if (!fs.existsSync(videoPath)) {
        console.log('文件不存在');
        continue;
      }
      
      const validityDays = parseInt(await question('许可证有效天数 (默认30): ') || '30', 10);
      
      try {
        await encryptVideo(videoPath, validityDays);
      } catch (error) {
        console.log(`\n错误: ${error.message}`);
      }
    } else if (choice === '2') {
      const videoId = await question('请输入视频ID: ');
      const videoKeyBase64 = await question('请输入视频密钥(Base64): ');
      const validityDays = parseInt(await question('许可证有效天数 (默认30): ') || '30', 10);
      
      try {
        const videoKey = Buffer.from(videoKeyBase64, 'base64');
        const expiresAt = Date.now() + (validityDays * 24 * 60 * 60 * 1000);
        const license = generateLicenseKey(videoId, videoKey, expiresAt);
        
        const licenseFile = path.join(LICENSES_DIR, `${license.licenseId}.license`);
        fs.writeFileSync(licenseFile, license.licenseKey);
        
        console.log(`\n✓ 许可证生成成功`);
        console.log(`License file: ${licenseFile}`);
        console.log(`Valid until: ${new Date(expiresAt).toLocaleString()}`);
      } catch (error) {
        console.log(`\n错误: ${error.message}`);
      }
    } else if (choice === '3') {
      if (!fs.existsSync(LICENSES_DIR)) {
        console.log('\n暂无许可证');
        continue;
      }
      
      const files = fs.readdirSync(LICENSES_DIR).filter(f => f.endsWith('.license'));
      console.log(`\n共 ${files.length} 个许可证:\n`);
      
      for (const file of files) {
        console.log(`  - ${file}`);
      }
    } else if (choice === '4') {
      break;
    }
  }
  
  rl.close();
  console.log('\n再见！');
}

main();
