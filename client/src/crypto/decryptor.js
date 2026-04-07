const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

export class Decryptor {
  constructor() {
    this.key = null;
    this.baseIv = null;
  }
  
  async setKey(base64Key, base64Iv) {
    const keyBuffer = this.base64ToArrayBuffer(base64Key);
    this.baseIv = new Uint8Array(this.base64ToArrayBuffer(base64Iv));
    
    this.key = await crypto.subtle.importKey(
      'raw',
      keyBuffer,
      { name: 'AES-GCM' },
      false,
      ['decrypt']
    );
  }
  
  base64ToArrayBuffer(base64) {
    const binaryString = atob(base64);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    return bytes.buffer;
  }
  
  async decryptChunk(encryptedChunk, chunkIndex) {
    if (!this.key || !this.baseIv) {
      throw new Error('Key not set');
    }
    
    const iv = new Uint8Array(IV_LENGTH);
    for (let i = 0; i < IV_LENGTH; i++) {
      iv[i] = this.baseIv[i];
    }
    
    const counter = new Uint8Array(4);
    const view = new DataView(counter.buffer);
    view.setUint32(0, chunkIndex, false);
    
    for (let i = 0; i < 4; i++) {
      iv[IV_LENGTH - 4 + i] ^= counter[i];
    }
    
    const encryptedData = encryptedChunk.slice(0, -AUTH_TAG_LENGTH);
    const authTag = encryptedChunk.slice(-AUTH_TAG_LENGTH);
    
    const combined = new Uint8Array(encryptedData.length + AUTH_TAG_LENGTH);
    combined.set(new Uint8Array(encryptedData), 0);
    combined.set(new Uint8Array(authTag), encryptedData.length);
    
    try {
      const decrypted = await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: iv,
          tagLength: 128
        },
        this.key,
        combined
      );
      
      return new Uint8Array(decrypted);
    } catch (error) {
      console.error('Decryption failed for chunk', chunkIndex, error);
      throw error;
    }
  }
  
  clear() {
    this.key = null;
    this.baseIv = null;
  }
}
