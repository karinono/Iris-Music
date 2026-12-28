const fs = require('fs');
const path = require('path');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

class NetEaseService {
  constructor(store) {
    this.store = store;
    this.authPath = path.join(store.dir, 'netease-auth.json');
    this.auth = this._loadAuth();
  }

  _loadAuth() {
    try {
      if (fs.existsSync(this.authPath)) {
        return JSON.parse(fs.readFileSync(this.authPath, 'utf8'));
      }
    } catch (_) {}
    return { cookie: '', profile: null };
  }

  _saveAuth() {
    fs.writeFileSync(this.authPath, JSON.stringify(this.auth, null, 2), 'utf8');
  }

  getAuthStatus() {
    return {
      loggedIn: !!(this.auth.cookie && this.auth.profile),
      profile: this.auth.profile || null,
    };
  }

  logout() {
    this.auth = { cookie: '', profile: null };
    this._saveAuth();
    return this.getAuthStatus();
  }

  async setCookieAndVerify(cookieStr) {
    const clean = String(cookieStr || '').trim();
    if (!clean) return { ok: false, error: 'Cookie 为空' };
    this.auth.cookie = clean.includes('os=pc') ? clean : `${clean}; os=pc; appver=2.9.7`;
    const profile = await this.fetchAccountProfile();
    if (profile && profile.userId) {
      this.auth.profile = profile;
      this._saveAuth();
      return { ok: true, profile };
    }
    this.auth.cookie = '';
    this.auth.profile = null;
    this._saveAuth();
    return { ok: false, error: '未能验证网易云登录状态，请确认已完成登录' };
  }

  _headers(extra = {}) {
    return {
      'User-Agent': UA,
      Referer: 'https://music.163.com/',
      Cookie: this.auth.cookie || 'os=pc; appver=2.9.7',
      ...extra,
    };
  }

  async _postForm(url, params) {
    const res = await fetch(url, {
      method: 'POST',
      headers: this._headers({ 'Content-Type': 'application/x-www-form-urlencoded' }),
      body: new URLSearchParams(params).toString(),
    });
    return res.json();
  }

  async fetchAccountProfile() {
    try {
      const data = await this._postForm('https://music.163.com/api/nuser/account/get', {});
      if (data && data.profile && data.profile.userId) {
        return {
          userId: String(data.profile.userId),
          nickname: data.profile.nickname || '网易云用户',
          avatarUrl: data.profile.avatarUrl || '',
          vipType: Number(data.profile.vipType) || 0,
        };
      }
    } catch (_) {}
    return null;
  }

  _mapSong(s) {
    const ar = s.ar || s.artists || [];
    const al = s.al || s.album || {};
    const dt = Number(s.dt || s.duration || 0);
    return {
      id: `wy_${s.id}`,
      songmid: String(s.id),
      source: 'netease',
      lxSource: 'wy',
      title: s.name || '未知歌曲',
      artist: Array.isArray(ar) ? ar.map((a) => a.name).join(' / ') : '未知艺人',
      album: al.name || '未知专辑',
      duration: dt > 1000 ? dt / 1000 : dt,
      coverUrl: al.picUrl ? `${al.picUrl}?param=400y400` : '',
      qualityTag: '网易云',
    };
  }

  async search(keyword, limit = 30) {
    if (!keyword || !keyword.trim()) return [];
    const data = await this._postForm('https://music.163.com/api/cloudsearch/pc', {
      s: keyword.trim(),
      type: '1',
      offset: '0',
      limit: String(limit),
    });
    const songs = (data && data.result && data.result.songs) || [];
    return songs.map((s) => this._mapSong(s));
  }

  async getTopPlaylists(limit = 18) {
    const data = await this._postForm('https://music.163.com/api/playlist/list', {
      cat: '全部',
      order: 'hot',
      offset: '0',
      limit: String(limit),
    });
    const list = (data && data.playlists) || [];
    return list.map((p) => ({
      id: String(p.id),
      name: p.name || '推荐歌单',
      coverUrl: p.coverImgUrl ? `${p.coverImgUrl}?param=300y300` : '',
      trackCount: Number(p.trackCount) || 0,
      creator: (p.creator && p.creator.nickname) || '',
    }));
  }

  async getUserPlaylists() {
    if (!this.auth.profile || !this.auth.profile.userId) return [];
    const data = await this._postForm('https://music.163.com/api/user/playlist', {
      uid: this.auth.profile.userId,
      offset: '0',
      limit: '50',
    });
    const list = (data && data.playlist) || [];
    return list.map((p) => ({
      id: String(p.id),
      name: p.name || '我的歌单',
      coverUrl: p.coverImgUrl ? `${p.coverImgUrl}?param=300y300` : '',
      trackCount: Number(p.trackCount) || 0,
      creator: (p.creator && p.creator.nickname) || '',
    }));
  }

  async getPlaylistTracks(playlistId) {
    const data = await this._postForm('https://music.163.com/api/v6/playlist/detail', {
      id: String(playlistId),
      n: '100',
      s: '0',
    });
    const tracks = (data && data.playlist && data.playlist.tracks) || [];
    if (tracks.length) return tracks.map((s) => this._mapSong(s));
    // Fallback to v1 detail
    const res = await fetch(`https://music.163.com/api/playlist/detail?id=${encodeURIComponent(playlistId)}`, {
      headers: this._headers(),
    });
    const d2 = await res.json();
    return ((d2 && d2.result && d2.result.tracks) || []).map((s) => this._mapSong(s));
  }

  async resolvePlayUrl(song, lxEngine = null, quality = 'flac') {
    const id = song.songmid || String(song.id || '').replace(/^wy_/, '');
    if (!id) return { ok: false, error: '无效的网易云歌曲 ID' };

    // 1. Try official NetEase player API (uses logged-in cookie if available)
    try {
      const level = quality === 'flac24bit' ? 'hires' : quality === 'flac' ? 'lossless' : quality === '320k' ? 'exhigh' : 'standard';
      const data = await this._postForm('https://music.163.com/api/song/enhance/player/url/v1', {
        ids: JSON.stringify([Number(id)]),
        level,
        encodeType: 'flac',
      });
      const item = data && Array.isArray(data.data) && data.data[0];
      if (item && item.url && !item.freeTrialInfo) {
        return { ok: true, url: item.url, quality: item.level || level, via: 'netease-official' };
      }
      // If logged-in user got a trial-only or empty url, try LX source first before falling back to trial
      if (lxEngine) {
        const lxRes = await lxEngine.resolveMusicUrl({ ...song, songmid: id, lxSource: 'wy' }, quality);
        if (lxRes && lxRes.ok && lxRes.url) return { ...lxRes, via: 'lx-source' };
      }
      if (item && item.url) {
        return { ok: true, url: item.url, quality: '试听', via: 'netease-trial', isTrial: true };
      }
    } catch (_) {}

    // 2. Try LX source if installed
    if (lxEngine) {
      const lxRes = await lxEngine.resolveMusicUrl({ ...song, songmid: id, lxSource: 'wy' }, quality);
      if (lxRes && lxRes.ok && lxRes.url) return { ...lxRes, via: 'lx-source' };
    }

    // 3. Public outer link fallback (works for many non-VIP songs without login)
    const fallbackUrl = `https://music.163.com/song/media/outer/url?id=${encodeURIComponent(id)}.mp3`;
    return { ok: true, url: fallbackUrl, quality: '标准', via: 'netease-outer' };
  }
}

module.exports = { NetEaseService };
