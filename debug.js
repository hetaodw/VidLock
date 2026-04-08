import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const IV_LENGTH = 12;

const videosDir = path.join(__dirname, 'viewer', 'videos');
const licensesDir = path.join(__dirname, 'viewer', 'licenses');

console.log('\n=== Debug Info ===\n');

const videoFiles = fs.readdirSync(videosDir).filter(f => f.endsWith('.enc'));
console.log('Video files:', videoFiles);

if (videoFiles.length > 0) {
  const videoPath = path.join(videosDir, videoFiles[0]);
  const fd = fs.openSync(videoPath, 'r');
  
  const magic = Buffer.alloc(8);
  fs.readSync(fd, magic, 0, 8, 0);
  console.log('\nMagic:', magic.toString('ascii'));
  
  const salt = Buffer.alloc(16);
  fs.readSync(fd, salt, 0, 16, 8);
  console.log('Salt length:', salt.length);
  
  const videoId = Buffer.alloc(16);
  fs.readSync(fd, videoId, 0, 16, 24);
  console.log('Video ID:', videoId.toString('hex'));
  
  const metadataLenBuf = Buffer.alloc(4);
  fs.readSync(fd, metadataLenBuf, 0, 4, 40);
  const metadataLen = metadataLenBuf.readUInt32BE(0);
  console.log('Metadata length:', metadataLen);
  
  const metadataIv = Buffer.alloc(IV_LENGTH);
  fs.readSync(fd, metadataIv, 0, IV_LENGTH, 44);
  console.log('Metadata IV position: 44-56');
  
  const encryptedMetadata = Buffer.alloc(metadataLen);
  fs.readSync(fd, encryptedMetadata, 0, metadataLen, 56);
  console.log('Encrypted metadata length:', encryptedMetadata.length);
  
  const baseIv = Buffer.alloc(IV_LENGTH);
  fs.readSync(fd, baseIv, 0, IV_LENGTH, 56 + metadataLen);
  console.log('Base IV position:', 56 + metadataLen, '-', 56 + metadataLen + 12);
  
  const dataStart = 56 + metadataLen + IV_LENGTH;
  console.log('Data starts at:', dataStart);
  
  const stat = fs.statSync(videoPath);
  console.log('Total file size:', stat.size);
  console.log('Expected header size:', dataStart);
  
  fs.closeSync(fd);
}

console.log('\n=== License Info ===\n');

const licenseFiles = fs.readdirSync(licensesDir).filter(f => f.endsWith('.license'));
console.log('License files:', licenseFiles);

if (licenseFiles.length > 0) {
  const licensePath = path.join(licensesDir, licenseFiles[0]);
  const content = fs.readFileSync(licensePath, 'utf8');
  console.log('License content (first 100 chars):', content.substring(0, 100));
  console.log('License content length:', content.length);
}
