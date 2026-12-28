const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

function execFileAsync(cmd, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 20 * 1024 * 1024, windowsHide: true, ...options }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || err.message));
      resolve(stdout);
    });
  });
}

class YouTubeMusicService {
  constructor(store) {
    this.store = store;
    this.cookieFilePath = path.join(store.dir, 'ytmusic-cookies.txt');
    this.authPath = path.join(store.dir, 'ytmusic-auth.json');
    this.auth = this._loadAuth();
    this.urlCache = new Map(); // videoId -> { url, expiresAt }
    this._cachedSysProxy = null;
  }

  _loadAuth() {
    try {
      if (fs.existsSync(this.authPath)) {
        return JSON.parse(fs.readFileSync(this.authPath, 'utf8'));
      }
    } catch (_) {}
    return { loggedIn: false, accountLabel: '' };
  }

  _saveAuth() {
    fs.writeFileSync(this.authPath, JSON.stringify(this.auth, null, 2), 'utf8');
  }

  getAuthStatus() {
    const hasCookies = fs.existsSync(this.cookieFilePath) && fs.statSync(this.cookieFilePath).size > 50;
    return {
      loggedIn: !!(this.auth.loggedIn && hasCookies),
      accountLabel: this.auth.accountLabel || (hasCookies ? 'Google / YT Music 账号' : ''),
    };
  }

  logout() {
    this.auth = { loggedIn: false, accountLabel: '' };
    this._saveAuth();
    try {
      if (fs.existsSync(this.cookieFilePath)) fs.unlinkSync(this.cookieFilePath);
    } catch (_) {}
    return this.getAuthStatus();
  }

  // Save Electron session cookies in Netscape format for yt-dlp
  saveNetscapeCookies(cookies, accountLabel = 'Google / YT Music 账号') {
    const lines = ['# Netscape HTTP Cookie File'];
    let hasAuthCookie = false;
    for (const c of cookies || []) {
      if (!c.domain || !c.name) continue;
      if (['SAPISID', '__Secure-3PAPISID', 'SID', 'HSID'].includes(c.name)) {
        hasAuthCookie = true;
      }
      const domain = c.domain.startsWith('.') ? c.domain : `.${c.domain}`;
      const includeSub = 'TRUE';
      const p = c.path || '/';
      const secure = c.secure ? 'TRUE' : 'FALSE';
      const exp = c.expirationDate ? Math.floor(c.expirationDate) : 0;
      lines.push(`${domain}\t${includeSub}\t${p}\t${secure}\t${exp}\t${c.name}\t${c.value}`);
    }
    if (!hasAuthCookie) {
      return { ok: false, error: '未检测到 Google 登录凭证，请先在弹窗中完成登录' };
    }
    fs.writeFileSync(this.cookieFilePath, lines.join('\n'), 'utf8');
    this.auth = { loggedIn: true, accountLabel };
    this._saveAuth();
    return { ok: true, status: this.getAuthStatus() };
  }

  async detectProxy() {
    const custom = (this.store.getSettings().proxyUrl || '').trim();
    if (custom) return custom;
    if (this._cachedSysProxy !== null) return this._cachedSysProxy;
    try {
      const out = await execFileAsync('powershell.exe', [
        '-NoProfile',
        '-Command',
        "$r = Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings' -ErrorAction SilentlyContinue; if ($r.ProxyEnable -eq 1 -and $r.ProxyServer) { Write-Output $r.ProxyServer }",
      ], { timeout: 4000 });
      const raw = String(out || '').trim();
      if (raw) {
        const proxy = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
        this._cachedSysProxy = proxy;
        return proxy;
      }
    } catch (_) {}
    this._cachedSysProxy = '';
    return '';
  }

  async _baseArgs() {
    const args = ['--no-warnings', '--ignore-errors'];
    const proxy = await this.detectProxy();
    if (proxy) args.push('--proxy', proxy);
    if (this.getAuthStatus().loggedIn && fs.existsSync(this.cookieFilePath)) {
      args.push('--cookies', this.cookieFilePath);
    }
    return args;
  }

  _mapEntry(e, albumLabel = 'YouTube Music') {
    const vid = e.id || '';
    const thumb =
      e.thumbnail ||
      (Array.isArray(e.thumbnails) && e.thumbnails.length ? e.thumbnails[e.thumbnails.length - 1].url : '') ||
      (vid ? `https://i.ytimg.com/vi/${vid}/hqdefault.jpg` : '');
    return {
      id: `ytm_${vid}`,
      videoId: vid,
      source: 'ytmusic',
      title: e.title || '未知曲目',
      artist: e.artist || e.channel || e.uploader || 'YouTube',
      album: e.album || albumLabel,
      duration: Number(e.duration) || 0,
      coverUrl: thumb,
      qualityTag: 'YTM',
    };
  }

  async search(keyword, limit = 18) {
    if (!keyword || !keyword.trim()) return [];
    const args = await this._baseArgs();
    args.push('--flat-playlist', '--dump-single-json', `ytsearch${limit}:${keyword.trim()}`);
    const stdout = await execFileAsync('yt-dlp', args, { timeout: 25000 });
    const data = JSON.parse(stdout);
    const entries = (data && data.entries) || [];
    return entries.filter((e) => e && e.id).map((e) => this._mapEntry(e));
  }

  async fetchPlaylistByUrl(playlistUrl) {
    if (!playlistUrl || !/^https?:\/\//i.test(playlistUrl.trim())) {
      throw new Error('请输入有效的 YouTube / YT Music 歌单链接');
    }
    const args = await this._baseArgs();
    args.push('--flat-playlist', '--playlist-end', '50', '--dump-single-json', playlistUrl.trim());
    const stdout = await execFileAsync('yt-dlp', args, { timeout: 30000 });
    const data = JSON.parse(stdout);
    const entries = (data && data.entries) || [];
    const title = (data && data.title) || 'YouTube Music 歌单';
    return {
      title,
      tracks: entries.filter((e) => e && e.id).map((e) => this._mapEntry(e, title)),
    };
  }

  async getLikedMusic() {
    if (!this.getAuthStatus().loggedIn) {
      throw new Error('请先登录 YouTube Music 账号');
    }
    return this.fetchPlaylistByUrl('https://music.youtube.com/playlist?list=LM');
  }

  async resolveAudioUrl(song) {
    const vid = song.videoId || String(song.id || '').replace(/^ytm_/, '');
    if (!vid) return { ok: false, error: '无效的 YouTube Video ID' };

    const cached = this.urlCache.get(vid);
    if (cached && cached.expiresAt > Date.now()) {
      return { ok: true, url: cached.url, quality: 'YTM' };
    }

    try {
      const args = await this._baseArgs();
      args.push(
        '-f',
        'bestaudio[ext=m4a]/bestaudio/best',
        '--no-playlist',
        '-g',
        `https://www.youtube.com/watch?v=${vid}`
      );
      const stdout = await execFileAsync('yt-dlp', args, { timeout: 25000 });
      const url = String(stdout || '').trim().split(/\r?\n/)[0];
      if (!url || !/^https?:\/\//i.test(url)) {
        return { ok: false, error: '未解析到 YT Music 音频流' };
      }
      this.urlCache.set(vid, { url, expiresAt: Date.now() + 90 * 60 * 1000 });
      return { ok: true, url, quality: 'YTM' };
    } catch (err) {
      const msg = String(err.message || '');
      if (/sign in to confirm|not a bot|cookies/i.test(msg)) {
        return { ok: false, error: '当前代理节点需要验证账号，请先点击右上角「登录 YT Music」后再播放' };
      }
      return { ok: false, error: `YT Music 解析失败: ${msg.slice(0, 120)}` };
    }
  }
}

module.exports = { YouTubeMusicService };
