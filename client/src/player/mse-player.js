import { Decryptor } from '../crypto/decryptor.js';
import { ChunkLoader } from './chunk-loader.js';

export class MSEPlayer {
  constructor(videoElement) {
    this.video = videoElement;
    this.mediaSource = null;
    this.sourceBuffer = null;
    this.decryptor = new Decryptor();
    this.chunkLoader = null;
    this.chunkQueue = [];
    this.isProcessing = false;
    this.currentChunk = 0;
    this.totalChunks = 0;
    this.isAppending = false;
    this.pendingChunks = [];
    this.onProgress = null;
    this.onSpeedUpdate = null;
    this.decryptBytesThisSecond = 0;
    this.lastSpeedUpdate = Date.now();
  }
  
  async init(videoId, token) {
    this.chunkLoader = new ChunkLoader('/api', videoId, token);
    
    const videoInfo = await this.chunkLoader.fetchVideoInfo();
    this.totalChunks = videoInfo.totalChunks;
    
    const keyResponse = await fetch('/api/auth/key', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ videoId })
    });
    
    if (!keyResponse.ok) {
      throw new Error('Failed to get decryption key');
    }
    
    const keyData = await keyResponse.json();
    await this.decryptor.setKey(keyData.dek, keyData.iv);
    
    this.mediaSource = new MediaSource();
    this.video.src = URL.createObjectURL(this.mediaSource);
    
    return new Promise((resolve, reject) => {
      this.mediaSource.addEventListener('sourceopen', async () => {
        try {
          this.sourceBuffer = this.mediaSource.addSourceBuffer('video/mp4; codecs="avc1.42E01E, mp4a.40.2"');
          
          this.sourceBuffer.addEventListener('updateend', () => {
            this.isAppending = false;
            this.processPendingChunks();
          });
          
          this.sourceBuffer.addEventListener('error', (e) => {
            console.error('SourceBuffer error:', e);
          });
          
          resolve();
        } catch (error) {
          reject(error);
        }
      });
      
      this.mediaSource.addEventListener('sourceended', () => {
        console.log('MediaSource ended');
      });
    });
  }
  
  async loadAndDecryptChunk(chunkIndex) {
    const encryptedChunk = await this.chunkLoader.fetchChunk(chunkIndex);
    const decryptedChunk = await this.decryptor.decryptChunk(encryptedChunk, chunkIndex);
    
    this.decryptBytesThisSecond += decryptedChunk.length;
    const now = Date.now();
    if (now - this.lastSpeedUpdate >= 1000) {
      const speed = Math.round(this.decryptBytesThisSecond / 1024);
      if (this.onSpeedUpdate) {
        this.onSpeedUpdate(speed);
      }
      this.decryptBytesThisSecond = 0;
      this.lastSpeedUpdate = now;
    }
    
    return decryptedChunk;
  }
  
  appendChunk(chunk) {
    if (this.isAppending) {
      this.pendingChunks.push(chunk);
      return;
    }
    
    try {
      this.isAppending = true;
      this.sourceBuffer.appendBuffer(chunk);
    } catch (error) {
      console.error('Error appending buffer:', error);
      this.isAppending = false;
    }
  }
  
  processPendingChunks() {
    if (this.pendingChunks.length > 0 && !this.isAppending) {
      const nextChunk = this.pendingChunks.shift();
      this.appendChunk(nextChunk);
    }
  }
  
  async startBuffering(fromChunk = 0) {
    this.currentChunk = fromChunk;
    this.chunkQueue = [];
    
    const preloadCount = 5;
    const endIndex = Math.min(fromChunk + preloadCount, this.totalChunks);
    
    for (let i = fromChunk; i < endIndex; i++) {
      this.chunkQueue.push(i);
    }
    
    this.processQueue();
  }
  
  async processQueue() {
    if (this.isProcessing || this.chunkQueue.length === 0) {
      return;
    }
    
    this.isProcessing = true;
    
    while (this.chunkQueue.length > 0) {
      const chunkIndex = this.chunkQueue.shift();
      
      try {
        const decryptedChunk = await this.loadAndDecryptChunk(chunkIndex);
        this.appendChunk(decryptedChunk);
        
        this.currentChunk = chunkIndex + 1;
        
        if (this.onProgress) {
          this.onProgress(this.currentChunk, this.totalChunks);
        }
        
        if (this.chunkQueue.length < 3 && this.currentChunk < this.totalChunks) {
          for (let i = this.currentChunk; i < Math.min(this.currentChunk + 2, this.totalChunks); i++) {
            if (!this.chunkQueue.includes(i)) {
              this.chunkQueue.push(i);
            }
          }
        }
      } catch (error) {
        console.error(`Error processing chunk ${chunkIndex}:`, error);
      }
    }
    
    this.isProcessing = false;
  }
  
  async seek(time) {
    if (!this.sourceBuffer) return;
    
    const buffered = this.sourceBuffer.buffered;
    let needsReload = true;
    
    for (let i = 0; i < buffered.length; i++) {
      if (time >= buffered.start(i) && time <= buffered.end(i)) {
        needsReload = false;
        break;
      }
    }
    
    if (needsReload) {
      const approxChunk = Math.floor((time / this.video.duration) * this.totalChunks);
      
      if (this.sourceBuffer.updating) {
        this.sourceBuffer.abort();
      }
      
      try {
        this.sourceBuffer.remove(0, this.video.duration);
        
        await new Promise(resolve => {
          this.sourceBuffer.addEventListener('updateend', resolve, { once: true });
        });
        
        this.chunkQueue = [];
        for (let i = approxChunk; i < Math.min(approxChunk + 5, this.totalChunks); i++) {
          this.chunkQueue.push(i);
        }
        
        this.processQueue();
      } catch (error) {
        console.error('Seek error:', error);
      }
    }
  }
  
  endOfStream() {
    if (this.mediaSource && this.mediaSource.readyState === 'open') {
      this.mediaSource.endOfStream();
    }
  }
  
  destroy() {
    this.chunkQueue = [];
    this.isProcessing = false;
    this.pendingChunks = [];
    this.decryptor.clear();
    
    if (this.video.src) {
      URL.revokeObjectURL(this.video.src);
      this.video.src = '';
    }
    
    this.mediaSource = null;
    this.sourceBuffer = null;
  }
}
