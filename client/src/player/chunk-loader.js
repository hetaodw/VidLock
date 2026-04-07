const CHUNK_SIZE = 256 * 1024;
const ENCRYPTED_CHUNK_SIZE = CHUNK_SIZE + 16;

export class ChunkLoader {
  constructor(baseUrl, videoId, token) {
    this.baseUrl = baseUrl;
    this.videoId = videoId;
    this.token = token;
    this.videoInfo = null;
  }
  
  async fetchVideoInfo() {
    const response = await fetch(`/api/videos/${this.videoId}/info`, {
      headers: {
        'Authorization': `Bearer ${this.token}`
      }
    });
    
    if (!response.ok) {
      throw new Error(`Failed to fetch video info: ${response.status}`);
    }
    
    this.videoInfo = await response.json();
    return this.videoInfo;
  }
  
  async fetchChunk(chunkIndex) {
    if (!this.videoInfo) {
      await this.fetchVideoInfo();
    }
    
    const dataStartOffset = this.videoInfo.headerSize + this.videoInfo.metadataLen + 12;
    const start = dataStartOffset + (chunkIndex * ENCRYPTED_CHUNK_SIZE);
    const end = start + ENCRYPTED_CHUNK_SIZE - 1;
    
    const response = await fetch(`/api/videos/${this.videoId}/stream`, {
      headers: {
        'Authorization': `Bearer ${this.token}`,
        'Range': `bytes=${start}-${end}`
      }
    });
    
    if (!response.ok && response.status !== 206) {
      throw new Error(`Failed to fetch chunk ${chunkIndex}: ${response.status}`);
    }
    
    const arrayBuffer = await response.arrayBuffer();
    return new Uint8Array(arrayBuffer);
  }
  
  async fetchRange(start, end) {
    const response = await fetch(`/api/videos/${this.videoId}/stream`, {
      headers: {
        'Authorization': `Bearer ${this.token}`,
        'Range': `bytes=${start}-${end}`
      }
    });
    
    if (!response.ok && response.status !== 206) {
      throw new Error(`Failed to fetch range: ${response.status}`);
    }
    
    const arrayBuffer = await response.arrayBuffer();
    return new Uint8Array(arrayBuffer);
  }
  
  getTotalChunks() {
    return this.videoInfo ? this.videoInfo.totalChunks : 0;
  }
  
  getChunkSize() {
    return CHUNK_SIZE;
  }
}
