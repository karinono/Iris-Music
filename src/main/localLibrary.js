const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const AUDIO_EXTS = new Set(['.mp3', '.flac', '.wav', '.ogg', '.m4a', '.aac', '.opus', '.wma', '.alac']);
const TRACK_META_VERSION = 3;

function fixMojibake(str) {
  if (!str || typeof str !== 'string') return '';
  const trimmed = str.trim();
  if (!trimmed) return '';
  // Already contains CJK characters -> leave untouched
  if (/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(trimmed)) return trimmed;
  // Check if string has Latin-1 high bytes (0x80..0xFF) and no codepoints > 0xFF
  let hasHighByte = false;
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code > 0xff) return trimmed;
    if (code >= 0x80) hasHighByte = true;
  }
  if (!hasHighByte) return trimmed;

  try {
    const buf = Buffer.from(trimmed, 'latin1');
    const decoded = new TextDecoder('gb18030').decode(buf);
    if (decoded && !decoded.includes('\uFFFD') && /[\u4e00-\u9fff\u3040-\u30ff]/.test(decoded)) {
      return decoded.trim();
    }
  } catch (_) {}
  return trimmed;
}

let mmPromise = null;
function getMusicMetadata() {
  if (!mmPromise) {
    mmPromise = import('music-metadata');
  }
  return mmPromise;
}

function hashId(str) {
  return crypto.createHash('md5').update(String(str).toLowerCase()).digest('hex').slice(0, 16);
}

function decodeLyricBuffer(buf) {
  if (!buf || !buf.length) return '';
  // UTF-8 BOM
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.slice(3).toString('utf8');
  }
  // UTF-16 LE BOM
  if (buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.slice(2).toString('utf16le');
  }
  const utf8 = buf.toString('utf8');
  // Heuristic: if replacement char appears heavily, try GBK via TextDecoder
  if (utf8.includes('\uFFFD')) {
    try {
      return new TextDecoder('gb18030').decode(buf);
    } catch (_) {}
  }
  return utf8;
}

function parseFilenameFallback(filePath) {
  const base = path.basename(filePath, path.extname(filePath));
  const parts = base.split(/\s+-\s+/);
  if (parts.length >= 2) {
    const left = parts[0].trim();
    const right = parts.slice(1).join(' - ').trim();
    // Heuristic: detect "Title - Artist" pattern vs "Artist - Title"
    const titleHintRe = /[\(（\[【].*(日|粤|国|英|版|Live|Remix|Demo|Cover|OST|电影|插曲|主题曲|伴奏|片段|最后一只舞|治愈|完整|原版|翻唱|DJ).*[\)）\]】]/i;
    const multiArtistRe = /[、&]|feat\.?|ft\./i;
    const leftLooksLikeTitle = titleHintRe.test(left) && !titleHintRe.test(right);
    const rightLooksLikeArtists = multiArtistRe.test(right) && !multiArtistRe.test(left);
    if (leftLooksLikeTitle || rightLooksLikeArtists) {
      return {
        title: left || base,
        artist: right || '未知艺人',
        fromFilename: true,
      };
    }
    return {
      artist: left || '未知艺人',
      title: right || base,
      fromFilename: true,
    };
  }
  return {
    artist: '未知艺人',
    title: base,
    fromFilename: true,
  };
}

function extractEmbeddedLyrics(common) {
  if (!common || !Array.isArray(common.lyrics) || !common.lyrics.length) return '';
  for (const item of common.lyrics) {
    if (typeof item === 'string' && item.trim()) return item.trim();
    if (item && Array.isArray(item.syncText) && item.syncText.length) {
      const lines = item.syncText
        .filter((l) => l && String(l.text || '').trim())
        .map((l) => {
          const ms = Math.max(0, Number(l.timestamp) || 0);
          const min = String(Math.floor(ms / 60000)).padStart(2, '0');
          const sec = String(Math.floor((ms % 60000) / 1000)).padStart(2, '0');
          const cs = String(Math.floor((ms % 1000) / 10)).padStart(2, '0');
          return `[${min}:${sec}.${cs}]${String(l.text).trim()}`;
        });
      if (lines.length) return lines.join('\n');
    }
    if (item && item.text && String(item.text).trim()) {
      return String(item.text).trim();
    }
  }
  return '';
}

async function walkAudioFiles(dirPath, maxDepth = 8, depth = 0, acc = []) {
  if (depth > maxDepth) return acc;
  let entries = [];
  try {
    entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
  } catch (_) {
    return acc;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      await walkAudioFiles(full, maxDepth, depth + 1, acc);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (AUDIO_EXTS.has(ext)) {
        acc.push(full);
      }
    }
  }
  return acc;
}

class LocalLibraryManager {
  constructor(store) {
    this.store = store;
  }

  getFolders() {
    return this.store.getLibrary().folders || [];
  }

  getTracks() {
    return this.store.getLibrary().tracks || [];
  }

  async addFolder(folderPath, onProgress) {
    const normalized = path.resolve(folderPath);
    const lib = this.store.getLibrary();
    if (!lib.folders.some((f) => f.toLowerCase() === normalized.toLowerCase())) {
      lib.folders.push(normalized);
    }
    this.store.saveLibrary(lib);
    return this.scanAllFolders(onProgress);
  }

  async removeFolder(folderPath) {
    const normalized = path.resolve(folderPath).toLowerCase();
    const lib = this.store.getLibrary();
    lib.folders = lib.folders.filter((f) => path.resolve(f).toLowerCase() !== normalized);
    lib.tracks = lib.tracks.filter((t) => {
      if (!t.filePath) return true;
      return !path.resolve(t.filePath).toLowerCase().startsWith(normalized);
    });
    this.store.saveLibrary(lib);
    return lib;
  }

  async addSingleFiles(filePaths, onProgress) {
    const lib = this.store.getLibrary();
    const existingByPath = new Map(lib.tracks.map((t) => [t.filePath.toLowerCase(), t]));
    const added = [];
    for (let i = 0; i < filePaths.length; i++) {
      const fp = path.resolve(filePaths[i]);
      const ext = path.extname(fp).toLowerCase();
      if (!AUDIO_EXTS.has(ext)) continue;
      if (onProgress) onProgress({ current: i + 1, total: filePaths.length, file: path.basename(fp) });
      const track = await this.parseTrack(fp, existingByPath.get(fp.toLowerCase()));
      if (track) {
        existingByPath.set(fp.toLowerCase(), track);
        added.push(track);
      }
    }
    lib.tracks = Array.from(existingByPath.values());
    this.store.saveLibrary(lib);
    return { tracks: lib.tracks, addedCount: added.length };
  }

  async scanAllFolders(onProgress) {
    const lib = this.store.getLibrary();
    const existingByPath = new Map((lib.tracks || []).map((t) => [t.filePath.toLowerCase(), t]));
    const allFiles = [];
    const seen = new Set();

    for (const folder of lib.folders) {
      if (!fs.existsSync(folder)) continue;
      const found = await walkAudioFiles(folder);
      for (const fp of found) {
        const key = fp.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          allFiles.push(fp);
        }
      }
    }

    const nextTracks = [];
    for (let i = 0; i < allFiles.length; i++) {
      const fp = allFiles[i];
      if (onProgress && (i % 5 === 0 || i === allFiles.length - 1)) {
        onProgress({ current: i + 1, total: allFiles.length, file: path.basename(fp) });
      }
      const prev = existingByPath.get(fp.toLowerCase());
      const track = await this.parseTrack(fp, prev);
      if (track) nextTracks.push(track);
    }

    // Also preserve any individually added files that still exist outside scanned folders
    for (const [key, prev] of existingByPath.entries()) {
      if (!seen.has(key) && prev.individuallyAdded && fs.existsSync(prev.filePath)) {
        nextTracks.push(prev);
      }
    }

    lib.tracks = nextTracks;
    this.store.saveLibrary(lib);
    return lib;
  }

  async parseTrack(filePath, prev) {
    let stat;
    try {
      stat = await fs.promises.stat(filePath);
    } catch (_) {
      return null;
    }

    // Check sidecar .lrc
    const lrcPath = path.join(path.dirname(filePath), `${path.basename(filePath, path.extname(filePath))}.lrc`);
    const hasSidecarLrc = fs.existsSync(lrcPath);

    // Fast path if unchanged and cover still exists
    if (
      prev &&
      prev.metaVersion === TRACK_META_VERSION &&
      prev.mtimeMs === stat.mtimeMs &&
      prev.size === stat.size &&
      prev.hasSidecarLrc === hasSidecarLrc &&
      (!prev.coverPath || fs.existsSync(prev.coverPath))
    ) {
      return prev;
    }

    const id = `local_${hashId(filePath)}`;
    const fallback = parseFilenameFallback(filePath);
    let title = fallback.title;
    let artist = fallback.artist;
    let album = path.basename(path.dirname(filePath)) || '未知专辑';
    let composer = '';
    let year = '';
    let duration = 0;
    let bitrate = 0;
    let sampleRate = 0;
    let bitsPerSample = 0;
    let codec = path.extname(filePath).slice(1).toUpperCase();
    let coverPath = prev && prev.coverPath && fs.existsSync(prev.coverPath) ? prev.coverPath : '';
    let hasEmbeddedLyric = false;

    try {
      const mm = await getMusicMetadata();
      const meta = await mm.parseFile(filePath, { duration: true, skipCovers: false });
      const { common, format } = meta;
      if (common) {
        if (common.title && common.title.trim()) title = fixMojibake(common.title);
        if (common.artist && common.artist.trim()) {
          artist = fixMojibake(common.artist);
        } else if (Array.isArray(common.artists) && common.artists.length) {
          artist = common.artists.map((a) => fixMojibake(a)).join(' / ');
        }
        if (common.album && common.album.trim()) album = fixMojibake(common.album);
        if (Array.isArray(common.composer) && common.composer.length) {
          composer = common.composer.map((c) => fixMojibake(c)).join(' / ');
        }
        if (common.year) year = String(common.year);

        const embLyric = extractEmbeddedLyrics(common);
        if (embLyric) {
          hasEmbeddedLyric = true;
          const cacheFile = path.join(this.store.lyricCacheDir, `${id}.embedded.lrc`);
          fs.writeFileSync(cacheFile, embLyric, 'utf8');
        }

        if (Array.isArray(common.picture) && common.picture.length > 0) {
          const pic = common.picture[0];
          const picHash = crypto.createHash('md5').update(pic.data).digest('hex').slice(0, 16);
          const picExt = pic.format && pic.format.includes('png') ? '.png' : '.jpg';
          const outCover = path.join(this.store.coverCacheDir, `${picHash}${picExt}`);
          if (!fs.existsSync(outCover)) {
            await fs.promises.writeFile(outCover, pic.data);
          }
          coverPath = outCover;
        }
      }
      if (format) {
        duration = Number(format.duration) || 0;
        bitrate = Number(format.bitrate) || 0;
        sampleRate = Number(format.sampleRate) || 0;
        bitsPerSample = Number(format.bitsPerSample) || 0;
        if (format.codec) codec = format.codec.toUpperCase();
      }
    } catch (_) {
      // Fall back to filename metadata gracefully
    }

    // Quality badge
    const extUpper = path.extname(filePath).slice(1).toUpperCase();
    let qualityTag = extUpper;
    if ((extUpper === 'FLAC' || extUpper === 'WAV') && (bitsPerSample >= 24 || sampleRate >= 48000)) {
      qualityTag = 'Hi-Res';
    } else if (extUpper === 'FLAC' || extUpper === 'WAV' || extUpper === 'ALAC') {
      qualityTag = 'SQ';
    } else if (bitrate >= 300000) {
      qualityTag = 'HQ';
    }

    return {
      id,
      metaVersion: TRACK_META_VERSION,
      source: 'local',
      filePath,
      folderPath: path.dirname(filePath),
      folderName: path.basename(path.dirname(filePath)),
      fileName: path.basename(filePath),
      title,
      artist,
      album,
      composer,
      year,
      duration,
      bitrate,
      sampleRate,
      bitsPerSample,
      codec: extUpper,
      qualityTag,
      coverPath,
      hasSidecarLrc,
      hasEmbeddedLyric,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
    };
  }

  readLocalLyric(track) {
    if (!track || !track.filePath) return { lrc: '', tlyric: '', source: '' };
    // 1. Check sidecar .lrc
    const lrcPath = path.join(
      path.dirname(track.filePath),
      `${path.basename(track.filePath, path.extname(track.filePath))}.lrc`
    );
    if (fs.existsSync(lrcPath)) {
      try {
        const text = decodeLyricBuffer(fs.readFileSync(lrcPath));
        if (text.trim()) return { lrc: text, tlyric: '', source: 'sidecar' };
      } catch (_) {}
    }
    // 2. Check cached embedded lyric
    const embPath = path.join(this.store.lyricCacheDir, `${track.id}.embedded.lrc`);
    if (fs.existsSync(embPath)) {
      try {
        const text = fs.readFileSync(embPath, 'utf8');
        if (text.trim()) return { lrc: text, tlyric: '', source: 'embedded' };
      } catch (_) {}
    }
    // 3. Check cached online matched lyric
    const onlineCache = path.join(this.store.lyricCacheDir, `${track.id}.online.json`);
    if (fs.existsSync(onlineCache)) {
      try {
        const cached = JSON.parse(fs.readFileSync(onlineCache, 'utf8'));
        if (cached && cached.lrc) return cached;
      } catch (_) {}
    }
    return { lrc: '', tlyric: '', source: '' };
  }

  updateTrackMetadataLocal(trackId, patch) {
    const lib = this.store.getLibrary();
    const idx = lib.tracks.findIndex((t) => t.id === trackId);
    if (idx === -1) return null;
    lib.tracks[idx] = { ...lib.tracks[idx], ...patch };
    this.store.saveLibrary(lib);
    return lib.tracks[idx];
  }
}

module.exports = { LocalLibraryManager, AUDIO_EXTS, fixMojibake };
