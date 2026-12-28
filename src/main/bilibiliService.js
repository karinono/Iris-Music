const fs = require('fs');
const path = require('path');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function stripHtmlTags(str) {
  return String(str || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
}

function parseDurationStr(str) {
  if (typeof str === 'number') return str;
  const parts = String(str || '0:0').split(':').map(Number);
  if (parts.length === 2) return (parts[0] || 0) * 60 + (parts[1] || 0);
  if (parts.length === 3) return (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0);
  return 0;
}

class BilibiliService {
  constructor(store) {
    this.store = store;
    this.authPath = path.join(store.dir, 'bilibili-auth.json');
    this.auth = this._loadAuth();
    this.buvidCookie = '';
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

  async _ensureGuestCookie() {
    if (this.auth.cookie) return this.auth.cookie;
    if (this.buvidCookie) return this.buvidCookie;
    try {
      const res = await fetch('https://api.bilibili.com/x/frontend/finger/spi', {
        headers: { 'User-Agent': UA },
      });
      const data = await res.json();
      if (data && data.data && data.data.b_3) {
        this.buvidCookie = `buvid3=${data.data.b_3}; buvid4=${data.data.b_4 || ''}`;
      }
    } catch (_) {}
    return this.buvidCookie;
  }

  async _headers(extra = {}) {
    const cookie = await this._ensureGuestCookie();
    return {
      'User-Agent': UA,
      Referer: 'https://www.bilibili.com/',
      Origin: 'https://www.bilibili.com',
      ...(cookie ? { Cookie: cookie } : {}),
      ...extra,
    };
  }

  // Official Bilibili Web QR Code Login
  async generateQrCode() {
    const res = await fetch('https://passport.bilibili.com/x/passport-login/web/qrcode/generate', {
      headers: { 'User-Agent': UA },
    });
    const data = await res.json();
    if (!data || data.code !== 0 || !data.data) {
      return { ok: false, error: '生成 B站二维码失败' };
    }
    return {
      ok: true,
      url: data.data.url,
      qrcodeKey: data.data.qrcode_key,
    };
  }

  async pollQrCode(qrcodeKey) {
    const url = `https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(qrcodeKey)}`;
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    const data = await res.json();
    const d = data && data.data;
    if (!d) return { ok: false, code: -1, message: '轮询失败' };

    if (d.code === 0) {
      // Extract cookies from Set-Cookie headers
      const setCookies = typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : [res.headers.get('set-cookie') || ''];
      const kv = [];
      for (const line of setCookies) {
        const pair = String(line).split(';')[0].trim();
        if (pair && pair.includes('=')) kv.push(pair);
      }
      this.auth.cookie = kv.join('; ');
      const profile = await this.fetchProfile();
      this.auth.profile = profile;
      this._saveAuth();
      return { ok: true, code: 0, message: '登录成功', profile };
    }
    return { ok: false, code: d.code, message: d.message || '等待扫码' };
  }

  async fetchProfile() {
    try {
      const res = await fetch('https://api.bilibili.com/x/web-interface/nav', {
        headers: await this._headers(),
      });
      const data = await res.json();
      if (data && data.code === 0 && data.data && data.data.isLogin) {
        return {
          mid: String(data.data.mid),
          nickname: data.data.uname || 'B站用户',
          avatarUrl: data.data.face || '',
        };
      }
    } catch (_) {}
    return null;
  }

  async search(keyword, page = 1) {
    if (!keyword || !keyword.trim()) return [];
    const url = `https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent(keyword.trim())}&page=${page}&page_size=24`;
    const res = await fetch(url, { headers: await this._headers() });
    const data = await res.json();
    const list = (data && data.data && data.data.result) || [];
    return list.map((item) => {
      let pic = item.pic || '';
      if (pic.startsWith('//')) pic = `https:${pic}`;
      return {
        id: `bili_${item.bvid}`,
        bvid: item.bvid,
        aid: item.aid,
        source: 'bilibili',
        title: stripHtmlTags(item.title),
        artist: item.author || 'UP主',
        album: 'Bilibili',
        duration: parseDurationStr(item.duration),
        coverUrl: pic,
        qualityTag: 'B站',
      };
    });
  }

  async getMusicRanking() {
    // rid=3 is Music zone
    const res = await fetch('https://api.bilibili.com/x/web-interface/ranking/v2?rid=3&type=all', {
      headers: await this._headers(),
    });
    const data = await res.json();
    const list = (data && data.data && data.data.list) || [];
    return list.slice(0, 40).map((item) => ({
      id: `bili_${item.bvid}`,
      bvid: item.bvid,
      cid: item.cid,
      source: 'bilibili',
      title: item.title || '未知视频',
      artist: (item.owner && item.owner.name) || 'UP主',
      album: 'B站音乐区热门',
      duration: Number(item.duration) || 0,
      coverUrl: item.pic || '',
      qualityTag: 'B站',
    }));
  }

  async getUserFavFolders() {
    if (!this.auth.profile || !this.auth.profile.mid) return [];
    const url = `https://api.bilibili.com/x/v3/fav/folder/created/list-all?up_mid=${encodeURIComponent(this.auth.profile.mid)}`;
    const res = await fetch(url, { headers: await this._headers() });
    const data = await res.json();
    const list = (data && data.data && data.data.list) || [];
    return list.map((f) => ({
      id: String(f.id),
      title: f.title || '默认收藏夹',
      mediaCount: Number(f.media_count) || 0,
    }));
  }

  async getFavFolderTracks(mediaId) {
    const url = `https://api.bilibili.com/x/v3/fav/resource/list?media_id=${encodeURIComponent(mediaId)}&pn=1&ps=40`;
    const res = await fetch(url, { headers: await this._headers() });
    const data = await res.json();
    const list = (data && data.data && data.data.medias) || [];
    return list
      .filter((m) => m && m.bvid && m.title !== '已失效视频')
      .map((m) => ({
        id: `bili_${m.bvid}`,
        bvid: m.bvid,
        source: 'bilibili',
        title: m.title || '未知标题',
        artist: (m.upper && m.upper.name) || 'UP主',
        album: 'B站收藏夹',
        duration: Number(m.duration) || 0,
        coverUrl: m.cover || '',
        qualityTag: 'B站',
      }));
  }

  async resolveAudioUrl(song) {
    const bvid = song.bvid || String(song.id || '').replace(/^bili_/, '');
    if (!bvid) return { ok: false, error: '无效的 BVID' };

    try {
      // 1. Get cid if missing
      let cid = song.cid;
      if (!cid) {
        const viewRes = await fetch(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`, {
          headers: await this._headers(),
        });
        const viewData = await viewRes.json();
        cid = viewData && viewData.data && viewData.data.cid;
      }
      if (!cid) return { ok: false, error: '无法获取 B站视频 CID' };

      // 2. Request DASH playurl (fnval=16 returns separate high-bitrate audio streams)
      const playRes = await fetch(
        `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${encodeURIComponent(cid)}&fnval=16&fourk=1`,
        { headers: await this._headers() }
      );
      const playData = await playRes.json();
      const dash = playData && playData.data && playData.data.dash;
      if (dash && Array.isArray(dash.audio) && dash.audio.length) {
        // Pick highest bandwidth audio stream (flac/dolby or 30280 high-bitrate m4a)
        const sorted = [...dash.audio].sort((a, b) => (Number(b.bandwidth) || 0) - (Number(a.bandwidth) || 0));
        const best = sorted[0];
        const audioUrl = best.baseUrl || best.base_url || (best.backupUrl && best.backupUrl[0]);
        if (audioUrl) {
          return {
            ok: true,
            url: audioUrl,
            referer: `https://www.bilibili.com/video/${bvid}`,
            cookie: this.auth.cookie || this.buvidCookie || '',
            quality: best.id >= 30280 ? 'HQ' : 'B站',
          };
        }
      }

      // Fallback durl
      const durl = playData && playData.data && playData.data.durl && playData.data.durl[0];
      if (durl && durl.url) {
        return {
          ok: true,
          url: durl.url,
          referer: `https://www.bilibili.com/video/${bvid}`,
          cookie: this.auth.cookie || this.buvidCookie || '',
          quality: 'B站',
        };
      }
      return { ok: false, error: '未解析到 B站音频流' };
    } catch (err) {
      return { ok: false, error: `B站解析失败: ${err.message}` };
    }
  }
}

module.exports = { BilibiliService };
