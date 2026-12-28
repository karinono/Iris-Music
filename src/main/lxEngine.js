const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const zlib = require('zlib');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function parseScriptHeader(code) {
  const meta = {
    name: '未命名音源',
    description: '',
    version: '1.0.0',
    author: '',
    homepage: '',
  };
  const headerMatch = code.match(/\/\*[\s\S]*?\*\//);
  if (!headerMatch) return meta;
  const block = headerMatch[0];
  const extract = (key) => {
    const m = block.match(new RegExp(`@${key}\\s+(.+)`));
    return m ? m[1].trim() : '';
  };
  meta.name = extract('name') || meta.name;
  meta.description = extract('description');
  meta.version = extract('version') || meta.version;
  meta.author = extract('author');
  meta.homepage = extract('homepage');
  return meta;
}

class LxSourceEngine {
  constructor(store) {
    this.store = store;
    this.indexPath = path.join(store.lxSourcesDir, 'sources.json');
    this.sources = this._loadIndex();
    this.activeRuntime = null;
    this.activeSourceId = store.getSettings().activeLxSourceId || '';
    if (this.activeSourceId) {
      this.activateSource(this.activeSourceId).catch(() => {});
    }
  }

  _loadIndex() {
    try {
      if (fs.existsSync(this.indexPath)) {
        return JSON.parse(fs.readFileSync(this.indexPath, 'utf8'));
      }
    } catch (_) {}
    return [];
  }

  _saveIndex() {
    fs.writeFileSync(this.indexPath, JSON.stringify(this.sources, null, 2), 'utf8');
  }

  listSources() {
    return this.sources.map((s) => ({
      ...s,
      active: s.id === this.activeSourceId,
      initialized: this.activeRuntime && this.activeRuntime.id === s.id ? this.activeRuntime.initialized : false,
      statusMessage:
        this.activeRuntime && this.activeRuntime.id === s.id
          ? this.activeRuntime.statusMessage
          : '',
      supportedSources:
        this.activeRuntime && this.activeRuntime.id === s.id
          ? this.activeRuntime.supportedSources
          : [],
    }));
  }

  async importFromFile(filePath) {
    const code = fs.readFileSync(filePath, 'utf8');
    return this._registerSource(code, path.basename(filePath));
  }

  async importFromUrl(url) {
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (!res.ok) throw new Error(`下载音源失败: HTTP ${res.status}`);
    const code = await res.text();
    if (!code || code.length < 30) throw new Error('音源脚本内容无效');
    return this._registerSource(code, path.basename(new URL(url).pathname) || 'online-source.js', url);
  }

  async _registerSource(code, fileName, sourceUrl = '') {
    const meta = parseScriptHeader(code);
    const id = `lx_${crypto.createHash('md5').update(meta.name + Date.now()).digest('hex').slice(0, 12)}`;
    const scriptPath = path.join(this.store.lxSourcesDir, `${id}.js`);
    fs.writeFileSync(scriptPath, code, 'utf8');

    const record = {
      id,
      name: meta.name || fileName,
      description: meta.description,
      version: meta.version,
      author: meta.author,
      homepage: meta.homepage,
      sourceUrl,
      scriptPath,
      importedAt: Date.now(),
    };
    this.sources.push(record);
    this._saveIndex();

    const activateRes = await this.activateSource(id);
    return { ok: true, source: record, activation: activateRes };
  }

  removeSource(id) {
    const idx = this.sources.findIndex((s) => s.id === id);
    if (idx === -1) return false;
    const [removed] = this.sources.splice(idx, 1);
    try {
      if (removed.scriptPath && fs.existsSync(removed.scriptPath)) {
        fs.unlinkSync(removed.scriptPath);
      }
    } catch (_) {}
    if (this.activeSourceId === id) {
      this.activeSourceId = '';
      this.activeRuntime = null;
      this.store.updateSettings({ activeLxSourceId: '' });
    }
    this._saveIndex();
    return true;
  }

  async activateSource(id) {
    const rec = this.sources.find((s) => s.id === id);
    if (!rec || !fs.existsSync(rec.scriptPath)) {
      return { ok: false, error: '音源脚本不存在' };
    }
    const code = fs.readFileSync(rec.scriptPath, 'utf8');
    this.activeSourceId = id;
    this.store.updateSettings({ activeLxSourceId: id });

    const EVENT_NAMES = {
      request: 'request',
      inited: 'inited',
      updateAlert: 'updateAlert',
    };

    const runtime = {
      id,
      initialized: false,
      statusMessage: '正在初始化...',
      supportedSources: [],
      sourcesMeta: {},
      requestHandler: null,
    };

    let resolveInit;
    const initPromise = new Promise((resolve) => {
      resolveInit = resolve;
      setTimeout(() => resolve({ ok: runtime.initialized, message: runtime.statusMessage }), 6000);
    });

    const lxApi = {
      EVENT_NAMES,
      version: '2.0.0',
      env: 'desktop',
      currentScriptInfo: {
        name: rec.name,
        description: rec.description,
        version: rec.version,
        author: rec.author,
        homepage: rec.homepage,
        rawScript: code,
      },
      on(eventName, handler) {
        if (eventName === EVENT_NAMES.request && typeof handler === 'function') {
          runtime.requestHandler = handler;
        }
      },
      send(eventName, data) {
        if (eventName === EVENT_NAMES.inited) {
          runtime.initialized = true;
          runtime.sourcesMeta = (data && data.sources) || {};
          runtime.supportedSources = Object.keys(runtime.sourcesMeta);
          runtime.statusMessage = `初始化成功 (${runtime.supportedSources.join(', ') || '通用'})`;
          resolveInit({ ok: true, message: runtime.statusMessage });
        }
        return Promise.resolve();
      },
      request(url, options, callback) {
        if (typeof options === 'function') {
          callback = options;
          options = {};
        }
        options = options || {};
        const method = (options.method || 'GET').toUpperCase();
        const headers = { 'User-Agent': UA, ...(options.headers || {}) };
        let body = options.body;
        if (options.form && typeof options.form === 'object') {
          body = new URLSearchParams(options.form).toString();
          headers['Content-Type'] = 'application/x-www-form-urlencoded';
        } else if (body && typeof body === 'object' && !Buffer.isBuffer(body)) {
          body = JSON.stringify(body);
          if (!headers['Content-Type'] && !headers['content-type']) {
            headers['Content-Type'] = 'application/json';
          }
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), options.timeout || 15000);

        fetch(url, { method, headers, body, signal: controller.signal })
          .then(async (resp) => {
            clearTimeout(timer);
            const rawText = await resp.text();
            let parsedBody = rawText;
            try {
              parsedBody = JSON.parse(rawText);
            } catch (_) {}
            const respObj = {
              statusCode: resp.status,
              statusMessage: resp.statusText,
              headers: Object.fromEntries(resp.headers.entries()),
              raw: rawText,
              body: parsedBody,
            };
            if (typeof callback === 'function') callback(null, respObj, parsedBody);
          })
          .catch((err) => {
            clearTimeout(timer);
            if (typeof callback === 'function') callback(err, null, null);
          });

        return () => controller.abort();
      },
      utils: {
        buffer: {
          from: (...args) => Buffer.from(...args),
          bufToString: (buf, format) => Buffer.from(buf).toString(format),
        },
        crypto: {
          aesEncrypt(buffer, mode, key, iv) {
            const cipher = crypto.createCipheriv(mode, key, iv);
            return Buffer.concat([cipher.update(buffer), cipher.final()]);
          },
          rsaEncrypt(buffer, key) {
            return crypto.publicEncrypt({ key, padding: crypto.constants.RSA_NO_PADDING }, buffer);
          },
          randomBytes: (size) => crypto.randomBytes(size),
          md5: (str) => crypto.createHash('md5').update(str).digest('hex'),
        },
        zlib: {
          inflate: (buf) => new Promise((res, rej) => zlib.inflate(buf, (e, d) => (e ? rej(e) : res(d)))),
          deflate: (buf) => new Promise((res, rej) => zlib.deflate(buf, (e, d) => (e ? rej(e) : res(d)))),
        },
      },
    };

    try {
      const sandbox = {
        lx: lxApi,
        globalThis: null,
        console,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        Buffer,
        URL,
        URLSearchParams,
        TextEncoder,
        TextDecoder,
        Promise,
        Math,
        Date,
        JSON,
        RegExp,
        Error,
        encodeURIComponent,
        decodeURIComponent,
        atob: (s) => Buffer.from(s, 'base64').toString('binary'),
        btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
      };
      sandbox.globalThis = sandbox;
      const context = vm.createContext(sandbox);
      vm.runInContext(code, context, { filename: rec.name, timeout: 5000 });
      this.activeRuntime = runtime;
      const result = await initPromise;
      return result;
    } catch (err) {
      runtime.statusMessage = `初始化失败: ${err.message}`;
      this.activeRuntime = runtime;
      return { ok: false, error: err.message };
    }
  }

  async resolveMusicUrl(song, quality = 'flac') {
    if (!this.activeRuntime || !this.activeRuntime.requestHandler) {
      return { ok: false, error: '请先在「洛雪在线 → 音源管理」中导入并启用一个自定义源脚本 (.js)' };
    }
    const source = song.lxSource || 'wy';
    const qualityFallbacks = quality === 'flac24bit'
      ? ['flac24bit', 'flac', '320k', '128k']
      : quality === 'flac'
      ? ['flac', '320k', '128k']
      : quality === '320k'
      ? ['320k', '128k']
      : ['128k'];

    for (const q of qualityFallbacks) {
      try {
        const res = await this.activeRuntime.requestHandler({
          source,
          action: 'musicUrl',
          info: {
            type: q,
            musicInfo: {
              id: song.songmid || song.id,
              songmid: song.songmid || song.id,
              name: song.title,
              singer: song.artist,
              albumName: song.album || '',
              hash: song.hash || '',
              strMediaMid: song.songmid || song.id,
              source,
            },
          },
        });
        if (typeof res === 'string' && /^https?:\/\//i.test(res)) {
          return { ok: true, url: res, quality: q };
        }
        if (res && typeof res.url === 'string' && /^https?:\/\//i.test(res.url)) {
          return { ok: true, url: res.url, quality: q };
        }
      } catch (_) {
        // Try next fallback quality
      }
    }
    return { ok: false, error: '当前自定义源无法解析该歌曲播放链接，请尝试更换音质或音源' };
  }

  // Online search across NetEase (wy) & Kuwo (kw) public APIs
  async searchOnline(keyword, source = 'wy', page = 1, limit = 30) {
    if (!keyword || !keyword.trim()) return [];
    if (source === 'kw') {
      return this._searchKuwo(keyword, page, limit);
    }
    return this._searchNetease(keyword, page, limit);
  }

  async _searchNetease(keyword, page = 1, limit = 30) {
    const offset = (page - 1) * limit;
    const res = await fetch('https://music.163.com/api/cloudsearch/pc', {
      method: 'POST',
      headers: {
        'User-Agent': UA,
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: 'https://music.163.com/',
        Cookie: 'os=pc; appver=2.9.7',
      },
      body: new URLSearchParams({
        s: keyword,
        type: '1',
        offset: String(offset),
        limit: String(limit),
      }).toString(),
    });
    const data = await res.json();
    const songs = (data && data.result && data.result.songs) || [];
    return songs.map((s) => ({
      id: `wy_${s.id}`,
      songmid: String(s.id),
      source: 'online',
      lxSource: 'wy',
      title: s.name || '未知歌曲',
      artist: Array.isArray(s.ar) ? s.ar.map((a) => a.name).join(' / ') : '未知艺人',
      album: (s.al && s.al.name) || '未知专辑',
      duration: (Number(s.dt) || 0) / 1000,
      coverUrl: (s.al && s.al.picUrl) ? `${s.al.picUrl}?param=400y400` : '',
      qualityTag: '在线',
    }));
  }

  async _searchKuwo(keyword, page = 1, limit = 30) {
    const url = `http://search.kuwo.cn/r.s?all=${encodeURIComponent(keyword)}&ft=music&itemset=web_2013&client=kt&pn=${page - 1}&rn=${limit}&rformat=json&encoding=utf8`;
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    const raw = await res.text();
    const fixed = raw.replace(/'/g, '"');
    let data;
    try {
      data = JSON.parse(fixed);
    } catch (_) {
      return [];
    }
    const list = (data && data.abslist) || [];
    return list.map((item) => {
      const rid = String(item.MUSICRID || '').replace(/^MUSIC_/, '');
      return {
        id: `kw_${rid}`,
        songmid: rid,
        source: 'online',
        lxSource: 'kw',
        title: (item.SONGNAME || '未知歌曲').replace(/&nbsp;/g, ' '),
        artist: (item.ARTIST || '未知艺人').replace(/&nbsp;/g, ' '),
        album: (item.ALBUM || '未知专辑').replace(/&nbsp;/g, ' '),
        duration: Number(item.DURATION) || 0,
        coverUrl: item.web_albumpic_short
          ? `https://img4.kuwo.cn/star/albumcover/${item.web_albumpic_short}`
          : '',
        qualityTag: '在线',
      };
    });
  }

  async getNeteaseTopList(listId = '3778678') {
    // 3778678: 热歌榜, 19723756: 飙升榜, 3779629: 新歌榜, 2884035: 原创榜
    const url = `https://music.163.com/api/playlist/detail?id=${encodeURIComponent(listId)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Referer: 'https://music.163.com/' },
    });
    const data = await res.json();
    const tracks = (data && data.result && data.result.tracks) || [];
    return tracks.slice(0, 50).map((s) => ({
      id: `wy_${s.id}`,
      songmid: String(s.id),
      source: 'online',
      lxSource: 'wy',
      title: s.name || '未知歌曲',
      artist: Array.isArray(s.artists) ? s.artists.map((a) => a.name).join(' / ') : '未知艺人',
      album: (s.album && s.album.name) || '未知专辑',
      duration: (Number(s.duration) || 0) / 1000,
      coverUrl: (s.album && s.album.picUrl) ? `${s.album.picUrl}?param=400y400` : '',
      qualityTag: '榜单',
    }));
  }
}

module.exports = { LxSourceEngine };
