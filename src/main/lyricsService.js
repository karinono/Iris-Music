const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeout || 9000);
  try {
    const res = await fetch(url, {
      method: options.method || 'GET',
      headers: {
        'User-Agent': UA,
        ...(options.headers || {}),
      },
      body: options.body,
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timeout);
  }
}

function cleanQueryTerm(str) {
  return String(str || '')
    .replace(/\.(mp3|flac|wav|ogg|m4a|aac|opus)$/i, '')
    .replace(/[\(（\[【][^\)）\]】]*(臻品|母带|无损|Hi-Res|SQ|HQ|Remix|Demo|Live|伴奏|纯音乐|完整版|原版|治愈版|片段|制作|48000Hz|Remaster|日|粤)[^\)）\]】]*[\)）\]】]/gi, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildSearchKeyword(title, artist) {
  const t = cleanQueryTerm(title);
  const a = cleanQueryTerm(artist);
  if (a && a !== '未知艺人' && a !== '本地文件' && !t.toLowerCase().includes(a.toLowerCase())) {
    return `${t} ${a}`.trim();
  }
  return t || a;
}

// ============================================================================
// 1. NetEase Cloud Music (POST cloudsearch/pc - stable, high hit rate)
// ============================================================================
async function searchNeteaseSongs(keyword, limit = 8) {
  if (!keyword) return [];
  const data = await fetchJson('https://music.163.com/api/cloudsearch/pc', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: 'https://music.163.com/',
      Cookie: 'os=pc; appver=2.9.7',
    },
    body: new URLSearchParams({
      s: keyword,
      type: '1',
      limit: String(limit),
      offset: '0',
    }).toString(),
  });
  const songs = (data && data.result && data.result.songs) || [];
  return songs.map((s) => ({
    provider: 'netease',
    providerLabel: '网易云',
    id: String(s.id),
    title: s.name || '',
    artist: Array.isArray(s.ar) ? s.ar.map((a) => a.name).join(' / ') : '',
    album: (s.al && s.al.name) || '',
    duration: (Number(s.dt) || 0) / 1000,
    cover: (s.al && s.al.picUrl) ? `${s.al.picUrl}?param=600y600` : '',
  }));
}

async function fetchNeteaseLyric(songId) {
  const url = `https://music.163.com/api/song/lyric?id=${encodeURIComponent(songId)}&lv=1&kv=1&tv=-1`;
  const data = await fetchJson(url, {
    headers: { Referer: 'https://music.163.com/' },
  });
  const lrc = (data && data.lrc && data.lrc.lyric) || '';
  const tlyric = (data && data.tlyric && data.tlyric.lyric) || '';
  const romalrc = (data && data.romalrc && data.romalrc.lyric) || '';
  return { lrc, tlyric, romalrc, provider: 'netease' };
}

// ============================================================================
// 2. QQ Music (u.y.qq.com search + c.y.qq.com lyrics + y.gtimg.cn 500x500 cover)
// ============================================================================
async function searchQQSongs(keyword, limit = 8) {
  if (!keyword) return [];
  const data = await fetchJson('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Referer: 'https://y.qq.com/',
    },
    body: JSON.stringify({
      comm: { ct: '19', cv: '1859', uin: '0' },
      req: {
        method: 'DoSearchForQQMusicDesktop',
        module: 'music.search.SearchCgiService',
        param: {
          grp: 1,
          num_per_page: limit,
          page_num: 1,
          query: keyword,
          search_type: 0,
        },
      },
    }),
  });
  const list = (data && data.req && data.req.data && data.req.data.body && data.req.data.body.song && data.req.data.body.song.list) || [];
  return list.map((s) => {
    const albumMid = (s.album && s.album.mid) || '';
    return {
      provider: 'qq',
      providerLabel: 'QQ音乐',
      id: String(s.mid || s.id),
      songmid: String(s.mid || ''),
      title: s.name || s.title || '',
      artist: Array.isArray(s.singer) ? s.singer.map((a) => a.name).join(' / ') : '',
      album: (s.album && s.album.name) || '',
      duration: Number(s.interval) || 0,
      cover: albumMid ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albumMid}.jpg` : '',
    };
  });
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

async function fetchQQLyric(songmid) {
  if (!songmid) return { lrc: '', tlyric: '', romalrc: '', provider: 'qq' };
  const url = `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(songmid)}&format=json&nobase64=1`;
  const data = await fetchJson(url, {
    headers: { Referer: 'https://y.qq.com/' },
  });
  const lrc = decodeHtmlEntities((data && data.lyric) || '');
  const tlyric = decodeHtmlEntities((data && data.trans) || '');
  return { lrc, tlyric, romalrc: '', provider: 'qq' };
}

// ============================================================================
// 3. Kugou Music (great for Chinese classics, indie & web hits)
// ============================================================================
async function searchKugouSongs(keyword, limit = 6) {
  if (!keyword) return [];
  const url = `http://mobilecdn.kugou.com/api/v3/search/song?format=json&keyword=${encodeURIComponent(keyword)}&page=1&pagesize=${limit}`;
  const data = await fetchJson(url);
  const list = (data && data.data && data.data.info) || [];
  return list.map((s) => ({
    provider: 'kugou',
    providerLabel: '酷狗',
    id: String(s.hash || ''),
    hash: String(s.hash || ''),
    filename: s.filename || `${s.singername} - ${s.songname}`,
    title: s.songname || '',
    artist: s.singername || '',
    album: s.album_name || '',
    duration: Number(s.duration) || 0,
    cover: '',
  }));
}

async function fetchKugouLyric(cand) {
  if (!cand || !cand.hash) return { lrc: '', tlyric: '', romalrc: '', provider: 'kugou' };
  const searchUrl = `http://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword=${encodeURIComponent(cand.filename || cand.title)}&duration=${Math.round((cand.duration || 0) * 1000)}&hash=${encodeURIComponent(cand.hash)}`;
  const searchData = await fetchJson(searchUrl);
  const best = (searchData && searchData.candidates && searchData.candidates[0]) || null;
  if (!best) return { lrc: '', tlyric: '', romalrc: '', provider: 'kugou' };

  const dlUrl = `http://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(best.id)}&accesskey=${encodeURIComponent(best.accesskey)}&fmt=lrc&charset=utf8`;
  const dlData = await fetchJson(dlUrl);
  const b64 = (dlData && dlData.content) || '';
  const lrc = b64 ? Buffer.from(b64, 'base64').toString('utf8') : '';
  return { lrc, tlyric: '', romalrc: '', provider: 'kugou' };
}

// ============================================================================
// 4. LRCLIB (full-text ?q= search - great for Japanese / English / Global)
// ============================================================================
async function searchLrclib(keyword) {
  const q = cleanQueryTerm(keyword);
  if (!q) return [];
  const url = `https://lrclib.net/api/search?q=${encodeURIComponent(q)}`;
  const data = await fetchJson(url);
  if (!Array.isArray(data)) return [];
  return data.slice(0, 6).map((item) => ({
    provider: 'lrclib',
    providerLabel: 'LRCLIB',
    id: String(item.id),
    title: item.trackName || '',
    artist: item.artistName || '',
    album: item.albumName || '',
    duration: Number(item.duration) || 0,
    cover: '',
    syncedLyrics: item.syncedLyrics || '',
    plainLyrics: item.plainLyrics || '',
  }));
}

// ============================================================================
// 5. Apple Music / iTunes Multi-Region Cover Search (JP / CN / US 600x600)
// ============================================================================
async function searchItunesCover(keyword) {
  const q = cleanQueryTerm(keyword);
  if (!q) return '';
  // Try JP first if Japanese kana present, otherwise CN then US
  const hasKana = /[\u3040-\u30ff]/.test(q);
  const countries = hasKana ? ['JP', 'US', 'CN'] : ['CN', 'JP', 'US'];
  for (const country of countries) {
    try {
      const url = `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&country=${country}&media=music&entity=song&limit=3`;
      const data = await fetchJson(url, { timeout: 6500 });
      const results = (data && data.results) || [];
      for (const item of results) {
        const art = item.artworkUrl100 || item.artworkUrl60 || '';
        if (art) return art.replace(/100x100bb|60x60bb/, '600x600bb');
      }
    } catch (_) {}
  }
  return '';
}

function scoreCandidate(cand, targetTitle, targetArtist, targetDuration) {
  let score = 0;
  const ct = (cand.title || '').toLowerCase();
  const tt = cleanQueryTerm(targetTitle).toLowerCase();
  const ca = (cand.artist || '').toLowerCase();
  const ta = cleanQueryTerm(targetArtist).toLowerCase();

  if (ct && tt) {
    if (ct === tt) score += 50;
    else if (ct.includes(tt) || tt.includes(ct)) score += 30;
  }
  if (ca && ta && ta !== '未知艺人' && ta !== '本地文件') {
    if (ca === ta) score += 35;
    else if (ca.includes(ta) || ta.includes(ca)) score += 20;
  }
  // Also handle swapped "Artist - Title" tags gracefully
  if (ct && ta && ct === ta) score += 25;
  if (ca && tt && ca === tt) score += 25;

  if (targetDuration > 5 && cand.duration > 5) {
    const diff = Math.abs(targetDuration - cand.duration);
    if (diff <= 3) score += 25;
    else if (diff <= 8) score += 15;
    else if (diff > 30) score -= 15;
  }
  if (cand.provider === 'netease') score += 8;
  if (cand.provider === 'qq') score += 7;
  if (cand.provider === 'kugou') score += 5;
  if (cand.syncedLyrics) score += 10;
  if (cand.cover) score += 4;
  return score;
}

class LyricsService {
  constructor(store) {
    this.store = store;
  }

  async searchCandidates(query, title = '', artist = '') {
    const keyword = cleanQueryTerm(query) || buildSearchKeyword(title, artist);
    if (!keyword) return [];

    const [neRes, qqRes, kgRes, lrclibRes] = await Promise.allSettled([
      searchNeteaseSongs(keyword, 8),
      searchQQSongs(keyword, 8),
      searchKugouSongs(keyword, 6),
      searchLrclib(keyword),
    ]);

    const results = [];
    if (neRes.status === 'fulfilled' && Array.isArray(neRes.value)) results.push(...neRes.value);
    if (qqRes.status === 'fulfilled' && Array.isArray(qqRes.value)) results.push(...qqRes.value);
    if (kgRes.status === 'fulfilled' && Array.isArray(kgRes.value)) results.push(...kgRes.value);
    if (lrclibRes.status === 'fulfilled' && Array.isArray(lrclibRes.value)) results.push(...lrclibRes.value);

    return results;
  }

  async fetchLyricByCandidate(cand) {
    if (!cand) return { lrc: '', tlyric: '', romalrc: '', source: '', cover: '' };
    if (cand.provider === 'netease') {
      const res = await fetchNeteaseLyric(cand.id);
      return { ...res, source: 'online:netease', cover: cand.cover || '' };
    }
    if (cand.provider === 'qq') {
      const res = await fetchQQLyric(cand.songmid || cand.id);
      return { ...res, source: 'online:qq', cover: cand.cover || '' };
    }
    if (cand.provider === 'kugou') {
      const res = await fetchKugouLyric(cand);
      return { ...res, source: 'online:kugou', cover: cand.cover || '' };
    }
    if (cand.provider === 'lrclib') {
      return {
        lrc: cand.syncedLyrics || cand.plainLyrics || '',
        tlyric: '',
        romalrc: '',
        source: 'online:lrclib',
        cover: '',
      };
    }
    return { lrc: '', tlyric: '', romalrc: '', source: '', cover: '' };
  }

  async autoMatchLyric(track) {
    if (!track) return { lrc: '', tlyric: '', romalrc: '', source: '', cover: '' };
    const keyword = buildSearchKeyword(track.title, track.artist);
    if (!keyword) return { lrc: '', tlyric: '', romalrc: '', source: '', cover: '' };

    const candidates = await this.searchCandidates(keyword, track.title, track.artist);
    if (!candidates.length) return { lrc: '', tlyric: '', romalrc: '', source: '', cover: '' };

    candidates.sort(
      (a, b) =>
        scoreCandidate(b, track.title, track.artist, track.duration || 0) -
        scoreCandidate(a, track.title, track.artist, track.duration || 0)
    );

    const bestCover = (candidates.find((c) => c.cover) || {}).cover || '';

    // Try top 5 candidates across providers until one yields real lyrics
    for (const cand of candidates.slice(0, 5)) {
      try {
        const res = await this.fetchLyricByCandidate(cand);
        if (res.lrc && res.lrc.trim().length > 10) {
          if (!res.cover && bestCover) res.cover = bestCover;
          this.cacheOnlineLyric(track.id, res);
          return res;
        }
      } catch (_) {}
    }

    return { lrc: '', tlyric: '', romalrc: '', source: '', cover: bestCover };
  }

  cacheOnlineLyric(trackId, lyricData) {
    if (!trackId || !lyricData || !lyricData.lrc) return;
    try {
      const file = path.join(this.store.lyricCacheDir, `${trackId}.online.json`);
      fs.writeFileSync(file, JSON.stringify(lyricData, null, 2), 'utf8');
    } catch (_) {}
  }

  async downloadCoverToCache(imageUrl) {
    if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) return '';
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      const res = await fetch(imageUrl, {
        headers: {
          'User-Agent': UA,
          Referer: imageUrl.includes('gtimg.cn') ? 'https://y.qq.com/' : 'https://music.163.com/',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return '';
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 1000) return '';
      const contentType = res.headers.get('content-type') || '';
      const ext = contentType.includes('png') ? '.png' : contentType.includes('webp') ? '.webp' : '.jpg';
      const hash = crypto.createHash('md5').update(buf).digest('hex').slice(0, 16);
      const outPath = path.join(this.store.coverCacheDir, `online_${hash}${ext}`);
      if (!fs.existsSync(outPath)) {
        fs.writeFileSync(outPath, buf);
      }
      return outPath;
    } catch (_) {
      return '';
    }
  }

  async fetchOnlineCoverAndMetaForTrack(track, preferredCoverUrl = '') {
    if (!track) return { coverPath: '', swapped: false, title: '', artist: '', album: '' };
    if (preferredCoverUrl) {
      const saved = await this.downloadCoverToCache(preferredCoverUrl);
      if (saved) return { coverPath: saved, swapped: false, title: '', artist: '', album: '' };
    }

    const keyword = buildSearchKeyword(track.title, track.artist);
    if (!keyword) return { coverPath: '', swapped: false, title: '', artist: '', album: '' };

    const [neRes, qqRes, itunesRes] = await Promise.allSettled([
      searchNeteaseSongs(keyword, 6),
      searchQQSongs(keyword, 6),
      searchItunesCover(keyword),
    ]);

    const candidates = [];
    if (neRes.status === 'fulfilled') candidates.push(...(neRes.value || []));
    if (qqRes.status === 'fulfilled') candidates.push(...(qqRes.value || []));

    // Check if track.title and track.artist are actually swapped based on top online matches
    let swapped = false;
    let fixedTitle = '';
    let fixedArtist = '';
    let fixedAlbum = '';
    const norm = (s) => cleanQueryTerm(s).toLowerCase().replace(/\s+/g, '');
    const tNorm = norm(track.title);
    const aNorm = norm(track.artist);

    if (candidates.length && tNorm && aNorm && aNorm !== '未知艺人' && aNorm !== '本地文件') {
      const best = candidates[0];
      const bt = norm(best.title);
      const ba = norm(best.artist);
      const normalMatch = (bt.includes(tNorm) || tNorm.includes(bt)) && (ba.includes(aNorm) || aNorm.includes(ba));
      const swappedMatch = (bt.includes(aNorm) || aNorm.includes(bt)) && (ba.includes(tNorm) || tNorm.includes(ba));
      if (swappedMatch && !normalMatch) {
        swapped = true;
        fixedTitle = track.artist;
        fixedArtist = track.title;
        if (best.album && (!track.album || track.album === track.folderName || track.album === '未知专辑')) {
          fixedAlbum = best.album;
        }
      } else if (best.album && (!track.album || track.album === track.folderName || track.album === '未知专辑')) {
        fixedAlbum = best.album;
      }
    }

    const coverUrls = [];
    for (const c of candidates) {
      if (c.cover) coverUrls.push(c.cover);
    }
    if (itunesRes.status === 'fulfilled' && itunesRes.value) {
      coverUrls.push(itunesRes.value);
    }

    // Fallback: try searching by title only, AND by artist only (in case title & artist were swapped)
    if (!coverUrls.length) {
      const fallbacks = [cleanQueryTerm(track.title), cleanQueryTerm(track.artist)].filter(
        (x) => x && x !== keyword && x !== '未知艺人' && x !== '本地文件'
      );
      for (const fb of fallbacks) {
        const [ne2, qq2, it2] = await Promise.allSettled([
          searchNeteaseSongs(fb, 3),
          searchQQSongs(fb, 3),
          searchItunesCover(fb),
        ]);
        if (ne2.status === 'fulfilled' && ne2.value?.[0]?.cover) coverUrls.push(ne2.value[0].cover);
        if (qq2.status === 'fulfilled' && qq2.value?.[0]?.cover) coverUrls.push(qq2.value[0].cover);
        if (it2.status === 'fulfilled' && it2.value) coverUrls.push(it2.value);
        if (coverUrls.length) break;
      }
    }

    let coverPath = '';
    for (const url of coverUrls) {
      const saved = await this.downloadCoverToCache(url);
      if (saved) {
        coverPath = saved;
        break;
      }
    }
    return { coverPath, swapped, title: fixedTitle, artist: fixedArtist, album: fixedAlbum };
  }

  async fetchOnlineCoverForTrack(track, preferredCoverUrl = '') {
    const res = await this.fetchOnlineCoverAndMetaForTrack(track, preferredCoverUrl);
    return res.coverPath || '';
  }

  saveSidecarLrc(track, lrcText) {
    if (!track || !track.filePath || !lrcText) return { ok: false, error: 'INVALID_TRACK_OR_LYRIC' };
    try {
      const lrcPath = path.join(
        path.dirname(track.filePath),
        `${path.basename(track.filePath, path.extname(track.filePath))}.lrc`
      );
      fs.writeFileSync(lrcPath, lrcText, 'utf8');
      return { ok: true, path: lrcPath };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }
}

module.exports = { LyricsService, searchNeteaseSongs, fetchNeteaseLyric };
