const fs = require('fs');
const path = require('path');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function parseCookieMap(cookieStr) {
  const map = {};
  String(cookieStr || '')
    .split(';')
    .forEach((part) => {
      const idx = part.indexOf('=');
      if (idx > 0) {
        const k = part.slice(0, idx).trim();
        const v = part.slice(idx + 1).trim();
        if (k) map[k] = v;
      }
    });
  return map;
}

function calcGtk(key) {
  let hash = 5381;
  const s = String(key || '');
  for (let i = 0; i < s.length; i++) {
    hash += (hash << 5) + s.charCodeAt(i);
  }
  return hash & 0x7fffffff;
}

class QQMusicService {
  constructor(store) {
    this.store = store;
    this.authPath = path.join(store.dir, 'qqmusic-auth.json');
    this.auth = this._loadAuth();
  }

  _loadAuth() {
    try {
      if (fs.existsSync(this.authPath)) {
        return JSON.parse(fs.readFileSync(this.authPath, 'utf8'));
      }
    } catch (_) {}
    return { cookie: '', uin: '0', gtk: 5381, profile: null };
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
    this.auth = { cookie: '', uin: '0', gtk: 5381, profile: null };
    this._saveAuth();
    return this.getAuthStatus();
  }

  _headers(extra = {}) {
    return {
      'User-Agent': UA,
      Referer: 'https://y.qq.com/',
      Origin: 'https://y.qq.com',
      Cookie: this.auth.cookie || '',
      ...extra,
    };
  }

  async _musicu(payload) {
    const res = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      method: 'POST',
      headers: this._headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    return res.json();
  }

  async setCookieAndVerify(cookieStr) {
    const clean = String(cookieStr || '').trim();
    if (!clean) return { ok: false, error: 'Cookie 为空' };
    const map = parseCookieMap(clean);
    const rawUin = map.uin || map.p_uin || map.wxuin || map.o_cookie || '';
    const uin = String(rawUin).replace(/^[a-zA-Z]+0*/, '') || '0';
    const key = map.qqmusic_key || map.qm_keyst || map.p_skey || map.skey || '';
    if (!key || uin === '0') {
      return { ok: false, error: '未检测到 QQ 音乐登录凭证，请在弹窗中完成 QQ 或微信扫码登录后再关闭窗口' };
    }
    this.auth.cookie = clean;
    this.auth.uin = uin;
    this.auth.gtk = calcGtk(key);

    // Fetch user profile via homepage API
    let nickname = `QQ用户 ${uin.slice(-4)}`;
    let avatarUrl = '';
    try {
      const url = `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?format=json&inCharset=utf8&outCharset=utf-8&cid=205360838&userid=${encodeURIComponent(uin)}&reqfrom=1&reqtype=0&g_tk=${this.auth.gtk}`;
      const res = await fetch(url, { headers: this._headers() });
      const data = await res.json();
      const creator = data && data.data && data.data.creator;
      if (creator && creator.nick) {
        nickname = creator.nick;
        avatarUrl = creator.headpic || '';
      }
    } catch (_) {}

    this.auth.profile = { uin, nickname, avatarUrl };
    this._saveAuth();
    return { ok: true, profile: this.auth.profile };
  }

  _mapSong(s) {
    const mid = s.mid || s.songmid || '';
    const mediaMid = (s.file && s.file.media_mid) || s.strMediaMid || mid;
    const singers = s.singer || [];
    const album = s.album || {};
    const albumMid = album.mid || s.albummid || '';
    const hasFlac = !!(s.file && Number(s.file.size_flac) > 0) || Number(s.sizeflac) > 0;
    return {
      id: `qq_${mid || s.id}`,
      songmid: String(mid),
      mediaMid: String(mediaMid),
      source: 'qqmusic',
      lxSource: 'tx',
      title: s.name || s.title || s.songname || '未知歌曲',
      artist: Array.isArray(singers) && singers.length ? singers.map((a) => a.name).join(' / ') : '未知艺人',
      album: album.name || s.albumname || '未知专辑',
      duration: Number(s.interval || 0),
      coverUrl: albumMid ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${albumMid}.jpg` : '',
      qualityTag: hasFlac ? 'SQ' : 'QQ音乐',
    };
  }

  async search(keyword, limit = 30) {
    if (!keyword || !keyword.trim()) return [];
    const data = await this._musicu({
      comm: { ct: '19', cv: '1859', uin: this.auth.uin || '0' },
      req: {
        method: 'DoSearchForQQMusicDesktop',
        module: 'music.search.SearchCgiService',
        param: {
          grp: 1,
          num_per_page: limit,
          page_num: 1,
          query: keyword.trim(),
          search_type: 0,
        },
      },
    });
    const list = (data && data.req && data.req.data && data.req.data.body && data.req.data.body.song && data.req.data.body.song.list) || [];
    return list.map((s) => this._mapSong(s));
  }

  async getTopList(topId = 26) {
    const data = await this._musicu({
      comm: { ct: 24, cv: 0, uin: this.auth.uin || '0' },
      req: {
        module: 'musicToplist.ToplistInfoServer',
        method: 'GetDetail',
        param: { topId: Number(topId), offset: 0, num: 50 },
      },
    });
    const list = (data && data.req && data.req.data && data.req.data.songInfoList) || [];
    return list.map((s) => this._mapSong(s));
  }

  async getUserPlaylists() {
    if (!this.auth.cookie || !this.auth.uin || this.auth.uin === '0') return [];
    const playlists = [];
    try {
      const url = `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?format=json&inCharset=utf8&outCharset=utf-8&cid=205360838&userid=${encodeURIComponent(this.auth.uin)}&reqfrom=1&reqtype=0&g_tk=${this.auth.gtk}`;
      const res = await fetch(url, { headers: this._headers() });
      const data = await res.json();
      const mymusic = (data && data.data && data.data.mymusic) || [];
      for (const m of mymusic) {
        if (m.id && m.title) {
          playlists.push({
            id: String(m.id),
            name: m.title,
            coverUrl: m.laypic || m.picurl || '',
            trackCount: Number(m.num0) || 0,
            creator: this.auth.profile?.nickname || '我',
          });
        }
      }
      const mydiss = (data && data.data && data.data.mydiss && data.data.mydiss.list) || [];
      for (const d of mydiss) {
        if (d.dissid) {
          playlists.push({
            id: String(d.dissid),
            name: d.title || '我的歌单',
            coverUrl: d.picurl || '',
            trackCount: Number(d.subtitle && d.subtitle.match(/\d+/)?.[0]) || 0,
            creator: this.auth.profile?.nickname || '我',
          });
        }
      }
    } catch (_) {}

    // Also fetch created playlists via created_diss endpoint if empty
    if (!playlists.length) {
      try {
        const url2 = `https://c.y.qq.com/rsc/fcgi-bin/fcg_user_created_diss?hostuin=${encodeURIComponent(this.auth.uin)}&sin=0&size=40&format=json&inCharset=utf8&outCharset=utf-8&g_tk=${this.auth.gtk}`;
        const res2 = await fetch(url2, { headers: this._headers() });
        const d2 = await res2.json();
        const list = (d2 && d2.data && d2.data.disslist) || [];
        for (const item of list) {
          if (item.tid && item.tid !== 0) {
            playlists.push({
              id: String(item.tid),
              name: item.diss_name || '我的歌单',
              coverUrl: item.diss_cover || '',
              trackCount: Number(item.song_cnt) || 0,
              creator: this.auth.profile?.nickname || '我',
            });
          }
        }
      } catch (_) {}
    }
    return playlists;
  }

  async getPlaylistTracks(dissid) {
    const url = `https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&disstid=${encodeURIComponent(dissid)}&format=json&inCharset=utf8&outCharset=utf-8&g_tk=${this.auth.gtk}`;
    const res = await fetch(url, { headers: this._headers() });
    const data = await res.json();
    const cd = data && Array.isArray(data.cdlist) && data.cdlist[0];
    const songs = (cd && cd.songlist) || [];
    return songs.map((s) => this._mapSong(s));
  }

  async resolvePlayUrl(song, lxEngine = null, quality = 'flac') {
    const mid = song.songmid || String(song.id || '').replace(/^qq_/, '');
    const mediaMid = song.mediaMid || mid;
    if (!mid) return { ok: false, error: '无效的 QQ 音乐歌曲 ID' };

    const tryOrder = quality === 'flac' || quality === 'flac24bit'
      ? [
          { prefix: 'F000', ext: '.flac', label: 'FLAC' },
          { prefix: 'M800', ext: '.mp3', label: '320k' },
          { prefix: 'M500', ext: '.mp3', label: '128k' },
          { prefix: 'C400', ext: '.m4a', label: 'M4A' },
        ]
      : [
          { prefix: 'M800', ext: '.mp3', label: '320k' },
          { prefix: 'M500', ext: '.mp3', label: '128k' },
          { prefix: 'C400', ext: '.m4a', label: 'M4A' },
        ];

    const uin = this.auth.uin && this.auth.uin !== '0' ? this.auth.uin : '0';
    const cookieMap = parseCookieMap(this.auth.cookie || '');
    const authst = cookieMap.qqmusic_key || cookieMap.qm_keyst || '';
    const loginType = Number(cookieMap.tmeLoginType || cookieMap.login_type || 2);
    const openid = cookieMap.wxopenid || cookieMap.psrf_qqopenid || '';
    const guid = '6849152304';

    for (const fmt of tryOrder) {
      try {
        const filename = `${fmt.prefix}${mediaMid}${fmt.ext}`;
        const data = await this._musicu({
          comm: { uin, authst, tmeLoginType: loginType, openid, format: 'json', ct: 19, cv: 1859 },
          req_0: {
            module: 'vkey.GetVkeyServer',
            method: 'CgiGetVkey',
            param: {
              guid,
              songmid: [mid],
              songtype: [0],
              uin,
              loginflag: uin !== '0' ? 1 : 0,
              platform: '20',
              filename: [filename],
            },
          },
        });
        const info = data && data.req_0 && data.req_0.data;
        const midurl = info && Array.isArray(info.midurlinfo) && info.midurlinfo[0];
        const purl = midurl && midurl.purl;
        if (purl) {
          const sip = (info.sip && info.sip.find((u) => u.startsWith('http'))) || 'https://aqqmusic.tc.qq.com/';
          const finalUrl = `${sip.replace(/^http:/, 'https:')}${purl}`;
          return {
            ok: true,
            url: finalUrl,
            quality: fmt.label,
            via: 'qqmusic-official',
            headers: { Referer: 'https://y.qq.com/', Cookie: this.auth.cookie || '' },
          };
        }
      } catch (_) {}
    }

    // Fallback to LX source if installed
    if (lxEngine) {
      const lxRes = await lxEngine.resolveMusicUrl({ ...song, songmid: mid, lxSource: 'tx' }, quality);
      if (lxRes && lxRes.ok && lxRes.url) return { ...lxRes, via: 'lx-source' };
    }

    return {
      ok: false,
      error: this.auth.cookie
        ? '该歌曲暂无可用音源或需要更高权限，可尝试重新登录 QQ 音乐或启用洛雪音源'
        : '该歌曲需要登录 QQ 音乐账号（含绿钻 VIP）才可完整播放，请先点击右上角「登录 QQ 音乐」',
    };
  }
}

module.exports = { QQMusicService };
