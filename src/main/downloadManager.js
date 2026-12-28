const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const { net } = require('electron');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function execFileAsync(cmd, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 10 * 1024 * 1024, windowsHide: true, ...options }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || err.message));
      resolve(stdout);
    });
  });
}

function sanitizeFileName(name) {
  return String(name || 'Unknown')
    .replace(/[\\/:*?"<>|\r\n]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

class DownloadManager {
  constructor(store, services, onUpdate) {
    this.store = store;
    this.services = services; // { localLib, lyricsService, lxEngine, neteaseService, bilibiliService, ytmusicService, defaultDir }
    this.onUpdate = onUpdate;
    this.historyPath = path.join(store.dir, 'downloads.json');
    this.tasks = this._loadHistory();
    this.queue = [];
    this.running = 0;
    this.maxConcurrent = 1; // Serialized to prevent rate-limiting / IP bans
  }

  _loadHistory() {
    try {
      if (fs.existsSync(this.historyPath)) {
        const list = JSON.parse(fs.readFileSync(this.historyPath, 'utf8'));
        return (list || []).map((t) =>
          t.status === 'downloading' || t.status === 'queued'
            ? { ...t, status: 'failed', error: '上次下载未完成' }
            : t
        );
      }
    } catch (_) {}
    return [];
  }

  _saveHistory() {
    try {
      fs.writeFileSync(this.historyPath, JSON.stringify(this.tasks.slice(0, 300), null, 2), 'utf8');
    } catch (_) {}
  }

  _emit() {
    if (typeof this.onUpdate === 'function') {
      this.onUpdate(this.listTasks());
    }
  }

  getDownloadDir() {
    const custom = (this.store.getSettings().downloadDir || '').trim();
    const dir = custom || this.services.defaultDir;
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  listTasks() {
    return this.tasks.map((t) => ({
      ...t,
      fileExists: t.filePath ? fs.existsSync(t.filePath) : false,
    }));
  }

  removeTask(taskId, deleteFile = false) {
    const idx = this.tasks.findIndex((t) => t.id === taskId);
    if (idx === -1) return this.listTasks();
    const [removed] = this.tasks.splice(idx, 1);
    if (deleteFile && removed && removed.filePath && fs.existsSync(removed.filePath)) {
      try { fs.unlinkSync(removed.filePath); } catch (_) {}
      const lrc = path.join(
        path.dirname(removed.filePath),
        `${path.basename(removed.filePath, path.extname(removed.filePath))}.lrc`
      );
      if (fs.existsSync(lrc)) {
        try { fs.unlinkSync(lrc); } catch (_) {}
      }
    }
    this._saveHistory();
    this._emit();
    return this.listTasks();
  }

  clearCompleted() {
    this.tasks = this.tasks.filter((t) => t.status === 'downloading' || t.status === 'queued');
    this._saveHistory();
    this._emit();
    return this.listTasks();
  }

  enqueue(track) {
    if (!track || track.source === 'local') {
      return { ok: false, error: '本地音乐无需下载' };
    }
    // Avoid duplicate active task
    const existingActive = this.tasks.find(
      (t) => t.trackId === track.id && (t.status === 'queued' || t.status === 'downloading')
    );
    if (existingActive) {
      return { ok: true, task: existingActive, duplicate: true };
    }

    const task = {
      id: `dl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      trackId: track.id,
      source: track.source,
      title: track.title || '未知歌曲',
      artist: track.artist || '未知艺人',
      album: track.album || '',
      coverUrl: track.coverUrl || '',
      status: 'queued', // 'queued' | 'downloading' | 'processing' | 'done' | 'failed'
      progress: 0,
      size: 0,
      quality: '',
      filePath: '',
      error: '',
      createdAt: Date.now(),
      _track: track,
    };

    this.tasks.unshift(task);
    this.queue.push(task);
    this._saveHistory();
    this._emit();
    this._pump();
    return { ok: true, task };
  }

  async _pump() {
    if (this.running >= this.maxConcurrent || !this.queue.length) return;
    const task = this.queue.shift();
    if (!task) return;
    this.running++;
    try {
      await this._runTask(task);
    } finally {
      this.running--;
      delete task._track;
      this._saveHistory();
      this._emit();
      this._pump();
    }
  }

  async _resolveStream(track) {
    const q = this.store.getSettings().quality || 'flac';
    if (track.source === 'netease') {
      const res = await this.services.neteaseService.resolvePlayUrl(track, this.services.lxEngine, q);
      if (res && res.isTrial) {
        return { ok: false, error: '该曲为 VIP 歌曲，当前仅返回试听片段（请登录 VIP 账号或启用洛雪音源后下载）' };
      }
      return res;
    }
    if (track.source === 'qqmusic') {
      return this.services.qqmusicService.resolvePlayUrl(track, this.services.lxEngine, q);
    }
    if (track.source === 'bilibili') {
      return this.services.bilibiliService.resolveAudioUrl(track);
    }
    if (track.source === 'ytmusic') {
      return this.services.ytmusicService.resolveAudioUrl(track);
    }
    return this.services.lxEngine.resolveMusicUrl(track, q);
  }

  async _downloadStreamToFile(url, destPath, headers, useElectronNet, onProgress) {
    const resp = useElectronNet ? await net.fetch(url, { headers }) : await fetch(url, { headers });
    if (!resp.ok) throw new Error(`下载流失败: HTTP ${resp.status}`);
    const total = Number(resp.headers.get('content-length')) || 0;
    const reader = resp.body.getReader();
    const out = fs.createWriteStream(destPath);
    let received = 0;
    let lastEmit = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        out.write(Buffer.from(value));
        received += value.byteLength;
        const now = Date.now();
        if (now - lastEmit > 160) {
          lastEmit = now;
          onProgress(total > 0 ? Math.min(92, Math.round((received / total) * 92)) : 50, received);
        }
      }
      await new Promise((resolve, reject) => {
        out.end((err) => (err ? reject(err) : resolve()));
      });
    } catch (err) {
      out.destroy();
      throw err;
    }
    return { received, contentType: (resp.headers.get('content-type') || '').toLowerCase() };
  }

  async _runTask(task) {
    const track = task._track;
    task.status = 'downloading';
    task.progress = 3;
    this._emit();

    let rawTmp = '';
    let coverTmp = '';

    try {
      const resolved = await this._resolveStream(track);
      if (!resolved || !resolved.ok || !resolved.url) {
        throw new Error((resolved && resolved.error) || '无法解析下载链接');
      }

      task.quality = resolved.quality || track.qualityTag || '';
      const dlDir = this.getDownloadDir();
      const baseName = sanitizeFileName(`${track.artist} - ${track.title}`);

      // Determine target lossless-remux container extension
      const urlLower = resolved.url.toLowerCase();
      let targetExt = '.mp3';
      if (track.source === 'bilibili' || track.source === 'ytmusic') {
        targetExt = urlLower.includes('webm') ? '.opus' : '.m4a';
      } else if (
        (resolved.quality && /flac|lossless|hires/i.test(resolved.quality)) ||
        urlLower.includes('.flac')
      ) {
        targetExt = '.flac';
      } else if (urlLower.includes('.m4a')) {
        targetExt = '.m4a';
      }

      rawTmp = path.join(os.tmpdir(), `iris_dl_${task.id}.raw`);
      const headers = { 'User-Agent': UA };
      if (resolved.referer) headers.Referer = resolved.referer;
      if (resolved.cookie) headers.Cookie = resolved.cookie;

      const useElectronNet = track.source === 'ytmusic';
      const { received } = await this._downloadStreamToFile(
        resolved.url,
        rawTmp,
        headers,
        useElectronNet,
        (pct, bytes) => {
          task.progress = pct;
          task.size = bytes;
          this._emit();
        }
      );

      if (received < 1024) throw new Error('下载的文件体积异常过小');

      task.status = 'processing';
      task.progress = 94;
      this._emit();

      // Fetch cover art & lyrics in parallel
      const [coverPath, lyricRes] = await Promise.all([
        this.services.lyricsService.fetchOnlineCoverForTrack(track, track.coverUrl || '').catch(() => ''),
        this.services.lyricsService.autoMatchLyric(track).catch(() => null),
      ]);
      if (coverPath && fs.existsSync(coverPath)) coverTmp = coverPath;

      // Deduplicate filename if exists
      let finalPath = path.join(dlDir, `${baseName}${targetExt}`);
      if (fs.existsSync(finalPath)) {
        finalPath = path.join(dlDir, `${baseName}_${Date.now().toString().slice(-4)}${targetExt}`);
      }

      // Lossless remux + embed metadata & cover via ffmpeg
      let remuxOk = false;
      try {
        const ffArgs = ['-v', 'error', '-y', '-i', rawTmp];
        if (coverTmp && targetExt !== '.opus') {
          ffArgs.push('-i', coverTmp);
          ffArgs.push('-map', '0:a', '-map', '1:0', '-c:a', 'copy', '-c:v', 'copy');
          if (targetExt === '.mp3' || targetExt === '.flac') {
            ffArgs.push('-disposition:v:0', 'attached_pic');
          } else if (targetExt === '.m4a') {
            ffArgs.push('-disposition:v:0', 'attached_pic');
          }
        } else {
          ffArgs.push('-map', '0:a', '-c:a', 'copy');
        }
        ffArgs.push(
          '-metadata', `title=${track.title || ''}`,
          '-metadata', `artist=${track.artist || ''}`,
          '-metadata', `album=${track.album || ''}`,
          finalPath
        );
        await execFileAsync('ffmpeg', ffArgs, { timeout: 30000 });
        if (fs.existsSync(finalPath) && fs.statSync(finalPath).size > 1024) {
          remuxOk = true;
        }
      } catch (_) {
        // Fallback: try remux without cover (e.g. if stream codec doesn't accept attached_pic)
        try {
          if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath);
          await execFileAsync(
            'ffmpeg',
            [
              '-v', 'error', '-y', '-i', rawTmp,
              '-map', '0:a', '-c:a', 'copy',
              '-metadata', `title=${track.title || ''}`,
              '-metadata', `artist=${track.artist || ''}`,
              '-metadata', `album=${track.album || ''}`,
              finalPath,
            ],
            { timeout: 25000 }
          );
          if (fs.existsSync(finalPath) && fs.statSync(finalPath).size > 1024) {
            remuxOk = true;
          }
        } catch (_) {}
      }

      if (!remuxOk) {
        fs.copyFileSync(rawTmp, finalPath);
      }

      // Save sidecar .lrc lyrics if matched
      if (lyricRes && lyricRes.lrc && lyricRes.lrc.trim()) {
        const lrcOut = path.join(
          path.dirname(finalPath),
          `${path.basename(finalPath, path.extname(finalPath))}.lrc`
        );
        try { fs.writeFileSync(lrcOut, lyricRes.lrc, 'utf8'); } catch (_) {}
      }

      // Add downloaded track into local library automatically
      try {
        await this.services.localLib.addSingleFiles([finalPath]);
      } catch (_) {}

      task.filePath = finalPath;
      task.size = fs.statSync(finalPath).size;
      task.status = 'done';
      task.progress = 100;
      task.error = '';
    } catch (err) {
      task.status = 'failed';
      task.error = err.message || '下载失败';
    } finally {
      if (rawTmp && fs.existsSync(rawTmp)) {
        try { fs.unlinkSync(rawTmp); } catch (_) {}
      }
    }
  }
}

module.exports = { DownloadManager };
