import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const VIDEOS_DIR = path.join(__dirname, 'viewer', 'videos');
const LICENSES_DIR = path.join(__dirname, 'viewer', 'licenses');
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const MAGIC_HEADER = 'VENC003';
const CHUNK_SIZE = 256 * 1024;

console.log('\n=== 加密视频诊断工具 ===\n');

if (!fs.existsSync(VIDEOS_DIR)) {
  console.log('错误: 视频目录不存在');
  process.exit(1);
}

const videoFiles = fs.readdirSync(VIDEOS_DIR).filter(f => f.endsWith('.enc'));
const licenseFiles = fs.readdirSync(LICENSES_DIR).filter(f => f.endsWith('.license'));

if (videoFiles.length === 0) {
  console.log('没有找到加密视频文件');
  process.exit(0);
}

if (licenseFiles.length === 0) {
  console.log('没有找到许可证文件');
  process.exit(0);
}

const videoFile = videoFiles[0];
const licenseFile = licenseFiles[0];

console.log(`视频文件: ${videoFile}`);
console.log(`许可证文件: ${licenseFile}\n`);

const videoPath = path.join(VIDEOS_DIR, videoFile);
const licensePath = path.join(LICENSES_DIR, licenseFile);

// 读取许可证
const licenseKey = fs.readFileSync(licensePath, 'utf8');
const licenseBuffer = Buffer.from(licenseKey, 'base64url');

const masterKey = crypto.scryptSync('video-player-2024', 'license-verify', 32);
const licenseIv = licenseBuffer.slice(0, IV_LENGTH);
const encryptedLicense = licenseBuffer.slice(IV_LENGTH, -AUTH_TAG_LENGTH);
const licenseAuthTag = licenseBuffer.slice(-AUTH_TAG_LENGTH);

const combined = Buffer.concat([encryptedLicense, licenseAuthTag]);

try {
  const decipher = crypto.createDecipheriv('aes-256-gcm', masterKey, licenseIv, { authTagLength: 16 });
  decipher.setAuthTag(licenseAuthTag);
  const decrypted = Buffer.concat([decipher.update(encryptedLicense), decipher.final()]);
  const licenseData = JSON.parse(decrypted.toString());
  
  console.log('许可证数据:');
  console.log(`  Video ID: ${licenseData.videoId}`);
  console.log(`  Expires: ${new Date(licenseData.expiresAt).toLocaleString()}`);
  console.log(`  DEK (前16字节): ${licenseData.dek.substring(0, 24)}...`);
  
  // 读取视频头部
  const fd = fs.openSync(videoPath, 'r');
  const headerBuffer = Buffer.alloc(8 + 16 + 16 + 4);
  fs.readSync(fd, headerBuffer, 0, headerBuffer.length, 0);
  
  const magic = headerBuffer.slice(0, 8).toString('ascii').replace(/\0.*$/, '');
  console.log(`\n视频 Magic: ${magic} ${magic === MAGIC_HEADER ? '✓' : '✗'}`);
  
  const salt = headerBuffer.slice(8, 24);
  const videoId = headerBuffer.slice(8 + 16, 8 + 16 + 16).toString('hex');
  const metadataLen = headerBuffer.readUInt32BE(8 + 16 + 16);
  
  console.log(`Video ID: ${videoId}`);
  console.log(`Metadata Length: ${metadataLen} bytes`);
  
  // 读取完整的头部
  const headerSize = 8 + 16 + 16 + 4 + IV_LENGTH + metadataLen + IV_LENGTH;
  const fullHeaderBuffer = Buffer.alloc(headerSize);
  fs.readSync(fd, fullHeaderBuffer, 0, headerSize, 0);
  
  const metadataIv = fullHeaderBuffer.slice(8 + 16 + 16 + 4, 8 + 16 + 16 + 4 + IV_LENGTH);
  const encryptedMetadata = fullHeaderBuffer.slice(8 + 16 + 16 + 4 + IV_LENGTH, 8 + 16 + 16 + 4 + IV_LENGTH + metadataLen);
  const baseIv = fullHeaderBuffer.slice(headerSize - IV_LENGTH, headerSize);
  
  console.log(`Header Size: ${headerSize} bytes`);
  
  // 许可证中存储的是 derivedKey，直接使用
  const derivedKey = Buffer.from(licenseData.dek, 'base64');
  
  // 解密元数据
  try {
    const metaDecipher = crypto.createDecipheriv('aes-256-gcm', derivedKey, metadataIv, { authTagLength: 16 });
    const decryptedMeta = Buffer.concat([metaDecipher.update(encryptedMetadata), metaDecipher.final()]);
    const metadata = JSON.parse(decryptedMeta.toString());
    console.log('\n元数据:');
    console.log(`  原始大小: ${metadata.originalSize} bytes`);
    console.log(`  原始名称: ${metadata.originalName}`);
    console.log(`  总 chunks: ${metadata.totalChunks}`);
    console.log(`  moov 位置: ${metadata.moovPosition}`);
  } catch (e) {
    console.log('元数据解密失败:', e.message);
  }
  
  // 读取并解密第一个 chunk
  const firstChunkStart = headerSize;
  const encryptedChunkSize = CHUNK_SIZE + AUTH_TAG_LENGTH;
  const firstChunkBuffer = Buffer.alloc(encryptedChunkSize);
  fs.readSync(fd, firstChunkBuffer, 0, encryptedChunkSize, firstChunkStart);
  
  // 解密第一个 chunk
  const chunkIv = Buffer.alloc(IV_LENGTH);
  baseIv.copy(chunkIv);
  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(0, 0);
  for (let i = 0; i < 4; i++) {
    chunkIv[IV_LENGTH - 4 + i] ^= counter[i];
  }
  
  const encryptedData = firstChunkBuffer.slice(0, -AUTH_TAG_LENGTH);
  const authTag = firstChunkBuffer.slice(-AUTH_TAG_LENGTH);
  const combinedChunk = Buffer.concat([encryptedData, authTag]);
  
  try {
    const chunkDecipher = crypto.createDecipheriv('aes-256-gcm', derivedKey, chunkIv, { authTagLength: 16 });
    chunkDecipher.setAuthTag(authTag);
    const decryptedChunk = Buffer.concat([chunkDecipher.update(encryptedData), chunkDecipher.final()]);
    
    console.log('\n第一个 chunk 解密成功!');
    console.log(`解密后大小: ${decryptedChunk.length} bytes`);
    console.log(`前 12 字节 (hex): ${decryptedChunk.slice(0, 12).toString('hex')}`);
    
    // 检查 MP4 格式
    const atomType = decryptedChunk.slice(4, 8).toString('ascii');
    console.log(`第一个 Atom 类型: ${atomType}`);
    
    // 检测 fMP4 格式
    let isFMP4 = false;
    let hasMoov = false;
    let hasMoof = false;
    let hasMdat = false;
    
    for (let i = 0; i < Math.min(decryptedChunk.length - 8, 200000); i++) {
      const type = decryptedChunk.slice(i + 4, i + 8).toString('ascii');
      if (type === 'moov') hasMoov = true;
      if (type === 'moof') hasMoof = true;
      if (type === 'mdat') hasMdat = true;
    }
    
    if (atomType === 'ftyp') {
      console.log('✓ 发现 ftyp atom 在开头');
      
      // 检查是否是 fMP4
      if (hasMoov && hasMoof) {
        console.log('✓ 检测到 fMP4 格式 (有 moov + moof) - MSE 兼容!');
        isFMP4 = true;
      } else if (hasMoov && !hasMoof) {
        console.log('⚠️ 检测到标准 MP4 格式 (有 moov 但无 moof)');
        console.log('   MSE 需要 fMP4 格式，请重新加密视频');
      } else {
        console.log('⚠️ 格式不明确，可能不是有效的 MP4');
      }
    } else if (atomType === 'moov') {
      console.log('⚠️ moov atom 在开头，但缺少 ftyp');
      console.log('   这可能是标准 MP4，MSE 可能无法播放');
    } else {
      console.log('✗ 没有发现 ftyp 或 moov atom 在开头');
      console.log('  这可能是视频格式问题');
    }
    
    console.log(`\n格式检测结果:`);
    console.log(`  - ftyp: ${atomType === 'ftyp' ? '✓' : '✗'}`);
    console.log(`  - moov: ${hasMoov ? '✓' : '✗'}`);
    console.log(`  - moof: ${hasMoof ? '✓' : '✗'}`);
    console.log(`  - mdat: ${hasMdat ? '✓' : '✗'}`);
    console.log(`  - fMP4: ${isFMP4 ? '✓ 是' : '✗ 否 (MSE 需要 fMP4)'}`);
    
  } catch (e) {
    console.log('第一个 chunk 解密失败:', e.message);
  }
  
  fs.closeSync(fd);
  
} catch (e) {
  console.log('许可证解密失败:', e.message);
}

console.log('\n=== 诊断完成 ===\n');
