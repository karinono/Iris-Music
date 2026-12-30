import { parseLyrics, findActiveLyricIndex } from './lyricsParser.js';
import { AudioEngine, EQ_FREQUENCIES, EQ_PRESETS, extractColorsFromImage } from './audioEngine.js';

const api = window.olbyine;
const DEFAULT_COVER =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300">
      <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#6c5ce7"/><stop offset="50%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#ec4899"/>
      </linearGradient></defs>
      <rect width="300" height="300" fill="url(#g)"/>
      <circle cx="150" cy="150" r="64" fill="rgba(255,255,255,0.16)"/>
      <path d="M135 190V118l52-10v64" fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="122" cy="190" r="14" fill="#fff"/><circle cx="174" cy="174" r="14" fill="#fff"/>
    </svg>`
  );

const ACCENT_COLORS = ['#7c6cff', '#3b82f6', '#06b6d4', '#10b981', '#f59e0b', '#ec4899', '#ef4444'];

const state = {
  settings: {},
  library: { folders: [], tracks: [] },
  playlists: { favorites: [], custom: [], onlineTracks: {} },
  downloads: { tasks: [], dir: '' },
  lxSources: [],
  currentView: 'home',
  viewFilter: null, // { type: 'folder'|'album'|'artist'|'playlist', key, title }
  searchQuery: '',
  onlineSearchResults: [],
  onlineSearchSource: 'wy',
  onlineKeyword: '',
  topListId: '3778678',
  topListTracks: [],
  coverflowIdx: 0,

  // NetEase / QQ Music / Bilibili / YT Music states
  neAuth: { loggedIn: false, profile: null },
  neTab: 'search', // 'search' | 'hot' | 'mine'
  neKeyword: '',
  neSongs: [],
  nePlaylists: [],
  neActivePlaylist: null,

  qqAuth: { loggedIn: false, profile: null },
  qqTab: 'search', // 'search' | 'hot' | 'mine'
  qqKeyword: '',
  qqSongs: [],
  qqPlaylists: [],
  qqActivePlaylist: null,

  biliAuth: { loggedIn: false, profile: null },
  biliTab: 'search', // 'search' | 'ranking' | 'fav'
  biliKeyword: '',
  biliSongs: [],
  biliFavFolders: [],
  biliActiveFolder: null,

  ytmAuth: { loggedIn: false, accountLabel: '' },
  ytmTab: 'search', // 'search' | 'playlist' | 'liked'
  ytmKeyword: '',
  ytmPlaylistUrl: '',
  ytmSongs: [],

  // Playback
  queue: [],
  currentIndex: -1,
  isPlaying: false,
  currentTrack: null,

  // Lyrics
  rawLrc: '',
  rawTlyric: '',
  lyricSource: '',
  lyricLines: [],
  activeLyricIdx: -1,
  lyricOffsetMs: 0,
  floatingLyricsOpen: false,
};

const audio = document.getElementById('audioPlayer');
const audioEngine = new AudioEngine(audio);

// Soft Felt Piano UI Sound Synthesizer (gentle, low-volume, warm resonance)
// C Major Pentatonic: C4, D4, E4, G4, A4, C5, D5, E5, G5, A5
const PIANO_HZ = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99, 880.0];
let uiAudioCtx = null;
let uiBusNode = null;
let lastHoverSoundAt = 0;

function ensureUiAudioCtx() {
  if (!uiAudioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    uiAudioCtx = new Ctx();

    // Subtle warm piano body ambience
    uiBusNode = uiAudioCtx.createGain();
    uiBusNode.gain.value = 1.0;

    const delay = uiAudioCtx.createDelay(0.4);
    delay.delayTime.value = 0.11;
    const feedback = uiAudioCtx.createGain();
    feedback.gain.value = 0.18;
    const damp = uiAudioCtx.createBiquadFilter();
    damp.type = 'lowpass';
    damp.frequency.value = 1100;
    const wetGain = uiAudioCtx.createGain();
    wetGain.gain.value = 0.18;

    uiBusNode.connect(uiAudioCtx.destination);
    uiBusNode.connect(delay);
    delay.connect(damp);
    damp.connect(feedback);
    feedback.connect(delay);
    damp.connect(wetGain);
    wetGain.connect(uiAudioCtx.destination);
  }
  if (uiAudioCtx.state === 'suspended') {
    uiAudioCtx.resume().catch(() => {});
  }
  return uiAudioCtx;
}

function triggerPianoNote(ctx, freq, peakGain, decaySec, startTime) {
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.min(2200, freq * 4.2), startTime);
  filter.frequency.exponentialRampToValueAtTime(Math.max(360, freq * 1.4), startTime + decaySec * 0.65);

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, startTime);
  env.gain.linearRampToValueAtTime(peakGain, startTime + 0.006); // crisp soft hammer strike
  env.gain.exponentialRampToValueAtTime(peakGain * 0.35, startTime + 0.09);
  env.gain.exponentialRampToValueAtTime(0.0003, startTime + decaySec);

  // Main string (triangle for warm piano harmonics) + subtle fundamental sine
  const osc1 = ctx.createOscillator();
  osc1.type = 'triangle';
  osc1.frequency.setValueAtTime(freq, startTime);

  const osc2 = ctx.createOscillator();
  const g2 = ctx.createGain();
  osc2.type = 'sine';
  osc2.frequency.setValueAtTime(freq * 2.0, startTime);
  g2.gain.value = 0.18;

  osc1.connect(filter);
  osc2.connect(g2);
  g2.connect(filter);
  filter.connect(env);
  env.connect(uiBusNode);

  osc1.start(startTime);
  osc2.start(startTime);
  osc1.stop(startTime + decaySec + 0.03);
  osc2.stop(startTime + decaySec + 0.03);
}

function playUiChime(index = 0, type = 'hover') {
  if (state.settings.uiSoundEnabled === false) return;
  const nowMs = performance.now();
  if (type === 'hover' && nowMs - lastHoverSoundAt < 55) return;
  if (type === 'hover') lastHoverSoundAt = nowMs;

  const ctx = ensureUiAudioCtx();
  if (!ctx || !uiBusNode) return;
  const now = ctx.currentTime;
  const freq = PIANO_HZ[Math.abs(index) % PIANO_HZ.length];

  if (type === 'click') {
    // Gentle low-volume piano chord touch
    triggerPianoNote(ctx, freq, 0.03, 0.68, now);
    triggerPianoNote(ctx, freq * 1.25, 0.016, 0.56, now + 0.028);
  } else {
    // Very soft, delicate single piano key tap
    triggerPianoNote(ctx, freq, 0.018, 0.42, now);
  }
}

function triggerHapticPop(elNode) {
  if (!elNode) return;
  elNode.classList.remove('haptic-click');
  void elNode.offsetWidth;
  elNode.classList.add('haptic-click');
}

// DOM refs
const el = {
  bgLayer: document.getElementById('bg-layer'),
  bgOverlay: document.getElementById('bg-overlay'),
  contentArea: document.getElementById('contentArea'),
  globalSearch: document.getElementById('globalSearchInput'),
  badgeAllSongs: document.getElementById('badgeAllSongs'),
  badgeFavorites: document.getElementById('badgeFavorites'),
  badgeDownloads: document.getElementById('badgeDownloads'),
  customPlaylistsNav: document.getElementById('customPlaylistsNav'),

  miniCover: document.getElementById('miniCover'),
  miniTitle: document.getElementById('miniTitle'),
  miniArtist: document.getElementById('miniArtist'),
  miniBadge: document.getElementById('miniBadge'),
  btnMiniFav: document.getElementById('btnMiniFav'),
  btnPlayPause: document.getElementById('btnPlayPause'),
  iconPlay: document.getElementById('iconPlay'),
  iconPause: document.getElementById('iconPause'),
  btnMode: document.getElementById('btnMode'),
  btnDesktopLyrics: document.getElementById('btnDesktopLyrics'),
  timeCurrent: document.getElementById('timeCurrent'),
  timeTotal: document.getElementById('timeTotal'),
  miniProgressTrack: document.getElementById('miniProgressTrack'),
  miniProgressFill: document.getElementById('miniProgressFill'),
  miniProgressThumb: document.getElementById('miniProgressThumb'),
  volumeSlider: document.getElementById('volumeSlider'),

  // Now Playing
  npOverlay: document.getElementById('nowPlayingOverlay'),
  blob1: document.getElementById('blob1'),
  blob2: document.getElementById('blob2'),
  blob3: document.getElementById('blob3'),
  npSourceTag: document.getElementById('npSourceTag'),
  npStageCanvas: document.getElementById('npStageCanvas'),
  btnEnterImmersive: document.getElementById('btnEnterImmersive'),
  immersiveVizOverlay: document.getElementById('immersiveVizOverlay'),
  immersiveVizCanvas: document.getElementById('immersiveVizCanvas'),
  npCoverCard: document.getElementById('npCoverCard'),
  npCoverImg: document.getElementById('npCoverImg'),
  npTitle: document.getElementById('npTitle'),
  npArtist: document.getElementById('npArtist'),
  npAlbum: document.getElementById('npAlbum'),
  npQualityBadge: document.getElementById('npQualityBadge'),
  btnNpFav: document.getElementById('btnNpFav'),
  npSpectrum: document.getElementById('npSpectrumCanvas'),
  npProgressTrack: document.getElementById('npProgressTrack'),
  npProgressFill: document.getElementById('npProgressFill'),
  npProgressThumb: document.getElementById('npProgressThumb'),
  npTimeCurrent: document.getElementById('npTimeCurrent'),
  npTimeTotal: document.getElementById('npTimeTotal'),
  npIconPlay: document.getElementById('npIconPlay'),
  npIconPause: document.getElementById('npIconPause'),
  btnToggleVinyl: document.getElementById('btnToggleVinyl'),
  vizPickerPopover: document.getElementById('vizPickerPopover'),
  btnNpFloatingLyrics: document.getElementById('btnNpFloatingLyrics'),

  lyricsViewport: document.getElementById('lyricsViewport'),
  lyricsList: document.getElementById('lyricsList'),
  lyricSourceStatus: document.getElementById('lyricSourceStatus'),
  btnToggleTrans: document.getElementById('btnToggleTrans'),

  queueDrawer: document.getElementById('queueDrawer'),
  queueList: document.getElementById('queueList'),
  queueCount: document.getElementById('queueCount'),

  modalBackdrop: document.getElementById('modalBackdrop'),
  modalCard: document.getElementById('modalCard'),
  toastContainer: document.getElementById('toastContainer'),
};

function toast(msg, duration = 2600) {
  const node = document.createElement('div');
  node.className = 'toast';
  node.textContent = msg;
  el.toastContainer.appendChild(node);
  setTimeout(() => {
    node.style.opacity = '0';
    node.style.transition = 'opacity 0.25s';
    setTimeout(() => node.remove(), 260);
  }, duration);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isEn() {
  return state.settings && state.settings.language === 'en';
}

function t(zh, en) {
  return isEn() ? en : zh;
}

function applyLanguage() {
  const en = isEn();
  document.documentElement.lang = en ? 'en' : 'zh-CN';
  if (el.globalSearch) {
    el.globalSearch.placeholder = en
      ? 'Search local songs, artists, albums, or press Enter for online...'
      : '搜索本地歌曲、艺人、专辑，或回车全网搜索...';
  }
  const navMap = {
    home: en ? 'Home' : '首页',
    songs: en ? 'All Songs' : '全部歌曲',
    folders: en ? 'Folders' : '文件夹',
    albums: en ? 'Albums' : '专辑',
    artists: en ? 'Artists' : '艺人 / 作曲人',
    favorites: en ? 'Favorites' : '我喜欢的',
    downloads: en ? 'Downloads' : '下载管理',
    netease: en ? 'NetEase Music' : '网易云音乐',
    qqmusic: en ? 'QQ Music' : 'QQ 音乐',
    bilibili: en ? 'Bilibili Music' : 'Bilibili 音乐',
    ytmusic: 'YouTube Music',
    'lx-search': en ? 'Online Search' : '在线搜歌',
    'lx-toplist': en ? 'Top Charts' : '热门排行榜',
    'lx-sources': en ? 'LX Sources' : '洛雪音源管理',
    settings: en ? 'Appearance & Settings' : '外观与设置',
  };
  document.querySelectorAll('.sidebar .nav-item[data-view]').forEach((btn) => {
    const span = btn.querySelector('span');
    if (span && navMap[btn.dataset.view]) span.textContent = navMap[btn.dataset.view];
  });
  const groupTitles = document.querySelectorAll('.sidebar .nav-group-title');
  const gLabels = en
    ? ['Local Library', 'Streaming Platforms', 'LX Custom Sources', 'My Playlists']
    : ['本地音乐库', '在线音乐平台', '洛雪自定义源', '自建歌单'];
  groupTitles.forEach((node, idx) => {
    if (!gLabels[idx]) return;
    const sp = node.querySelector('span');
    if (sp) sp.textContent = gLabels[idx];
    else node.textContent = gLabels[idx];
  });

  const closeNpSpan = document.querySelector('#btnCloseNowPlaying span');
  if (closeNpSpan) closeNpSpan.textContent = en ? 'Minimize' : '收起';
  if (el.btnNpFloatingLyrics) el.btnNpFloatingLyrics.textContent = en ? 'Desktop Lyrics' : '桌面歌词';
  const btnNpEq = document.getElementById('btnNpEq');
  if (btnNpEq) btnNpEq.textContent = en ? 'Equalizer' : '均衡器';
  const btnSearchLrc = document.getElementById('btnSearchLyricsModal');
  if (btnSearchLrc) btnSearchLrc.textContent = en ? 'Search Lyrics' : '联网搜词';
  if (el.btnToggleTrans) el.btnToggleTrans.textContent = en ? 'Trans' : '译';
  const btnImp = document.getElementById('btnImportLrc');
  if (btnImp) btnImp.textContent = en ? 'Import LRC' : '导入LRC';
  const btnSav = document.getElementById('btnSaveLrc');
  if (btnSav) btnSav.textContent = en ? 'Save LRC' : '存为LRC';
  const btnImmSw = document.getElementById('btnImmSwitchMode');
  if (btnImmSw) btnImmSw.textContent = en ? 'Switch Effect' : '切换特效';
  const btnExitImm = document.getElementById('btnExitImmersive');
  if (btnExitImm) btnExitImm.textContent = en ? 'Exit Immersive' : '退出沉浸';
  const btnClearQ = document.getElementById('btnClearQueue');
  if (btnClearQ) btnClearQ.textContent = en ? 'Clear' : '清空';
  const qHeader = document.querySelector('#queueDrawer .drawer-header h3');
  if (qHeader) {
    const cnt = state.queue.length ? `(${state.queue.length})` : '';
    qHeader.innerHTML = `${en ? 'Play Queue' : '播放队列'} <span id="queueCount" class="muted">${cnt}</span>`;
    el.queueCount = document.getElementById('queueCount');
  }
  const btnDeskLrcTxt = document.querySelector('#btnDesktopLyrics .txt-icon');
  if (btnDeskLrcTxt) btnDeskLrcTxt.textContent = en ? 'LRC' : '词';
  if (!state.currentTrack) {
    if (el.miniTitle) el.miniTitle.textContent = en ? 'Not Playing' : '未播放音乐';
    if (el.miniArtist) el.miniArtist.textContent = en ? 'Select a song to play' : '点击歌曲开始播放';
    if (el.npTitle) el.npTitle.textContent = en ? 'Not Playing' : '未播放音乐';
  }
}

function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function getTrackCover(track) {
  if (!track) return DEFAULT_COVER;
  if (track.coverPath) return api.mediaUrl(track.coverPath);
  if (track.coverUrl) return track.coverUrl;
  return DEFAULT_COVER;
}

function isFavorite(trackId) {
  return state.playlists.favorites.includes(trackId);
}

function addSearchHistory(keyword) {
  const kw = String(keyword || '').trim();
  if (!kw) return;
  const list = Array.isArray(state.settings.searchHistory) ? [...state.settings.searchHistory] : [];
  const next = [kw, ...list.filter((x) => x.toLowerCase() !== kw.toLowerCase())].slice(0, 16);
  updateSettings({ searchHistory: next });
}

function renderSearchHistoryBar() {
  const hist = Array.isArray(state.settings.searchHistory) ? state.settings.searchHistory : [];
  if (!hist.length) return '';
  return `
    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:-6px 0 14px;">
      <span class="muted" style="font-size:11.5px;">最近搜索：</span>
      ${hist
        .map(
          (kw) => `
        <span class="pill-tab" style="padding:3px 10px;font-size:12px;display:inline-flex;align-items:center;gap:5px;" data-hist-kw="${escapeHtml(kw)}">
          <span>${escapeHtml(kw)}</span>
          <span data-hist-del="${escapeHtml(kw)}" style="opacity:0.6;font-size:11px;" title="移除">×</span>
        </span>`
        )
        .join('')}
      <button class="btn-ghost-sm" id="btnClearSearchHist" style="font-size:11px;padding:2px 8px;">清空</button>
    </div>
  `;
}

function bindSearchHistoryBar(onPick) {
  el.contentArea.querySelectorAll('[data-hist-kw]').forEach((chip) => {
    chip.onclick = (e) => {
      const delBtn = e.target.closest('[data-hist-del]');
      if (delBtn) {
        e.stopPropagation();
        const kw = delBtn.dataset.histDel;
        const next = (state.settings.searchHistory || []).filter((x) => x !== kw);
        updateSettings({ searchHistory: next }).then(() => renderCurrentView());
        return;
      }
      onPick(chip.dataset.histKw);
    };
  });
  const clr = document.getElementById('btnClearSearchHist');
  if (clr) {
    clr.onclick = () => updateSettings({ searchHistory: [] }).then(() => renderCurrentView());
  }
}

/* ==========================================================================
   Theme, Custom Background & Settings Application
   ========================================================================== */
function applyAppearance() {
  const s = state.settings;
  document.documentElement.setAttribute('data-theme', s.theme || 'dark');
  document.documentElement.style.setProperty('--accent', s.accentColor || '#7c6cff');
  document.documentElement.style.setProperty('--glass-alpha', String(s.glassIntensity ?? 0.72));
  document.documentElement.style.setProperty('--glass-blur', `${s.glassBlur ?? 24}px`);
  document.documentElement.style.setProperty('--bg-blur', `${s.backgroundBlur ?? 18}px`);
  document.documentElement.style.setProperty('--bg-overlay-alpha', String(s.backgroundOverlay ?? 0.45));
  document.documentElement.style.setProperty('--lyric-size', `${s.lyricFontSize ?? 28}px`);

  // Theme icon toggle
  const isLight = s.theme === 'light';
  document.getElementById('iconThemeSun').classList.toggle('hidden', !isLight);
  document.getElementById('iconThemeMoon').classList.toggle('hidden', isLight);

  // Custom or Built-in Default Background Image
  const bgVal = s.backgroundImage === undefined ? 'builtin:default' : s.backgroundImage;
  if (bgVal === 'builtin:default' || bgVal === '') {
    el.bgLayer.style.backgroundImage = 'url("../assets/default-bg.jpg")';
    el.bgLayer.classList.add('has-custom-bg');
    el.bgOverlay.classList.add('has-custom-bg');
  } else if (bgVal === 'none') {
    el.bgLayer.style.backgroundImage = '';
    el.bgLayer.classList.remove('has-custom-bg');
    el.bgOverlay.classList.remove('has-custom-bg');
  } else {
    el.bgLayer.style.backgroundImage = `url("${api.mediaUrl(bgVal)}")`;
    el.bgLayer.classList.add('has-custom-bg');
    el.bgOverlay.classList.add('has-custom-bg');
  }

  // Visualizer mode (cover / vinyl / rings / bars / wave / tetris / racer)
  const vMode = s.visualizerMode || (s.vinylMode ? 'vinyl' : 'cover');
  const vLabels = isEn()
    ? {
        cover: 'Viz: Cover',
        vinyl: 'Viz: Vinyl',
        rings: 'Viz: Neon Orb',
        bars: 'Viz: Neon Bars',
        wave: 'Viz: Neon Wave',
        tetris: 'Viz: Pixel Tetris',
        racer: 'Viz: Neon Highway',
        fireworks: 'Viz: Fireworks',
        solar: 'Viz: Solar System',
        ocean: 'Viz: Ocean World',
      }
    : {
        cover: '视觉：封面',
        vinyl: '视觉：黑胶',
        rings: '视觉：霓虹光球',
        bars: '视觉：霓虹光条',
        wave: '视觉：流体声波',
        tetris: '视觉：像素方块',
        racer: '视觉：霓虹公路',
        fireworks: '视觉：花火大会',
        solar: '视觉：太阳系',
        ocean: '视觉：海底世界',
      };
  const isCanvasMode = vMode === 'rings' || vMode === 'bars' || vMode === 'wave' || vMode === 'tetris' || vMode === 'racer' || vMode === 'fireworks' || vMode === 'solar' || vMode === 'ocean';
  if (el.npOverlay) el.npOverlay.setAttribute('data-viz-mode', vMode);
  el.btnToggleVinyl.textContent = `${vLabels[vMode] || (isEn() ? 'Viz: Cover' : '视觉：封面')} ▾`;
  el.btnToggleVinyl.classList.toggle('active', vMode !== 'cover');
  el.npCoverCard.classList.toggle('vinyl', vMode === 'vinyl');
  el.npCoverCard.classList.remove('mode-rings');
  el.npCoverCard.classList.toggle('mode-canvas-only', isCanvasMode);
  if (el.npStageCanvas) el.npStageCanvas.classList.toggle('hidden', !isCanvasMode);
  if (el.btnEnterImmersive) el.btnEnterImmersive.classList.toggle('hidden', !isCanvasMode);
  el.btnToggleTrans.classList.toggle('active', s.lyricShowTranslation !== false);

  // Sidebar UI sound button state
  const soundOn = s.uiSoundEnabled !== false;
  const lblSound = document.getElementById('lblSidebarSound');
  const wavesEl = document.getElementById('uiSoundWaves');
  const btnSound = document.getElementById('btnToggleUiSound');
  if (lblSound) lblSound.textContent = isEn() ? (soundOn ? 'Key Sound: On' : 'Key Sound: Off') : (soundOn ? '按键音：开' : '按键音：关');
  if (wavesEl) wavesEl.style.opacity = soundOn ? '1' : '0.18';
  if (btnSound) btnSound.classList.toggle('active', soundOn);

  applyLanguage();

  audio.volume = s.volume ?? 0.85;
  el.volumeSlider.value = String(audio.volume);
  audioEngine.applyEq(s.eqEnabled, s.eqBands, s.eqPreamp);
  updateModeButtonUI();
}

async function updateSettings(patch) {
  state.settings = await api.updateSettings(patch);
  applyAppearance();
}

/* ==========================================================================
   Sidebar & Navigation
   ========================================================================== */
function updateSidebarBadges() {
  el.badgeAllSongs.textContent = String(state.library.tracks.length);
  el.badgeFavorites.textContent = String(state.playlists.favorites.length);
  if (el.badgeDownloads) el.badgeDownloads.textContent = String((state.downloads.tasks || []).length);

  el.customPlaylistsNav.innerHTML = state.playlists.custom
    .map(
      (pl) => `
      <button class="nav-item ${state.currentView === 'playlist' && state.viewFilter?.key === pl.id ? 'active' : ''}" data-playlist-id="${escapeHtml(pl.id)}">
        <svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle></svg>
        <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(pl.name)}</span>
        <span class="nav-badge">${pl.trackIds.length}</span>
      </button>`
    )
    .join('');

  el.customPlaylistsNav.querySelectorAll('[data-playlist-id]').forEach((btn, idx) => {
    btn.onmouseenter = () => playUiChime(idx + 6, 'hover');
    btn.onclick = () => {
      playUiChime(idx + 6, 'click');
      triggerHapticPop(btn);
      const id = btn.dataset.playlistId;
      const pl = state.playlists.custom.find((p) => p.id === id);
      if (pl) {
        state.currentView = 'playlist';
        state.viewFilter = { type: 'playlist', key: pl.id, title: pl.name };
        setActiveNav(null);
        updateSidebarBadges();
        renderCurrentView();
      }
    };
  });
}

function setActiveNav(viewName) {
  document.querySelectorAll('.sidebar .nav-item[data-view]').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === viewName);
  });
}

function navigateTo(viewName, filter = null) {
  state.currentView = viewName;
  state.viewFilter = filter;
  setActiveNav(viewName);
  updateSidebarBadges();
  renderCurrentView();
}

/* ==========================================================================
   Track Table Renderer (Reusable for Local & Online tracks)
   ========================================================================== */
function renderTrackList(tracks, options = {}) {
  if (!tracks.length) {
    return `
      <div class="empty-state">
        <div>${escapeHtml(options.emptyText || '这里还没有歌曲')}</div>
        ${options.emptyActionHtml || ''}
      </div>
    `;
  }

  const rows = tracks
    .map((t, idx) => {
      const isCur = state.currentTrack && state.currentTrack.id === t.id;
      const fav = isFavorite(t.id);
      const badgeClass = t.qualityTag === 'Hi-Res' ? 'hires' : t.qualityTag === 'SQ' ? 'sq' : '';
      return `
        <div class="track-row ${isCur ? 'playing' : ''}" data-track-idx="${idx}">
          <div class="track-idx">${isCur && state.isPlaying ? '▶' : idx + 1}</div>
          <img class="track-thumb" src="${getTrackCover(t)}" loading="lazy" alt="" />
          <div class="track-title-col">
            <div class="track-title-line">
              <span class="track-title-txt">${escapeHtml(t.title)}</span>
              ${t.qualityTag ? `<span class="quality-badge ${badgeClass}">${escapeHtml(t.qualityTag)}</span>` : ''}
            </div>
          </div>
          <div class="track-artist-col">${escapeHtml(t.artist)}</div>
          <div class="track-album-col">${escapeHtml(t.album)}</div>
          <div class="track-dur-col">${fmtTime(t.duration)}</div>
          <div class="track-actions-col">
            <button class="icon-btn ${fav ? 'fav-active' : ''}" data-act="fav" data-idx="${idx}" title="收藏">
              <svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path></svg>
            </button>
            <button class="icon-btn" data-act="add-pl" data-idx="${idx}" title="加入歌单">+</button>
            ${
              t.source !== 'local'
                ? `<button class="icon-btn" data-act="download" data-idx="${idx}" title="无损封装下载到本地">⬇</button>`
                : `<button class="icon-btn" data-act="swap-meta" data-idx="${idx}" title="对调歌名与歌手">⇄</button><button class="icon-btn" data-act="reveal" data-idx="${idx}" title="打开文件位置">📂</button>`
            }
            ${
              state.currentView === 'playlist' && state.viewFilter?.type === 'playlist'
                ? `<button class="icon-btn" data-act="remove-pl" data-idx="${idx}" title="从歌单移除">✕</button>`
                : state.currentView === 'songs' && t.source === 'local'
                ? `<button class="icon-btn" data-act="remove-lib" data-idx="${idx}" title="从列表移除（不删本地文件）">✕</button>`
                : ''
            }
          </div>
        </div>
      `;
    })
    .join('');

  return `
    <div class="track-table">
      <div class="track-row header-row">
        <div class="track-idx">#</div>
        <div>${t('封面', 'Cover')}</div>
        <div>${t('标题', 'Title')}</div>
        <div>${t('艺人', 'Artist')}</div>
        <div>${t('专辑', 'Album')}</div>
        <div class="track-dur-col">${t('时长', 'Duration')}</div>
        <div style="text-align:right;">${t('操作', 'Actions')}</div>
      </div>
      ${rows}
    </div>
  `;
}

function bindTrackListEvents(container, tracks) {
  container.querySelectorAll('.track-row[data-track-idx]').forEach((row) => {
    row.addEventListener('dblclick', () => {
      const idx = Number(row.dataset.trackIdx);
      playQueue(tracks, idx);
    });
    row.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      const idx = Number(row.dataset.trackIdx);
      playQueue(tracks, idx);
    });
  });

  container.querySelectorAll('button[data-act]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const idx = Number(btn.dataset.idx);
      const track = tracks[idx];
      if (!track) return;
      const act = btn.dataset.act;
      if (act === 'fav') {
        await toggleFavorite(track);
        renderCurrentView();
      } else if (act === 'add-pl') {
        openAddToPlaylistModal(track);
      } else if (act === 'swap-meta' && track.source === 'local') {
        const newTitle = track.artist;
        const newArtist = track.title;
        const updated = await api.updateTrack(track.id, { title: newTitle, artist: newArtist });
        if (updated) {
          const libTrack = state.library.tracks.find((x) => x.id === track.id);
          if (libTrack) {
            libTrack.title = updated.title;
            libTrack.artist = updated.artist;
          }
          if (state.currentTrack && state.currentTrack.id === track.id) {
            state.currentTrack.title = updated.title;
            state.currentTrack.artist = updated.artist;
            updateTrackUI(state.currentTrack);
          }
          renderCurrentView();
          toast(`已对调：${updated.title} — ${updated.artist}`);
        }
      } else if (act === 'reveal' && track.filePath) {
        api.revealInExplorer(track.filePath);
      } else if (act === 'download') {
        const res = await api.enqueueDownload(track);
        if (res && res.ok) {
          toast(res.duplicate ? `「${track.title}」已在下载队列中` : `已加入下载队列：${track.title}`);
        } else {
          toast(`无法下载：${res?.error || '未知错误'}`);
        }
      } else if (act === 'remove-pl' && state.viewFilter?.type === 'playlist') {
        const pl = state.playlists.custom.find((p) => p.id === state.viewFilter.key);
        if (pl) {
          pl.trackIds = pl.trackIds.filter((id) => id !== track.id);
          await api.savePlaylists(state.playlists);
          updateSidebarBadges();
          renderCurrentView();
          toast(isEn() ? `Removed "${track.title}" from playlist` : `已从歌单移除：${track.title}`);
        }
      } else if (act === 'remove-lib' && track.source === 'local') {
        state.library = await api.removeTrack(track.id);
        const qIdx = state.queue.findIndex((x) => x.id === track.id);
        if (qIdx !== -1) {
          state.queue.splice(qIdx, 1);
          if (qIdx < state.currentIndex) state.currentIndex--;
          else if (qIdx === state.currentIndex) state.currentIndex = Math.min(state.currentIndex, state.queue.length - 1);
          renderQueueDrawer();
          savePlaybackStateDebounced();
        }
        updateSidebarBadges();
        renderCurrentView();
        toast(isEn() ? `Removed "${track.title}" from library (file kept)` : `已从列表移除「${track.title}」（未删除本地文件）`);
      }
    });
  });
}

/* ==========================================================================
   Views Rendering
   ========================================================================== */
function renderCurrentView() {
  const v = state.currentView;
  if (v === 'home') return renderHomeView();
  if (v === 'songs') return renderSongsView();
  if (v === 'folders') return renderFoldersView();
  if (v === 'albums') return renderAlbumsView();
  if (v === 'artists') return renderArtistsView();
  if (v === 'favorites') return renderFavoritesView();
  if (v === 'downloads') return renderDownloadsView();
  if (v === 'playlist') return renderPlaylistView();
  if (v === 'lx-search') return renderLxSearchView();
  if (v === 'lx-toplist') return renderLxToplistView();
  if (v === 'lx-sources') return renderLxSourcesView();
  if (v === 'netease') return renderNeteaseView();
  if (v === 'qqmusic') return renderQqmusicView();
  if (v === 'bilibili') return renderBilibiliView();
  if (v === 'ytmusic') return renderYtmusicView();
  if (v === 'settings') return renderSettingsView();
}

function renderHomeView() {
  const localTracks = state.library.tracks || [];
  const albumCount = new Set(localTracks.map((t) => t.album || '未知专辑')).size;
  const favCount = (state.playlists.favorites || []).length;
  const dlCount = (state.downloads.tasks || []).filter((t) => t.status === 'done').length;

  // Pick up to 8 featured tracks (prefer tracks with covers)
  const withCovers = localTracks.filter((t) => t.coverPath || t.coverUrl);
  const pool = withCovers.length >= 6 ? withCovers : localTracks;
  const featured = pool.slice(0, 8);

  const noteSvg1 = `<svg class="pink-note n1" viewBox="0 0 120 120" fill="none">
    <defs><linearGradient id="pn1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ffd1e8"/><stop offset="50%" stop-color="#ff6ea8"/><stop offset="100%" stop-color="#e11d74"/></linearGradient></defs>
    <path d="M44 86V28l48-10v54" stroke="url(#pn1)" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M44 44l48-10" stroke="url(#pn1)" stroke-width="7" stroke-linecap="round"/>
    <ellipse cx="32" cy="88" rx="15" ry="11" transform="rotate(-18 32 88)" fill="url(#pn1)"/>
    <ellipse cx="80" cy="76" rx="15" ry="11" transform="rotate(-18 80 76)" fill="url(#pn1)"/>
  </svg>`;

  const noteSvg2 = `<svg class="pink-note n2" viewBox="0 0 120 120" fill="none">
    <defs><linearGradient id="pn2" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ffe4f2"/><stop offset="55%" stop-color="#ff5fa2"/><stop offset="100%" stop-color="#a855f7"/></linearGradient></defs>
    <path d="M52 90V22c18 6 32 16 32 30 0 9-6 16-14 19" stroke="url(#pn2)" stroke-width="8.5" stroke-linecap="round" stroke-linejoin="round"/>
    <ellipse cx="38" cy="92" rx="16" ry="12" transform="rotate(-18 38 92)" fill="url(#pn2)"/>
  </svg>`;

  const noteSvg3 = `<svg class="pink-note n3" viewBox="0 0 120 120" fill="none">
    <defs><linearGradient id="pn3" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ffc2e2"/><stop offset="100%" stop-color="#f43f8e"/></linearGradient></defs>
    <path d="M48 88V26l38-8v46" stroke="url(#pn3)" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
    <ellipse cx="36" cy="90" rx="13" ry="10" transform="rotate(-18 36 90)" fill="url(#pn3)"/>
    <ellipse cx="74" cy="68" rx="13" ry="10" transform="rotate(-18 74 68)" fill="url(#pn3)"/>
  </svg>`;

  const noteSvg4 = `<svg class="pink-note n4" viewBox="0 0 120 120" fill="none">
    <defs><linearGradient id="pn4" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ffd6eb"/><stop offset="100%" stop-color="#ec4899"/></linearGradient></defs>
    <path d="M56 88V24c14 5 26 14 26 25" stroke="url(#pn4)" stroke-width="8" stroke-linecap="round"/>
    <ellipse cx="44" cy="90" rx="14" ry="10" transform="rotate(-18 44 90)" fill="url(#pn4)"/>
  </svg>`;

  const icoLocalPink = `<svg class="icon-sm" viewBox="0 0 24 24" fill="none"><path d="M9 18V5l11-2v13" stroke="#ff6ea8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="6" cy="18" r="3" fill="#ff6ea8"/><circle cx="17" cy="16" r="3" fill="#ff6ea8"/></svg>`;
  const icoNetease = `<svg class="icon-sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10.5" fill="#e60026"/><path d="M13.6 7.4c1.6.5 2.8 1.9 2.8 3.8 0 2.6-2 4.6-4.7 4.6-2.8 0-4.8-2-4.8-4.7 0-2.5 1.8-4.6 4.4-5.1l.4-1.5c.2-.7.9-1.1 1.6-.9.6.2 1 .8.8 1.5l-.5 2.3zm-1.4 1.3c-1.8.3-3.1 1.6-3.1 3.3 0 1.6 1.2 2.7 2.8 2.7 1.6 0 2.7-1.1 2.7-2.6 0-1.2-.8-2.1-1.9-2.4l-.6 2.6c-.1.5-.6.8-1.1.7-.5-.1-.8-.6-.7-1.1l.7-3.2h1.2z" fill="#fff"/></svg>`;
  const icoQq = `<svg class="icon-sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10.5" fill="#31c27c"/><path d="M10.5 15.2V8.6l6.2-1.6v6.2" stroke="#ffe135" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" fill="none"/><circle cx="8.8" cy="15.5" r="2.1" fill="#ffe135"/><circle cx="15" cy="13.8" r="2.1" fill="#ffe135"/></svg>`;
  const icoBili = `<svg class="icon-sm" viewBox="0 0 24 24"><path d="M7.5 4.2 10 6.7M16.5 4.2 14 6.7" stroke="#fb7299" stroke-width="2" stroke-linecap="round"/><rect x="3" y="6.8" width="18" height="13.2" rx="3.5" fill="#fb7299"/><circle cx="8.8" cy="12.8" r="1.4" fill="#fff"/><circle cx="15.2" cy="12.8" r="1.4" fill="#fff"/><path d="M9.6 16c.8.8 1.6 1 2.4 1s1.6-.2 2.4-1" stroke="#fff" stroke-width="1.4" stroke-linecap="round" fill="none"/></svg>`;
  const icoYtm = `<svg class="icon-sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10.5" fill="#ff0000"/><circle cx="12" cy="12" r="6.8" fill="none" stroke="#fff" stroke-width="1.4"/><polygon points="10.2,8.8 16,12 10.2,15.2" fill="#fff"/></svg>`;

  el.contentArea.innerHTML = `
    <div class="home-hero">
      <div class="home-notes-bg">
        ${noteSvg1}${noteSvg2}${noteSvg3}${noteSvg4}
      </div>
      <div class="home-hero-content">
        <img class="home-hero-logo" src="../assets/icon.png" alt="Iris Music" />
        <div class="home-hero-title">Iris Music</div>
        <div class="home-hero-sub">${t('纯净、轻盈、随光律动的专属音乐空间 · Crafted by Karin Ono', 'A pure, luminous personal music sanctuary · Crafted by Karin Ono')}</div>
        <div class="home-quick-actions">
          <button class="btn-primary" id="btnHomeShuffle">▶ ${t('随机漫游听歌', 'Shuffle Play')}</button>
          <button class="btn-secondary" id="btnHomeOpenLib">${icoLocalPink} ${t('本地曲库', 'Local Library')}</button>
          <button class="btn-secondary" id="btnHomeOpenNe">${icoNetease} ${t('网易云', 'NetEase')}</button>
          <button class="btn-secondary" id="btnHomeOpenQq">${icoQq} ${t('QQ 音乐', 'QQ Music')}</button>
          <button class="btn-secondary" id="btnHomeOpenBili">${icoBili} Bilibili</button>
          <button class="btn-secondary" id="btnHomeOpenYtm">${icoYtm} YT Music</button>
        </div>
      </div>
    </div>

    <div class="home-stats-row">
      <div class="home-stat-card" id="statLocal">
        <div class="home-stat-num">${localTracks.length}</div>
        <div class="home-stat-label">${t('本地无损曲目', 'Local Tracks')}</div>
      </div>
      <div class="home-stat-card" id="statAlbums">
        <div class="home-stat-num">${albumCount}</div>
        <div class="home-stat-label">${t('专辑收藏', 'Albums')}</div>
      </div>
      <div class="home-stat-card" id="statFavs">
        <div class="home-stat-num">${favCount}</div>
        <div class="home-stat-label">${t('我喜欢的音乐', 'Favorites')}</div>
      </div>
      <div class="home-stat-card" id="statDls">
        <div class="home-stat-num">${dlCount}</div>
        <div class="home-stat-label">${t('已无损下载', 'Downloads')}</div>
      </div>
    </div>

    <div class="view-header" style="margin-bottom:14px;">
      <div>
        <div class="view-title" style="font-size:18px;">${t('为你挑选 · 曲库速览', 'Picked for You · Library Highlights')}</div>
      </div>
      <button class="btn-ghost-sm" id="btnHomeMoreSongs">${t('查看全部 →', 'View All →')}</button>
    </div>

    ${
      featured.length
        ? `<div class="card-grid">
            ${featured
              .map(
                (t, i) => `
              <div class="media-card" data-home-play="${i}">
                <img class="media-card-cover" src="${getTrackCover(t)}" loading="lazy" alt="" />
                <div class="media-card-title">${escapeHtml(t.title)}</div>
                <div class="media-card-sub">${escapeHtml(t.artist)}</div>
              </div>`
              )
              .join('')}
          </div>`
        : `<div class="empty-state"><div>前往「全部歌曲」导入你的本地音乐，或直接探索网易云 / Bilibili / YT Music</div></div>`
    }
  `;

  document.getElementById('btnHomeShuffle').onclick = () => {
    if (!localTracks.length) return navigateTo('songs');
    const randIdx = Math.floor(Math.random() * localTracks.length);
    playQueue(localTracks, randIdx);
  };
  document.getElementById('btnHomeOpenLib').onclick = () => navigateTo('songs');
  document.getElementById('btnHomeOpenNe').onclick = () => navigateTo('netease');
  const btnHomeQq = document.getElementById('btnHomeOpenQq');
  if (btnHomeQq) btnHomeQq.onclick = () => navigateTo('qqmusic');
  document.getElementById('btnHomeOpenBili').onclick = () => navigateTo('bilibili');
  document.getElementById('btnHomeOpenYtm').onclick = () => navigateTo('ytmusic');
  document.getElementById('statLocal').onclick = () => navigateTo('songs');
  document.getElementById('statAlbums').onclick = () => navigateTo('albums');
  document.getElementById('statFavs').onclick = () => navigateTo('favorites');
  document.getElementById('statDls').onclick = () => navigateTo('downloads');
  document.getElementById('btnHomeMoreSongs').onclick = () => navigateTo('songs');

  el.contentArea.querySelectorAll('[data-home-play]').forEach((card) => {
    card.onclick = () => {
      const idx = Number(card.dataset.homePlay);
      playQueue(featured, idx);
    };
  });
}

function getFilteredLocalTracks() {
  const q = state.searchQuery.trim().toLowerCase();
  if (!q) return state.library.tracks;
  return state.library.tracks.filter(
    (t) =>
      (t.title || '').toLowerCase().includes(q) ||
      (t.artist || '').toLowerCase().includes(q) ||
      (t.album || '').toLowerCase().includes(q) ||
      (t.composer || '').toLowerCase().includes(q)
  );
}

function renderSongsView() {
  const tracks = getFilteredLocalTracks();
  el.contentArea.innerHTML = `
    <div class="view-header">
      <div>
        <div class="view-title">全部本地歌曲</div>
        <div class="view-subtitle">共 ${tracks.length} 首 · 支持任意盘符文件夹与自动联网匹配歌词</div>
      </div>
      <div class="view-actions">
        <button class="btn-primary" id="btnPlayAll">▶ 播放全部</button>
        <button class="btn-secondary" id="btnBatchCovers">✨ 补全缺失封面</button>
        <button class="btn-secondary" id="btnAddFolder">+ 添加文件夹</button>
        <button class="btn-secondary" id="btnAddFiles">+ 添加音频文件</button>
        <button class="btn-secondary" id="btnRescan">↻ 重新扫描</button>
      </div>
    </div>
    ${renderTrackList(tracks, {
      emptyText: '尚未导入本地音乐，点击上方「+ 添加文件夹」选择任意盘符的音乐目录（支持 K 盘 / C 盘等）',
      emptyActionHtml: '<button class="btn-primary" id="btnEmptyAddFolder">+ 选择本地音乐文件夹</button>',
    })}
  `;
  const btnPlayAll = document.getElementById('btnPlayAll');
  if (btnPlayAll) btnPlayAll.onclick = () => tracks.length && playQueue(tracks, 0);
  const btnBatchCovers = document.getElementById('btnBatchCovers');
  if (btnBatchCovers) {
    btnBatchCovers.onclick = async () => {
      btnBatchCovers.disabled = true;
      btnBatchCovers.textContent = '✨ 正在联网匹配封面...';
      toast('开始批量联网搜索缺失的专辑/歌曲封面...');
      const res = await api.batchFetchCovers();
      btnBatchCovers.disabled = false;
      btnBatchCovers.textContent = '✨ 补全缺失封面';
      if (res && res.library) {
        state.library = res.library;
        renderCurrentView();
        toast(`完成！补全封面 ${res.updated}/${res.total} 首，自动纠偏歌名歌手 ${res.swappedCount || 0} 首`);
      }
    };
  }
  const addFolderHandler = async () => {
    const res = await api.addFolder();
    if (!res.canceled && res.library) {
      state.library = res.library;
      updateSidebarBadges();
      renderCurrentView();
      toast(`扫描完成，当前曲库共 ${state.library.tracks.length} 首歌曲`);
    }
  };
  document.getElementById('btnAddFolder').onclick = addFolderHandler;
  const emptyBtn = document.getElementById('btnEmptyAddFolder');
  if (emptyBtn) emptyBtn.onclick = addFolderHandler;

  document.getElementById('btnAddFiles').onclick = async () => {
    const res = await api.addFiles();
    if (!res.canceled && res.library) {
      state.library = res.library;
      updateSidebarBadges();
      renderCurrentView();
      toast(`已导入 ${res.addedCount || 0} 首音频文件`);
    }
  };
  document.getElementById('btnRescan').onclick = async () => {
    toast('正在重新扫描已添加的音乐文件夹...');
    state.library = await api.rescanLibrary();
    updateSidebarBadges();
    renderCurrentView();
    toast(`重新扫描完成，共 ${state.library.tracks.length} 首歌曲`);
  };
  bindTrackListEvents(el.contentArea, tracks);
}

function renderFoldersView() {
  if (state.viewFilter && state.viewFilter.type === 'folder') {
    const folderPath = state.viewFilter.key;
    const tracks = state.library.tracks.filter((t) => t.folderPath === folderPath);
    el.contentArea.innerHTML = `
      <div class="view-header">
        <div>
          <div class="view-title">${escapeHtml(state.viewFilter.title)}</div>
          <div class="view-subtitle">${escapeHtml(folderPath)} · ${tracks.length} 首</div>
        </div>
        <div class="view-actions">
          <button class="btn-secondary" id="btnBackFolders">← 返回文件夹列表</button>
          <button class="btn-primary" id="btnPlayFolder">▶ 播放全部</button>
        </div>
      </div>
      ${renderTrackList(tracks)}
    `;
    document.getElementById('btnBackFolders').onclick = () => navigateTo('folders');
    document.getElementById('btnPlayFolder').onclick = () => tracks.length && playQueue(tracks, 0);
    bindTrackListEvents(el.contentArea, tracks);
    return;
  }

  // Group tracks by folderPath
  const folderMap = new Map();
  for (const t of state.library.tracks) {
    if (!folderMap.has(t.folderPath)) {
      folderMap.set(t.folderPath, { path: t.folderPath, name: t.folderName, tracks: [] });
    }
    folderMap.get(t.folderPath).tracks.push(t);
  }
  const groups = Array.from(folderMap.values());

  el.contentArea.innerHTML = `
    <div class="view-header">
      <div>
        <div class="view-title">本地文件夹</div>
        <div class="view-subtitle">已监控根目录：${state.library.folders.length} 个</div>
      </div>
      <div class="view-actions">
        <button class="btn-primary" id="btnFolderAdd">+ 添加扫描目录</button>
      </div>
    </div>

    ${
      state.library.folders.length
        ? `<div style="margin-bottom:18px;">
            ${state.library.folders
              .map(
                (f) => `
              <div class="source-card">
                <div>
                  <div style="font-weight:600;font-size:13.5px;">📁 ${escapeHtml(f)}</div>
                </div>
                <button class="btn-ghost-sm" data-rm-folder="${escapeHtml(f)}">移除监控</button>
              </div>`
              )
              .join('')}
          </div>`
        : ''
    }

    <div class="card-grid">
      ${groups
        .map(
          (g) => `
        <div class="media-card" data-open-folder="${escapeHtml(g.path)}" data-folder-name="${escapeHtml(g.name)}">
          <img class="media-card-cover" src="${getTrackCover(g.tracks[0])}" alt="" />
          <div class="media-card-title">📁 ${escapeHtml(g.name)}</div>
          <div class="media-card-sub">${g.tracks.length} 首歌曲</div>
        </div>`
        )
        .join('')}
    </div>
  `;

  document.getElementById('btnFolderAdd').onclick = async () => {
    const res = await api.addFolder();
    if (!res.canceled && res.library) {
      state.library = res.library;
      updateSidebarBadges();
      renderFoldersView();
      toast(`已添加文件夹，共 ${state.library.tracks.length} 首歌曲`);
    }
  };
  el.contentArea.querySelectorAll('[data-rm-folder]').forEach((btn) => {
    btn.onclick = async () => {
      state.library = await api.removeFolder(btn.dataset.rmFolder);
      updateSidebarBadges();
      renderFoldersView();
      toast('已移除目录');
    };
  });
  el.contentArea.querySelectorAll('[data-open-folder]').forEach((card) => {
    card.onclick = () => {
      navigateTo('folders', {
        type: 'folder',
        key: card.dataset.openFolder,
        title: card.dataset.folderName,
      });
    };
  });
}

function renderAlbumsView() {
  const albumMap = new Map();
  for (const t of state.library.tracks) {
    const key = t.album || '未知专辑';
    if (!albumMap.has(key)) {
      albumMap.set(key, { name: key, artist: t.artist, cover: getTrackCover(t), tracks: [] });
    }
    albumMap.get(key).tracks.push(t);
  }
  const albums = Array.from(albumMap.values());

  if (state.viewFilter && state.viewFilter.type === 'album') {
    const album = albumMap.get(state.viewFilter.key);
    const tracks = album ? album.tracks : [];
    el.contentArea.innerHTML = `
      <div class="view-header">
        <div>
          <div class="view-title">${escapeHtml(state.viewFilter.key)}</div>
          <div class="view-subtitle">${tracks.length} 首歌曲</div>
        </div>
        <div class="view-actions">
          <button class="btn-secondary" id="btnBackAlbums">← 返回专辑</button>
          <button class="btn-primary" id="btnPlayAlbum">▶ 播放专辑</button>
        </div>
      </div>
      ${renderTrackList(tracks)}
    `;
    document.getElementById('btnBackAlbums').onclick = () => navigateTo('albums');
    document.getElementById('btnPlayAlbum').onclick = () => tracks.length && playQueue(tracks, 0);
    bindTrackListEvents(el.contentArea, tracks);
    return;
  }

  const mode = state.settings.albumViewMode || 'grid';

  let bodyHtml = '';
  if (!albums.length) {
    bodyHtml = `<div class="empty-state"><div>暂无本地专辑</div></div>`;
  } else if (mode === 'coverflow') {
    state.coverflowIdx = Math.max(0, Math.min(state.coverflowIdx, albums.length - 1));
    const cur = albums[state.coverflowIdx];
    bodyHtml = `
      <div class="coverflow-stage">
        <div class="coverflow-track" id="coverflowTrack">
          ${albums
            .map((a, i) => {
              const offset = i - state.coverflowIdx;
              if (Math.abs(offset) > 4) return '';
              const tx = offset * 150;
              const tz = -Math.abs(offset) * 110;
              const ry = offset === 0 ? 0 : offset < 0 ? 38 : -38;
              const scale = offset === 0 ? 1.08 : 0.85;
              const opacity = Math.max(0.2, 1 - Math.abs(offset) * 0.24);
              const zIndex = 20 - Math.abs(offset);
              return `
                <div class="coverflow-item" data-cf-idx="${i}"
                  style="transform:translateX(${tx}px) translateZ(${tz}px) rotateY(${ry}deg) scale(${scale});opacity:${opacity};z-index:${zIndex};">
                  <img src="${a.cover}" alt="" />
                </div>`;
            })
            .join('')}
        </div>
        <div class="coverflow-info">
          <h3>${escapeHtml(cur.name)}</h3>
          <p>${escapeHtml(cur.artist)} · ${cur.tracks.length} 首</p>
          <div class="row-gap" style="justify-content:center;margin-top:12px;">
            <button class="btn-secondary" id="btnCfPrev">← 上一张</button>
            <button class="btn-primary" id="btnCfPlay">▶ 播放此专辑</button>
            <button class="btn-secondary" id="btnCfOpen">查看曲目</button>
            <button class="btn-secondary" id="btnCfNext">下一张 →</button>
          </div>
        </div>
      </div>
    `;
  } else {
    bodyHtml = `
      <div class="card-grid">
        ${albums
          .map(
            (a) => `
          <div class="media-card" data-open-album="${escapeHtml(a.name)}">
            <img class="media-card-cover" src="${a.cover}" loading="lazy" alt="" />
            <div class="media-card-title">${escapeHtml(a.name)}</div>
            <div class="media-card-sub">${escapeHtml(a.artist)} · ${a.tracks.length} 首</div>
          </div>`
          )
          .join('')}
      </div>
    `;
  }

  el.contentArea.innerHTML = `
    <div class="view-header">
      <div>
        <div class="view-title">专辑</div>
        <div class="view-subtitle">共 ${albums.length} 张专辑</div>
      </div>
      <div class="view-actions">
        <button class="pill-tab ${mode === 'grid' ? 'active' : ''}" id="btnAlbumGrid">网格视图</button>
        <button class="pill-tab ${mode === 'coverflow' ? 'active' : ''}" id="btnAlbumCF">3D Cover Flow</button>
      </div>
    </div>
    ${bodyHtml}
  `;

  document.getElementById('btnAlbumGrid').onclick = async () => {
    await updateSettings({ albumViewMode: 'grid' });
    renderAlbumsView();
  };
  document.getElementById('btnAlbumCF').onclick = async () => {
    await updateSettings({ albumViewMode: 'coverflow' });
    renderAlbumsView();
  };

  if (mode === 'coverflow' && albums.length) {
    document.getElementById('btnCfPrev').onclick = () => {
      state.coverflowIdx = (state.coverflowIdx - 1 + albums.length) % albums.length;
      renderAlbumsView();
    };
    document.getElementById('btnCfNext').onclick = () => {
      state.coverflowIdx = (state.coverflowIdx + 1) % albums.length;
      renderAlbumsView();
    };
    document.getElementById('btnCfPlay').onclick = () => playQueue(albums[state.coverflowIdx].tracks, 0);
    document.getElementById('btnCfOpen').onclick = () =>
      navigateTo('albums', { type: 'album', key: albums[state.coverflowIdx].name });
    el.contentArea.querySelectorAll('[data-cf-idx]').forEach((item) => {
      item.onclick = () => {
        const idx = Number(item.dataset.cfIdx);
        if (idx === state.coverflowIdx) {
          navigateTo('albums', { type: 'album', key: albums[idx].name });
        } else {
          state.coverflowIdx = idx;
          renderAlbumsView();
        }
      };
    });
  } else {
    el.contentArea.querySelectorAll('[data-open-album]').forEach((card) => {
      card.onclick = () => navigateTo('albums', { type: 'album', key: card.dataset.openAlbum });
    });
  }
}

function renderArtistsView() {
  const artistMap = new Map();
  for (const t of state.library.tracks) {
    const names = String(t.artist || '未知艺人')
      .split(/\s*[/,&、]\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const name of names.length ? names : ['未知艺人']) {
      if (!artistMap.has(name)) {
        artistMap.set(name, { name, cover: getTrackCover(t), tracks: [] });
      }
      artistMap.get(name).tracks.push(t);
    }
  }
  const artists = Array.from(artistMap.values()).sort((a, b) => b.tracks.length - a.tracks.length);

  if (state.viewFilter && state.viewFilter.type === 'artist') {
    const ar = artistMap.get(state.viewFilter.key);
    const tracks = ar ? ar.tracks : [];
    el.contentArea.innerHTML = `
      <div class="view-header">
        <div>
          <div class="view-title">${escapeHtml(state.viewFilter.key)}</div>
          <div class="view-subtitle">${tracks.length} 首歌曲</div>
        </div>
        <div class="view-actions">
          <button class="btn-secondary" id="btnBackArtists">← 返回艺人列表</button>
          <button class="btn-primary" id="btnPlayArtist">▶ 播放全部</button>
        </div>
      </div>
      ${renderTrackList(tracks)}
    `;
    document.getElementById('btnBackArtists').onclick = () => navigateTo('artists');
    document.getElementById('btnPlayArtist').onclick = () => tracks.length && playQueue(tracks, 0);
    bindTrackListEvents(el.contentArea, tracks);
    return;
  }

  el.contentArea.innerHTML = `
    <div class="view-header">
      <div>
        <div class="view-title">艺人 / 作曲人</div>
        <div class="view-subtitle">共 ${artists.length} 位艺人</div>
      </div>
    </div>
    <div class="card-grid">
      ${artists
        .map(
          (a) => `
        <div class="media-card" data-open-artist="${escapeHtml(a.name)}">
          <img class="media-card-cover" style="border-radius:50%;" src="${a.cover}" loading="lazy" alt="" />
          <div class="media-card-title" style="text-align:center;">${escapeHtml(a.name)}</div>
          <div class="media-card-sub" style="text-align:center;">${a.tracks.length} 首歌曲</div>
        </div>`
        )
        .join('')}
    </div>
  `;
  el.contentArea.querySelectorAll('[data-open-artist]').forEach((card) => {
    card.onclick = () => navigateTo('artists', { type: 'artist', key: card.dataset.openArtist });
  });
}

function resolveTrackById(id) {
  const local = state.library.tracks.find((t) => t.id === id);
  if (local) return local;
  const onlineMap = state.playlists.onlineTracks || {};
  return onlineMap[id] || null;
}

function renderFavoritesView() {
  const tracks = state.playlists.favorites.map((id) => resolveTrackById(id)).filter(Boolean);
  el.contentArea.innerHTML = `
    <div class="view-header">
      <div>
        <div class="view-title">我喜欢的音乐</div>
        <div class="view-subtitle">共 ${tracks.length} 首收藏（本地 + 各在线平台统一收藏）</div>
      </div>
      <div class="view-actions">
        <button class="btn-primary" id="btnPlayFavs">▶ 播放全部</button>
      </div>
    </div>
    ${renderTrackList(tracks, { emptyText: '还没有收藏歌曲，点击任意歌曲旁的爱心即可收藏' })}
  `;
  document.getElementById('btnPlayFavs').onclick = () => tracks.length && playQueue(tracks, 0);
  bindTrackListEvents(el.contentArea, tracks);
}

function fmtSize(bytes) {
  if (!bytes || bytes <= 0) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

async function renderDownloadsView() {
  const data = await api.listDownloads();
  state.downloads = data || { tasks: [], dir: '' };
  updateSidebarBadges();
  const tasks = state.downloads.tasks || [];
  const totalBytes = tasks.filter((t) => t.status === 'done').reduce((acc, t) => acc + (t.size || 0), 0);

  const statusText = (t) => {
    if (t.status === 'queued') return '排队等待中...';
    if (t.status === 'downloading') return `正在下载 ${t.progress}%`;
    if (t.status === 'processing') return '正在无损封装标签、封面与歌词...';
    if (t.status === 'done') return `已完成 · ${fmtSize(t.size)} ${t.quality ? `· ${t.quality}` : ''}`;
    return `失败：${t.error || '未知错误'}`;
  };

  el.contentArea.innerHTML = `
    <div class="view-header">
      <div>
        <div class="view-title">下载管理</div>
        <div class="view-subtitle">保存位置：${escapeHtml(state.downloads.dir)} · 已用 ${fmtSize(totalBytes) || '0 KB'} · 默认无损封装并自动写封面与歌词</div>
      </div>
      <div class="view-actions">
        <button class="btn-secondary" id="btnPickDlDir">更改保存目录</button>
        <button class="btn-secondary" id="btnOpenDlDir">📂 打开下载目录</button>
        <button class="btn-secondary" id="btnClearDl">清空记录</button>
      </div>
    </div>

    ${
      tasks.length
        ? `<div style="display:flex;flex-direction:column;gap:10px;">
            ${tasks
              .map(
                (t) => `
              <div class="source-card" style="margin:0;flex-direction:column;align-items:stretch;gap:8px;">
                <div class="row-between" style="gap:12px;">
                  <div class="row-gap" style="min-width:0;flex:1;">
                    <img class="track-thumb" src="${t.coverUrl || DEFAULT_COVER}" alt="" />
                    <div style="min-width:0;">
                      <div style="font-weight:600;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                        ${escapeHtml(t.title)} <span class="quality-badge">${escapeHtml(t.source)}</span>
                      </div>
                      <div class="muted" style="margin-top:2px;">${escapeHtml(t.artist)} · ${escapeHtml(statusText(t))}</div>
                    </div>
                  </div>
                  <div class="row-gap" style="flex-shrink:0;">
                    ${t.status === 'done' && t.filePath ? `<button class="btn-ghost-sm" data-dl-reveal="${escapeHtml(t.filePath)}">📂 定位</button>` : ''}
                    ${t.status === 'done' && t.filePath ? `<button class="btn-ghost-sm" data-dl-del-file="${escapeHtml(t.id)}">删文件</button>` : ''}
                    <button class="btn-ghost-sm" data-dl-rm="${escapeHtml(t.id)}">移除</button>
                  </div>
                </div>
                ${
                  t.status === 'downloading' || t.status === 'processing' || t.status === 'queued'
                    ? `<div class="slider-track" style="height:4px;cursor:default;"><div class="slider-fill" style="width:${t.progress || 0}%;"></div></div>`
                    : ''
                }
              </div>`
              )
              .join('')}
          </div>`
        : `<div class="empty-state"><div>暂无下载任务，在网易云、Bilibili、YT Music 或洛雪在线歌曲右侧点击「⬇」即可开始无损封装下载</div></div>`
    }
  `;

  document.getElementById('btnPickDlDir').onclick = async () => {
    const res = await api.pickDownloadDir();
    if (!res.canceled && res.dir) {
      toast(`已更新下载目录：${res.dir}`);
      renderDownloadsView();
    }
  };
  document.getElementById('btnOpenDlDir').onclick = () => api.openDownloadDir();
  document.getElementById('btnClearDl').onclick = async () => {
    await api.clearDownloads();
    renderDownloadsView();
  };
  el.contentArea.querySelectorAll('[data-dl-reveal]').forEach((b) => {
    b.onclick = () => api.revealInExplorer(b.dataset.dlReveal);
  });
  el.contentArea.querySelectorAll('[data-dl-rm]').forEach((b) => {
    b.onclick = async () => {
      await api.removeDownload(b.dataset.dlRm, false);
      renderDownloadsView();
    };
  });
  el.contentArea.querySelectorAll('[data-dl-del-file]').forEach((b) => {
    b.onclick = async () => {
      await api.removeDownload(b.dataset.dlDelFile, true);
      toast('已删除本地文件及记录');
      renderDownloadsView();
    };
  });
}

function renderPlaylistView() {
  const plId = state.viewFilter && state.viewFilter.key;
  const pl = state.playlists.custom.find((p) => p.id === plId);
  if (!pl) return navigateTo('songs');
  const tracks = pl.trackIds.map((id) => resolveTrackById(id)).filter(Boolean);

  el.contentArea.innerHTML = `
    <div class="view-header">
      <div>
        <div class="view-title">${escapeHtml(pl.name)}</div>
        <div class="view-subtitle">自建歌单 · ${tracks.length} 首歌曲</div>
      </div>
      <div class="view-actions">
        <button class="btn-primary" id="btnPlayPl">▶ 播放全部</button>
        <button class="btn-secondary" id="btnDelPl">删除歌单</button>
      </div>
    </div>
    ${renderTrackList(tracks, { emptyText: '歌单为空，在任意歌曲右侧点击「+」即可加入此歌单' })}
  `;
  document.getElementById('btnPlayPl').onclick = () => tracks.length && playQueue(tracks, 0);
  document.getElementById('btnDelPl').onclick = async () => {
    state.playlists.custom = state.playlists.custom.filter((p) => p.id !== pl.id);
    await api.savePlaylists(state.playlists);
    toast(`已删除歌单「${pl.name}」`);
    navigateTo('songs');
  };
  bindTrackListEvents(el.contentArea, tracks);
}

/* ==========================================================================
   LX Music Online Search, TopList & Custom Sources Manager
   ========================================================================== */
function renderLxSearchView() {
  const activeSrc = state.lxSources.find((s) => s.active);
  el.contentArea.innerHTML = `
    <div class="view-header">
      <div>
        <div class="view-title">洛雪在线搜歌</div>
        <div class="view-subtitle">
          当前音源：${activeSrc ? `<strong style="color:var(--success)">${escapeHtml(activeSrc.name)}</strong>` : '<span style="color:#f59e0b">尚未导入洛雪 .js 音源（仅可搜索，播放需导入音源）</span>'}
        </div>
      </div>
      <div class="view-actions">
        <button class="btn-secondary" id="btnGoSources">⚙ 管理洛雪音源</button>
      </div>
    </div>

    <div class="lx-search-bar">
      <select id="lxPlatformSelect">
        <option value="wy" ${state.onlineSearchSource === 'wy' ? 'selected' : ''}>网易云 (wy)</option>
        <option value="kw" ${state.onlineSearchSource === 'kw' ? 'selected' : ''}>酷我音乐 (kw)</option>
      </select>
      <input id="lxSearchInput" type="text" value="${escapeHtml(state.onlineKeyword)}" placeholder="输入歌名、歌手或专辑名..." />
      <button class="btn-primary" id="btnDoLxSearch">搜索</button>
    </div>
    ${renderSearchHistoryBar()}

    <div id="lxSearchBody">
      ${renderTrackList(state.onlineSearchResults, {
        emptyText: '输入关键词搜索在线歌曲；播放与下载会调用你导入的洛雪自定义音源 (.js)',
      })}
    </div>
  `;

  document.getElementById('btnGoSources').onclick = () => navigateTo('lx-sources');
  const doSearch = async () => {
    const kw = document.getElementById('lxSearchInput').value.trim();
    const src = document.getElementById('lxPlatformSelect').value;
    if (!kw) return;
    addSearchHistory(kw);
    state.onlineKeyword = kw;
    state.onlineSearchSource = src;
    toast(`正在搜索「${kw}」...`);
    const res = await api.searchOnline(kw, src, 1);
    if (res.ok) {
      state.onlineSearchResults = res.songs || [];
      renderLxSearchView();
    } else {
      toast(`搜索失败：${res.error}`);
    }
  };
  document.getElementById('btnDoLxSearch').onclick = doSearch;
  document.getElementById('lxSearchInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doSearch();
  });
  bindSearchHistoryBar((kw) => {
    document.getElementById('lxSearchInput').value = kw;
    doSearch();
  });
  bindTrackListEvents(el.contentArea, state.onlineSearchResults);
}

async function renderLxToplistView() {
  const lists = [
    { id: '3778678', name: '热歌榜' },
    { id: '19723756', name: '飙升榜' },
    { id: '3779629', name: '新歌榜' },
    { id: '2884035', name: '原创榜' },
  ];

  el.contentArea.innerHTML = `
    <div class="view-header">
      <div>
        <div class="view-title">热门排行榜</div>
        <div class="view-subtitle">实时在线榜单 · 点击试听将通过已启用的洛雪音源解析播放</div>
      </div>
    </div>
    <div class="pill-tabs">
      ${lists
        .map(
          (l) =>
            `<button class="pill-tab ${state.topListId === l.id ? 'active' : ''}" data-toplist="${l.id}">${l.name}</button>`
        )
        .join('')}
    </div>
    <div id="topListBody">
      ${
        state.topListTracks.length
          ? renderTrackList(state.topListTracks)
          : '<div class="empty-state"><div>正在加载排行榜...</div></div>'
      }
    </div>
  `;

  el.contentArea.querySelectorAll('[data-toplist]').forEach((btn) => {
    btn.onclick = async () => {
      state.topListId = btn.dataset.toplist;
      state.topListTracks = [];
      renderLxToplistView();
      const res = await api.getTopList(state.topListId);
      if (res.ok) {
        state.topListTracks = res.songs || [];
        renderLxToplistView();
      } else {
        toast(`加载榜单失败：${res.error}`);
      }
    };
  });

  if (!state.topListTracks.length) {
    const res = await api.getTopList(state.topListId);
    if (res.ok && state.currentView === 'lx-toplist') {
      state.topListTracks = res.songs || [];
      renderLxToplistView();
      return;
    }
  }
  bindTrackListEvents(el.contentArea, state.topListTracks);
}

async function renderLxSourcesView() {
  state.lxSources = await api.listLxSources();
  el.contentArea.innerHTML = `
    <div class="view-header">
      <div>
        <div class="view-title">洛雪自定义音源管理</div>
        <div class="view-subtitle">兼容 LX Music 自定义源脚本 (.js)，支持本地导入与在线 URL 导入</div>
      </div>
      <div class="view-actions">
        <button class="btn-primary" id="btnImportLxFile">+ 本地导入 .js 音源</button>
      </div>
    </div>

    <div class="lx-search-bar">
      <input id="lxUrlInput" type="text" placeholder="粘贴洛雪音源脚本的在线直链 (https://.../source.js)..." />
      <button class="btn-secondary" id="btnImportLxUrl">在线导入</button>
    </div>

    <div class="setting-row" style="margin-bottom:16px;padding:12px 16px;border-radius:12px;background:var(--surface-hover);border:1px solid var(--border);">
      <label>在线试听 / 下载优先音质</label>
      <select id="lxQualitySelect" class="text-input">
        <option value="flac24bit" ${state.settings.quality === 'flac24bit' ? 'selected' : ''}>Hi-Res (FLAC 24bit)</option>
        <option value="flac" ${state.settings.quality === 'flac' ? 'selected' : ''}>无损音质 (FLAC)</option>
        <option value="320k" ${state.settings.quality === '320k' ? 'selected' : ''}>高品音质 (320k)</option>
        <option value="128k" ${state.settings.quality === '128k' ? 'selected' : ''}>标准音质 (128k)</option>
      </select>
    </div>

    <div>
      ${
        state.lxSources.length
          ? state.lxSources
              .map(
                (s) => `
            <div class="source-card ${s.active ? 'active-source' : ''}">
              <div>
                <div style="font-weight:700;font-size:14.5px;">
                  ${escapeHtml(s.name)} <span class="muted">v${escapeHtml(s.version || '1.0')}</span>
                  ${s.active ? '<span class="quality-badge sq" style="margin-left:6px;">已启用</span>' : ''}
                </div>
                <div class="muted" style="margin-top:4px;">${escapeHtml(s.description || s.author || '洛雪自定义源脚本')}</div>
                ${s.statusMessage ? `<div style="font-size:12px;margin-top:4px;color:var(--accent);">${escapeHtml(s.statusMessage)}</div>` : ''}
              </div>
              <div class="row-gap">
                ${!s.active ? `<button class="btn-primary" data-act-src="${escapeHtml(s.id)}">启用</button>` : ''}
                <button class="btn-ghost-sm" data-del-src="${escapeHtml(s.id)}">删除</button>
              </div>
            </div>`
              )
              .join('')
          : `<div class="empty-state"><div>还没有导入任何洛雪音源脚本，点击右上角「+ 本地导入 .js 音源」或粘贴在线链接</div></div>`
      }
    </div>
  `;

  document.getElementById('btnImportLxFile').onclick = async () => {
    const res = await api.importLxSourceFile();
    if (!res.canceled) {
      if (res.ok) toast(`音源「${res.source?.name}」导入成功！`);
      else toast(`导入失败：${res.error}`);
      renderLxSourcesView();
    }
  };
  document.getElementById('btnImportLxUrl').onclick = async () => {
    const url = document.getElementById('lxUrlInput').value.trim();
    if (!url) return toast('请先输入音源链接');
    toast('正在下载并初始化音源...');
    const res = await api.importLxSourceUrl(url);
    if (res.ok) toast(`音源「${res.source?.name}」导入成功！`);
    else toast(`导入失败：${res.error}`);
    renderLxSourcesView();
  };
  document.getElementById('lxQualitySelect').onchange = (e) => {
    updateSettings({ quality: e.target.value });
    toast(`已切换优先音质为 ${e.target.value}`);
  };
  el.contentArea.querySelectorAll('[data-act-src]').forEach((b) => {
    b.onclick = async () => {
      const res = await api.activateLxSource(b.dataset.actSrc);
      toast(res.ok ? '音源已启用' : `启用失败：${res.error || res.message}`);
      renderLxSourcesView();
    };
  });
  el.contentArea.querySelectorAll('[data-del-src]').forEach((b) => {
    b.onclick = async () => {
      await api.removeLxSource(b.dataset.delSrc);
      toast('已删除音源');
      renderLxSourcesView();
    };
  });
}

/* ==========================================================================
   NetEase Cloud Music View (Guest + Login)
   ========================================================================== */
async function renderNeteaseView() {
  state.neAuth = await api.neAuthStatus();
  const auth = state.neAuth;
  const tab = state.neTab;

  let bodyHtml = '';
  if (state.neActivePlaylist) {
    bodyHtml = `
      <div class="row-between" style="margin-bottom:14px;">
        <div style="font-weight:700;font-size:16px;">歌单：${escapeHtml(state.neActivePlaylist.name)}</div>
        <button class="btn-secondary" id="btnNeBackPl">← 返回歌单列表</button>
      </div>
      ${renderTrackList(state.neSongs, { emptyText: '加载歌单歌曲中...' })}
    `;
  } else if (tab === 'search') {
    bodyHtml = `
      <div class="lx-search-bar">
        <input id="neSearchInput" type="text" value="${escapeHtml(state.neKeyword)}" placeholder="免登录直接搜网易云全库歌曲..." />
        <button class="btn-primary" id="btnNeSearch">搜索</button>
      </div>
      ${renderSearchHistoryBar()}
      ${renderTrackList(state.neSongs, { emptyText: '输入关键词搜索网易云音乐（免登录即可直接播放；登录后可播账号 VIP 音质与私人歌单）' })}
    `;
  } else if (tab === 'hot' || tab === 'mine') {
    if (tab === 'mine' && !auth.loggedIn) {
      bodyHtml = `
        <div class="empty-state">
          <div>登录你的网易云音乐账号后，即可同步「我喜欢的音乐」和所有自建/收藏歌单</div>
          <button class="btn-primary" id="btnNeLoginEmpty">登录网易云账号</button>
        </div>
      `;
    } else if (!state.nePlaylists.length) {
      bodyHtml = `<div class="empty-state"><div>正在加载歌单...</div></div>`;
    } else {
      bodyHtml = `
        <div class="card-grid">
          ${state.nePlaylists
            .map(
              (p) => `
            <div class="media-card" data-ne-pl="${escapeHtml(p.id)}" data-ne-pl-name="${escapeHtml(p.name)}">
              <img class="media-card-cover" src="${p.coverUrl || DEFAULT_COVER}" loading="lazy" alt="" />
              <div class="media-card-title">${escapeHtml(p.name)}</div>
              <div class="media-card-sub">${p.trackCount} 首 · ${escapeHtml(p.creator)}</div>
            </div>`
            )
            .join('')}
        </div>
      `;
    }
  }

  el.contentArea.innerHTML = `
    <div class="view-header">
      <div>
        <div class="view-title">网易云音乐</div>
        <div class="view-subtitle">
          ${auth.loggedIn ? `已登录：<strong style="color:var(--success)">${escapeHtml(auth.profile.nickname)}</strong>` : '当前为免登录模式 · 可直接搜歌听歌，或登录账号同步歌单'}
        </div>
      </div>
      <div class="view-actions">
        ${
          auth.loggedIn
            ? `<button class="btn-secondary" id="btnNeLogout">退出登录</button>`
            : `<button class="btn-primary" id="btnNeLogin">登录网易云账号</button>`
        }
      </div>
    </div>

    <div class="pill-tabs">
      <button class="pill-tab ${tab === 'search' ? 'active' : ''}" data-ne-tab="search">搜索歌曲</button>
      <button class="pill-tab ${tab === 'hot' ? 'active' : ''}" data-ne-tab="hot">热门歌单</button>
      <button class="pill-tab ${tab === 'mine' ? 'active' : ''}" data-ne-tab="mine">我的歌单</button>
    </div>

    ${bodyHtml}
  `;

  const doLogin = async () => {
    toast('已打开网易云登录窗口，登录完成后关闭该窗口即可自动同步', 4000);
    const res = await api.neLoginWindow();
    if (res && res.ok) {
      toast(`网易云登录成功：${res.profile?.nickname || ''}`);
      state.nePlaylists = [];
      renderNeteaseView();
    } else if (res && res.error) {
      toast(res.error);
    }
  };
  const btnLogin = document.getElementById('btnNeLogin');
  if (btnLogin) btnLogin.onclick = doLogin;
  const btnLoginEmpty = document.getElementById('btnNeLoginEmpty');
  if (btnLoginEmpty) btnLoginEmpty.onclick = doLogin;
  const btnLogout = document.getElementById('btnNeLogout');
  if (btnLogout) btnLogout.onclick = async () => {
    await api.neLogout();
    state.nePlaylists = [];
    state.neActivePlaylist = null;
    toast('已退出网易云登录');
    renderNeteaseView();
  };

  el.contentArea.querySelectorAll('[data-ne-tab]').forEach((b) => {
    b.onclick = async () => {
      state.neTab = b.dataset.neTab;
      state.neActivePlaylist = null;
      state.nePlaylists = [];
      renderNeteaseView();
      if (state.neTab === 'hot') {
        const res = await api.neTopPlaylists();
        if (res.ok) { state.nePlaylists = res.playlists; renderNeteaseView(); }
      } else if (state.neTab === 'mine' && state.neAuth.loggedIn) {
        const res = await api.neUserPlaylists();
        if (res.ok) { state.nePlaylists = res.playlists; renderNeteaseView(); }
      }
    };
  });

  if (tab === 'search' && !state.neActivePlaylist) {
    const runSearch = async () => {
      const kw = document.getElementById('neSearchInput').value.trim();
      if (!kw) return;
      addSearchHistory(kw);
      state.neKeyword = kw;
      toast(`正在搜索网易云：${kw}...`);
      const res = await api.neSearch(kw);
      if (res.ok) { state.neSongs = res.songs; renderNeteaseView(); }
      else toast(`搜索失败：${res.error}`);
    };
    document.getElementById('btnNeSearch').onclick = runSearch;
    document.getElementById('neSearchInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });
    bindSearchHistoryBar((kw) => {
      document.getElementById('neSearchInput').value = kw;
      runSearch();
    });
    bindTrackListEvents(el.contentArea, state.neSongs);
  } else if (state.neActivePlaylist) {
    document.getElementById('btnNeBackPl').onclick = () => {
      state.neActivePlaylist = null;
      renderNeteaseView();
    };
    bindTrackListEvents(el.contentArea, state.neSongs);
  } else {
    el.contentArea.querySelectorAll('[data-ne-pl]').forEach((card) => {
      card.onclick = async () => {
        state.neActivePlaylist = { id: card.dataset.nePl, name: card.dataset.nePlName };
        state.neSongs = [];
        renderNeteaseView();
        const res = await api.nePlaylistTracks(state.neActivePlaylist.id);
        if (res.ok) { state.neSongs = res.songs; renderNeteaseView(); }
      };
    });
  }
}

/* ==========================================================================
   QQ Music View (Guest + Official QQ / WeChat Login + VIP FLAC)
   ========================================================================== */
async function renderQqmusicView() {
  state.qqAuth = await api.qqAuthStatus();
  const auth = state.qqAuth;
  const tab = state.qqTab;

  let bodyHtml = '';
  if (state.qqActivePlaylist) {
    bodyHtml = `
      <div class="row-between" style="margin-bottom:14px;">
        <div class="row-gap">
          <button class="btn-secondary" id="btnQqBackPl">← ${t('返回歌单', 'Back')}</button>
          <strong style="font-size:16px;">${escapeHtml(state.qqActivePlaylist.name)}</strong>
        </div>
      </div>
      ${renderTrackList(state.qqSongs, { emptyText: t('正在加载歌单歌曲...', 'Loading playlist tracks...') })}
    `;
  } else if (tab === 'search') {
    bodyHtml = `
      <div class="lx-search-bar">
        <input id="qqSearchInput" type="text" value="${escapeHtml(state.qqKeyword)}" placeholder="${t('搜索 QQ 音乐歌曲、歌手、专辑...', 'Search QQ Music songs, artists, albums...')}" />
        <button class="btn-primary" id="btnQqSearch">${t('搜索', 'Search')}</button>
      </div>
      ${renderSearchHistoryBar()}
      ${renderTrackList(state.qqSongs, { emptyText: t('输入关键词搜索 QQ 音乐；登录你的 QQ 音乐绿钻账号即可畅听与无损下载', 'Search QQ Music; sign in with your QQ Music VIP account for full lossless streaming') })}
    `;
  } else if (tab === 'hot') {
    bodyHtml = renderTrackList(state.qqSongs, { emptyText: t('正在加载 QQ 音乐热歌榜...', 'Loading QQ Music Top Chart...') });
  } else if (tab === 'mine') {
    if (!auth.loggedIn) {
      bodyHtml = `
        <div class="empty-state">
          <div>${t('登录后可同步你的 QQ 音乐「我喜欢」与自建歌单，并支持绿钻 VIP 无损 FLAC 畅听', 'Sign in to sync your QQ Music playlists and enjoy VIP lossless FLAC streaming')}</div>
          <button class="btn-primary" id="btnQqLoginEmpty">${t('登录 QQ 音乐', 'Sign in to QQ Music')}</button>
        </div>
      `;
    } else if (!state.qqPlaylists.length) {
      bodyHtml = `<div class="empty-state"><div>${t('正在加载你的 QQ 音乐歌单...', 'Loading your playlists...')}</div></div>`;
    } else {
      bodyHtml = `
        <div class="card-grid">
          ${state.qqPlaylists
            .map(
              (p) => `
            <div class="media-card" data-qq-pl="${escapeHtml(p.id)}" data-qq-pl-name="${escapeHtml(p.name)}">
              <img class="media-card-cover" src="${p.coverUrl || DEFAULT_COVER}" loading="lazy" alt="" />
              <div class="media-card-title">${escapeHtml(p.name)}</div>
              <div class="media-card-sub">${p.trackCount ? `${p.trackCount} ${t('首', 'tracks')}` : escapeHtml(p.creator || '')}</div>
            </div>`
            )
            .join('')}
        </div>
      `;
    }
  }

  el.contentArea.innerHTML = `
    <div class="view-header">
      <div>
        <div class="view-title">${t('QQ 音乐', 'QQ Music')}</div>
        <div class="view-subtitle">${t('支持 QQ / 微信扫码登录同步个人歌单，已登录绿钻 VIP 账号优先无损 FLAC 播放', 'Sign in via QQ/WeChat QR to sync playlists and stream VIP lossless FLAC')}</div>
      </div>
      <div class="view-actions">
        ${
          auth.loggedIn
            ? `<span class="quality-badge sq" style="padding:6px 12px;font-size:12px;">${escapeHtml(auth.profile?.nickname || 'QQ音乐已登录')}</span>
               <button class="btn-secondary" id="btnQqLogout">${t('退出登录', 'Sign Out')}</button>`
            : `<button class="btn-primary" id="btnQqLogin">${t('登录 QQ 音乐', 'Sign in to QQ Music')}</button>`
        }
      </div>
    </div>

    <div class="pill-tabs">
      <button class="pill-tab ${tab === 'search' ? 'active' : ''}" data-qq-tab="search">${t('搜索歌曲', 'Search')}</button>
      <button class="pill-tab ${tab === 'hot' ? 'active' : ''}" data-qq-tab="hot">${t('热歌榜', 'Top Chart')}</button>
      <button class="pill-tab ${tab === 'mine' ? 'active' : ''}" data-qq-tab="mine">${t('我的歌单', 'My Playlists')}</button>
    </div>

    ${bodyHtml}
  `;

  const doLogin = async () => {
    toast(t('已打开 QQ 音乐官方登录窗口，请用 QQ 或微信扫码登录后关闭窗口即可自动同步', 'QQ Music login window opened. Sign in and close the window to sync.'), 4500);
    const res = await api.qqLoginWindow();
    if (res && res.ok) {
      toast(`${t('QQ 音乐登录成功', 'Signed in to QQ Music')}：${res.profile?.nickname || ''}`);
      state.qqPlaylists = [];
      renderQqmusicView();
    } else if (res && res.error) {
      toast(res.error);
    }
  };
  const btnLogin = document.getElementById('btnQqLogin');
  if (btnLogin) btnLogin.onclick = doLogin;
  const btnLoginEmpty = document.getElementById('btnQqLoginEmpty');
  if (btnLoginEmpty) btnLoginEmpty.onclick = doLogin;
  const btnLogout = document.getElementById('btnQqLogout');
  if (btnLogout) btnLogout.onclick = async () => {
    await api.qqLogout();
    state.qqPlaylists = [];
    state.qqActivePlaylist = null;
    toast(t('已退出 QQ 音乐登录', 'Signed out of QQ Music'));
    renderQqmusicView();
  };

  el.contentArea.querySelectorAll('[data-qq-tab]').forEach((b) => {
    b.onclick = async () => {
      state.qqTab = b.dataset.qqTab;
      state.qqActivePlaylist = null;
      if (state.qqTab === 'hot') state.qqSongs = [];
      if (state.qqTab === 'mine') state.qqPlaylists = [];
      renderQqmusicView();
      if (state.qqTab === 'hot') {
        const res = await api.qqToplist(26);
        if (res.ok) { state.qqSongs = res.songs; renderQqmusicView(); }
      } else if (state.qqTab === 'mine' && state.qqAuth.loggedIn) {
        const res = await api.qqUserPlaylists();
        if (res.ok) { state.qqPlaylists = res.playlists; renderQqmusicView(); }
      }
    };
  });

  if (tab === 'search' && !state.qqActivePlaylist) {
    const runSearch = async () => {
      const kw = document.getElementById('qqSearchInput').value.trim();
      if (!kw) return;
      addSearchHistory(kw);
      state.qqKeyword = kw;
      toast(`${t('正在搜索 QQ 音乐', 'Searching QQ Music')}：${kw}...`);
      const res = await api.qqSearch(kw);
      if (res.ok) { state.qqSongs = res.songs; renderQqmusicView(); }
      else toast(`${t('搜索失败', 'Search failed')}：${res.error}`);
    };
    document.getElementById('btnQqSearch').onclick = runSearch;
    document.getElementById('qqSearchInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });
    bindSearchHistoryBar((kw) => {
      document.getElementById('qqSearchInput').value = kw;
      runSearch();
    });
    bindTrackListEvents(el.contentArea, state.qqSongs);
  } else if (tab === 'hot' && !state.qqActivePlaylist) {
    bindTrackListEvents(el.contentArea, state.qqSongs);
  } else if (state.qqActivePlaylist) {
    document.getElementById('btnQqBackPl').onclick = () => {
      state.qqActivePlaylist = null;
      renderQqmusicView();
    };
    bindTrackListEvents(el.contentArea, state.qqSongs);
  } else {
    el.contentArea.querySelectorAll('[data-qq-pl]').forEach((card) => {
      card.onclick = async () => {
        state.qqActivePlaylist = { id: card.dataset.qqPl, name: card.dataset.qqPlName };
        state.qqSongs = [];
        renderQqmusicView();
        const res = await api.qqPlaylistTracks(state.qqActivePlaylist.id);
        if (res.ok) { state.qqSongs = res.songs; renderQqmusicView(); }
      };
    });
  }
}

/* ==========================================================================
   Bilibili Music View (Guest + Official QR Code Login)
   ========================================================================== */
let biliQrPollTimer = null;
async function openBiliQrLoginModal() {
  clearInterval(biliQrPollTimer);
  const res = await api.biliQrGenerate();
  if (!res || !res.ok) return toast(res?.error || '生成二维码失败');

  const qrImg = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(res.url)}`;
  openModal(`
    <div class="row-between">
      <h3>手机 Bilibili 扫码登录</h3>
      <button class="icon-btn" id="btnCloseBiliQr">✕</button>
    </div>
    <div style="display:flex;flex-direction:column;align-items:center;gap:12px;padding:10px 0;">
      <img src="${qrImg}" style="width:210px;height:210px;border-radius:14px;background:#fff;padding:8px;" alt="B站二维码" />
      <div id="biliQrStatus" class="muted">请打开手机 Bilibili App 扫描上方二维码</div>
    </div>
  `);

  const stop = () => { clearInterval(biliQrPollTimer); closeModal(); };
  document.getElementById('btnCloseBiliQr').onclick = stop;

  biliQrPollTimer = setInterval(async () => {
    const p = await api.biliQrPoll(res.qrcodeKey);
    const statusEl = document.getElementById('biliQrStatus');
    if (!statusEl) { clearInterval(biliQrPollTimer); return; }
    if (p.ok && p.code === 0) {
      clearInterval(biliQrPollTimer);
      closeModal();
      toast(`Bilibili 登录成功：${p.profile?.nickname || ''}`);
      renderBilibiliView();
    } else if (p.code === 86038) {
      clearInterval(biliQrPollTimer);
      statusEl.textContent = '二维码已过期，请关闭后重试';
    } else if (p.code === 86090) {
      statusEl.textContent = '已扫码，请在手机上点击确认登录...';
    }
  }, 2000);
}

async function renderBilibiliView() {
  state.biliAuth = await api.biliAuthStatus();
  const auth = state.biliAuth;
  const tab = state.biliTab;

  let bodyHtml = '';
  if (tab === 'search') {
    bodyHtml = `
      <div class="lx-search-bar">
        <input id="biliSearchInput" type="text" value="${escapeHtml(state.biliKeyword)}" placeholder="免登录直接搜 B站音乐、Live、翻唱、纯音乐..." />
        <button class="btn-primary" id="btnBiliSearch">搜索</button>
      </div>
      ${renderSearchHistoryBar()}
      ${renderTrackList(state.biliSongs, { emptyText: '输入关键词搜索 Bilibili 音频流（免登录即可直接播高清音频）' })}
    `;
  } else if (tab === 'ranking') {
    bodyHtml = state.biliSongs.length
      ? renderTrackList(state.biliSongs)
      : `<div class="empty-state"><div>正在加载 B站音乐区热门...</div></div>`;
  } else if (tab === 'fav') {
    if (!auth.loggedIn) {
      bodyHtml = `
        <div class="empty-state">
          <div>扫码登录 Bilibili 后，可直接播放你的 B站收藏夹音乐</div>
          <button class="btn-primary" id="btnBiliLoginEmpty">扫码登录 Bilibili</button>
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="pill-tabs">
          ${state.biliFavFolders
            .map(
              (f) =>
                `<button class="pill-tab ${state.biliActiveFolder === f.id ? 'active' : ''}" data-bili-fav="${escapeHtml(f.id)}">${escapeHtml(f.title)} (${f.mediaCount})</button>`
            )
            .join('')}
        </div>
        ${renderTrackList(state.biliSongs, { emptyText: '点击上方收藏夹加载歌曲' })}
      `;
    }
  }

  el.contentArea.innerHTML = `
    <div class="view-header">
      <div>
        <div class="view-title">Bilibili 音乐</div>
        <div class="view-subtitle">
          ${auth.loggedIn ? `已登录：<strong style="color:var(--success)">${escapeHtml(auth.profile.nickname)}</strong>` : '免登录直出高清音频流 · 支持扫码登录同步你的 B站收藏夹'}
        </div>
      </div>
      <div class="view-actions">
        ${
          auth.loggedIn
            ? `<button class="btn-secondary" id="btnBiliLogout">退出登录</button>`
            : `<button class="btn-primary" id="btnBiliLogin">扫码登录 B站</button>`
        }
      </div>
    </div>

    <div class="pill-tabs">
      <button class="pill-tab ${tab === 'search' ? 'active' : ''}" data-bili-tab="search">搜索音频</button>
      <button class="pill-tab ${tab === 'ranking' ? 'active' : ''}" data-bili-tab="ranking">音乐区热门</button>
      <button class="pill-tab ${tab === 'fav' ? 'active' : ''}" data-bili-tab="fav">我的收藏夹</button>
    </div>

    ${bodyHtml}
  `;

  const btnLogin = document.getElementById('btnBiliLogin');
  if (btnLogin) btnLogin.onclick = openBiliQrLoginModal;
  const btnLoginEmpty = document.getElementById('btnBiliLoginEmpty');
  if (btnLoginEmpty) btnLoginEmpty.onclick = openBiliQrLoginModal;
  const btnLogout = document.getElementById('btnBiliLogout');
  if (btnLogout) btnLogout.onclick = async () => {
    await api.biliLogout();
    state.biliFavFolders = [];
    toast('已退出 Bilibili 登录');
    renderBilibiliView();
  };

  el.contentArea.querySelectorAll('[data-bili-tab]').forEach((b) => {
    b.onclick = async () => {
      state.biliTab = b.dataset.biliTab;
      if (state.biliTab === 'ranking') {
        state.biliSongs = [];
        renderBilibiliView();
        const res = await api.biliRanking();
        if (res.ok) { state.biliSongs = res.songs; renderBilibiliView(); }
      } else if (state.biliTab === 'fav' && state.biliAuth.loggedIn) {
        state.biliSongs = [];
        renderBilibiliView();
        const res = await api.biliFavFolders();
        if (res.ok && res.folders.length) {
          state.biliFavFolders = res.folders;
          state.biliActiveFolder = res.folders[0].id;
          const tr = await api.biliFavTracks(state.biliActiveFolder);
          if (tr.ok) state.biliSongs = tr.songs;
          renderBilibiliView();
        }
      } else {
        renderBilibiliView();
      }
    };
  });

  if (tab === 'search') {
    const runSearch = async () => {
      const kw = document.getElementById('biliSearchInput').value.trim();
      if (!kw) return;
      addSearchHistory(kw);
      state.biliKeyword = kw;
      toast(`正在搜索 Bilibili：${kw}...`);
      const res = await api.biliSearch(kw);
      if (res.ok) { state.biliSongs = res.songs; renderBilibiliView(); }
      else toast(`搜索失败：${res.error}`);
    };
    document.getElementById('btnBiliSearch').onclick = runSearch;
    document.getElementById('biliSearchInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });
    bindSearchHistoryBar((kw) => {
      document.getElementById('biliSearchInput').value = kw;
      runSearch();
    });
  }

  el.contentArea.querySelectorAll('[data-bili-fav]').forEach((btn) => {
    btn.onclick = async () => {
      state.biliActiveFolder = btn.dataset.biliFav;
      const tr = await api.biliFavTracks(state.biliActiveFolder);
      if (tr.ok) { state.biliSongs = tr.songs; renderBilibiliView(); }
    };
  });

  bindTrackListEvents(el.contentArea, state.biliSongs);
}

/* ==========================================================================
   YouTube Music View (Guest + Account Login via yt-dlp & System Proxy)
   ========================================================================== */
async function renderYtmusicView() {
  state.ytmAuth = await api.ytmAuthStatus();
  const auth = state.ytmAuth;
  const tab = state.ytmTab;

  let bodyHtml = '';
  if (tab === 'search') {
    bodyHtml = `
      <div class="lx-search-bar">
        <input id="ytmSearchInput" type="text" value="${escapeHtml(state.ytmKeyword)}" placeholder="免登录直接搜 YouTube Music 全球曲库..." />
        <button class="btn-primary" id="btnYtmSearch">搜索</button>
      </div>
      ${renderSearchHistoryBar()}
      ${renderTrackList(state.ytmSongs, { emptyText: '输入关键词搜索 YouTube Music（自动走系统代理，免登录直接播完整版 + 自动配歌词）' })}
    `;
  } else if (tab === 'playlist') {
    bodyHtml = `
      <div class="lx-search-bar">
        <input id="ytmPlInput" type="text" value="${escapeHtml(state.ytmPlaylistUrl)}" placeholder="粘贴 YouTube / YT Music 歌单链接 (https://music.youtube.com/playlist?list=...)" />
        <button class="btn-primary" id="btnYtmLoadPl">加载歌单</button>
      </div>
      ${renderTrackList(state.ytmSongs, { emptyText: '粘贴任意公开或个人 YT Music 歌单链接即可加载播放' })}
    `;
  } else if (tab === 'liked') {
    if (!auth.loggedIn) {
      bodyHtml = `
        <div class="empty-state">
          <div>登录你的 Google / YouTube Music 账号后，可一键同步「喜欢的音乐」</div>
          <button class="btn-primary" id="btnYtmLoginEmpty">登录 YouTube Music</button>
        </div>
      `;
    } else {
      bodyHtml = state.ytmSongs.length
        ? renderTrackList(state.ytmSongs)
        : `<div class="empty-state"><div>正在拉取你喜欢的 YT Music 歌曲...</div></div>`;
    }
  }

  el.contentArea.innerHTML = `
    <div class="view-header">
      <div>
        <div class="view-title">YouTube Music</div>
        <div class="view-subtitle">
          ${auth.loggedIn ? `已登录：<strong style="color:var(--success)">${escapeHtml(auth.accountLabel)}</strong>` : '自动跟随系统代理 · 免登录直听全球曲库，也支持登录同步个人歌单'}
        </div>
      </div>
      <div class="view-actions">
        ${
          auth.loggedIn
            ? `<button class="btn-secondary" id="btnYtmLogout">退出登录</button>`
            : `<button class="btn-primary" id="btnYtmLogin">登录 YT Music</button>`
        }
      </div>
    </div>

    <div class="pill-tabs">
      <button class="pill-tab ${tab === 'search' ? 'active' : ''}" data-ytm-tab="search">搜索歌曲</button>
      <button class="pill-tab ${tab === 'playlist' ? 'active' : ''}" data-ytm-tab="playlist">导入歌单链接</button>
      <button class="pill-tab ${tab === 'liked' ? 'active' : ''}" data-ytm-tab="liked">我喜欢的 YT Music</button>
    </div>

    ${bodyHtml}
  `;

  const doLogin = async () => {
    toast('已打开 YouTube Music 登录窗口，登录完成后关闭该窗口即可自动同步', 4500);
    const res = await api.ytmLoginWindow();
    if (res && res.ok) {
      toast('YouTube Music 登录成功！');
      renderYtmusicView();
    } else if (res && res.error) {
      toast(res.error);
    }
  };
  const btnLogin = document.getElementById('btnYtmLogin');
  if (btnLogin) btnLogin.onclick = doLogin;
  const btnLoginEmpty = document.getElementById('btnYtmLoginEmpty');
  if (btnLoginEmpty) btnLoginEmpty.onclick = doLogin;
  const btnLogout = document.getElementById('btnYtmLogout');
  if (btnLogout) btnLogout.onclick = async () => {
    await api.ytmLogout();
    toast('已退出 YouTube Music 登录');
    renderYtmusicView();
  };

  el.contentArea.querySelectorAll('[data-ytm-tab]').forEach((b) => {
    b.onclick = async () => {
      state.ytmTab = b.dataset.ytmTab;
      if (state.ytmTab === 'liked' && state.ytmAuth.loggedIn) {
        state.ytmSongs = [];
        renderYtmusicView();
        const res = await api.ytmLiked();
        if (res.ok) { state.ytmSongs = res.tracks || []; renderYtmusicView(); }
        else toast(`加载失败：${res.error}`);
      } else {
        renderYtmusicView();
      }
    };
  });

  if (tab === 'search') {
    const runSearch = async () => {
      const kw = document.getElementById('ytmSearchInput').value.trim();
      if (!kw) return;
      addSearchHistory(kw);
      state.ytmKeyword = kw;
      toast(`正在搜索 YouTube Music：${kw}...`);
      const res = await api.ytmSearch(kw);
      if (res.ok) { state.ytmSongs = res.songs; renderYtmusicView(); }
      else toast(`搜索失败：${res.error}`);
    };
    document.getElementById('btnYtmSearch').onclick = runSearch;
    document.getElementById('ytmSearchInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });
    bindSearchHistoryBar((kw) => {
      document.getElementById('ytmSearchInput').value = kw;
      runSearch();
    });
  } else if (tab === 'playlist') {
    const loadPl = async () => {
      const url = document.getElementById('ytmPlInput').value.trim();
      if (!url) return;
      state.ytmPlaylistUrl = url;
      toast('正在解析 YT Music 歌单...');
      const res = await api.ytmPlaylistUrl(url);
      if (res.ok) { state.ytmSongs = res.tracks || []; renderYtmusicView(); toast(`已加载歌单：${res.title}`); }
      else toast(`解析失败：${res.error}`);
    };
    document.getElementById('btnYtmLoadPl').onclick = loadPl;
  }

  bindTrackListEvents(el.contentArea, state.ytmSongs);
}

/* ==========================================================================
   Settings & Appearance View (Dark/Light, Custom Background, Lyrics)
   ========================================================================== */
function renderSettingsView() {
  const s = state.settings;
  const isDefaultBg = !s.backgroundImage || s.backgroundImage === 'builtin:default';
  const bgPrevStyle =
    s.backgroundImage === 'none'
      ? ''
      : isDefaultBg
      ? `background-image:url('../assets/default-bg.jpg')`
      : `background-image:url('${api.mediaUrl(s.backgroundImage)}')`;

  el.contentArea.innerHTML = `
    <div class="view-header">
      <div>
        <div class="view-title">${t('外观与设置', 'Appearance & Settings')}</div>
        <div class="view-subtitle">${t('界面语言 · 深色 / 浅色主题 · 自定义背景图片 · 毛玻璃强度 · 歌词偏好', 'Language · Dark / Light Theme · Custom Wallpaper · Glassmorphism · Lyrics')}</div>
      </div>
    </div>

    <div class="settings-grid">
      <div class="settings-card">
        <h3>🎨 ${t('主题与配色', 'Theme & Language')}</h3>
        <div class="setting-row" style="margin-top:0;">
          <label>${t('界面语言 / Language', 'Language / 界面语言')}</label>
          <div class="row-gap">
            <button class="pill-tab ${(s.language || 'zh') === 'zh' ? 'active' : ''}" data-set-lang="zh" style="padding:4px 12px;">中文</button>
            <button class="pill-tab ${s.language === 'en' ? 'active' : ''}" data-set-lang="en" style="padding:4px 12px;">English</button>
          </div>
        </div>
        <div class="theme-cards">
          <div class="theme-choice ${s.theme === 'dark' ? 'active' : ''}" data-set-theme="dark">
            <div class="theme-preview dark-prev"></div>
            <div style="font-weight:600;font-size:13px;">${t('深色模式', 'Dark Mode')}</div>
            <div class="muted">${t('Obsidian 深邃暗夜玻璃', 'Obsidian Midnight Glass')}</div>
          </div>
          <div class="theme-choice ${s.theme === 'light' ? 'active' : ''}" data-set-theme="light">
            <div class="theme-preview light-prev"></div>
            <div style="font-weight:600;font-size:13px;">${t('浅色模式', 'Light Mode')}</div>
            <div class="muted">${t('Porcelain 清透白瓷玻璃', 'Porcelain Clear Glass')}</div>
          </div>
        </div>
        <div class="setting-row">
          <label>${t('主题强调色', 'Accent Color')}</label>
          <div class="accent-swatches">
            ${ACCENT_COLORS.map(
              (c) => `<button class="swatch ${s.accentColor === c ? 'active' : ''}" data-accent="${c}" style="background:${c};"></button>`
            ).join('')}
          </div>
        </div>
        <div class="setting-row">
          <label>${t('毛玻璃面板不透明度', 'Glass Opacity')} (<span id="lblGlassVal">${Math.round((s.glassIntensity ?? 0.72) * 100)}%</span>)</label>
          <input id="rngGlass" type="range" min="0" max="0.95" step="0.01" value="${s.glassIntensity ?? 0.72}" />
        </div>
        <div class="setting-row">
          <label>${t('毛玻璃磨砂模糊度', 'Glass Blur')} (<span id="lblGlassBlurVal">${s.glassBlur ?? 24}px</span>)</label>
          <input id="rngGlassBlur" type="range" min="0" max="36" step="1" value="${s.glassBlur ?? 24}" />
        </div>
        <div class="setting-row">
          <label>${t('侧边栏灵动交互提示音', 'Sidebar Piano Sound')}</label>
          <input id="chkUiSound" type="checkbox" ${s.uiSoundEnabled !== false ? 'checked' : ''} />
        </div>
        <div class="setting-row">
          <label>${t('桌面歌词主题风格', 'Desktop Lyrics Theme')}</label>
          <div class="row-gap" style="flex-wrap:wrap;justify-content:flex-end;">
            ${[
              ['terminal', t('极客终端', 'Terminal')],
              ['rain', t('午夜细雨', 'Midnight Rain')],
              ['retro', t('复古游戏机', 'Retro Console')],
              ['highway', t('霓虹公路', 'Neon Highway')],
              ['fireworks', t('花火大会', 'Fireworks')],
              ['solar', t('太阳系', 'Solar System')],
              ['ocean', t('海底鱼缸', 'Aquarium')],
            ]
              .map(
                ([id, label]) =>
                  `<button class="pill-tab ${(s.floatingTheme || 'terminal') === id ? 'active' : ''}" data-float-theme="${id}" style="padding:4px 10px;font-size:12px;">${label}</button>`
              )
              .join('')}
          </div>
        </div>
        <div class="setting-row">
          <label>${t('桌面歌词背景不透明度', 'Lyrics Background Opacity')} (<span id="lblFloatAlphaVal">${Math.round((s.floatingOpacity ?? 0.92) * 100)}%</span>)</label>
          <input id="rngFloatAlpha" type="range" min="0" max="1" step="0.02" value="${s.floatingOpacity ?? 0.92}" />
        </div>
        <div class="setting-row">
          <label>${t('桌面歌词字体大小', 'Lyrics Font Size')} (<span id="lblFloatFontVal">${s.floatingFontSize ?? 22}px</span>)</label>
          <input id="rngFloatFont" type="range" min="14" max="36" step="1" value="${s.floatingFontSize ?? 22}" />
        </div>
        <div class="setting-row">
          <label>${t('桌面歌词左右内缩/居中边距', 'Lyrics Horizontal Padding')} (<span id="lblFloatPadXVal">${s.floatingPaddingX ?? 24}px</span>)</label>
          <input id="rngFloatPadX" type="range" min="0" max="100" step="2" value="${s.floatingPaddingX ?? 24}" />
        </div>
        <div class="setting-row">
          <label>${t('桌面歌词对齐方式', 'Lyrics Alignment')}</label>
          <div class="row-gap">
            <button class="pill-tab ${(s.floatingAlign || 'left') === 'left' ? 'active' : ''}" id="btnFloatAlignLeft" style="padding:4px 12px;">${t('左对齐', 'Left')}</button>
            <button class="pill-tab ${s.floatingAlign === 'center' ? 'active' : ''}" id="btnFloatAlignCenter" style="padding:4px 12px;">${t('居中', 'Center')}</button>
          </div>
        </div>
        <div class="setting-row">
          <label>${t('桌面歌词鼠标穿透锁定', 'Lock Desktop Lyrics (Click-Through)')}</label>
          <input id="chkFloatLock" type="checkbox" ${state.floatingLocked ? 'checked' : ''} />
        </div>
        <div class="setting-row">
          <label>${t('桌面歌词宽高 (px)', 'Lyrics Window Size (px)')}</label>
          <div class="row-gap">
            <input id="inpFloatW" class="text-input" type="number" min="240" max="1600" step="10" value="${Math.round(s.floatingWidth || 440)}" style="width:80px;height:32px;padding:0 8px;" title="Width (px)" />
            <span class="muted">×</span>
            <input id="inpFloatH" class="text-input" type="number" min="180" max="1200" step="10" value="${Math.round(s.floatingHeight || 480)}" style="width:80px;height:32px;padding:0 8px;" title="Height (px)" />
            <button class="btn-secondary" id="btnApplyFloatSize" style="padding:5px 10px;">${t('应用', 'Apply')}</button>
          </div>
        </div>
      </div>

      <div class="settings-card">
        <h3>🖼️ ${t('自定义图片背景', 'Custom Background')}</h3>
        <div class="bg-preview-box" style="${bgPrevStyle}">
          ${s.backgroundImage === 'none' ? t('当前使用纯色极光渐变背景', 'Using Aurora Gradient Background') : ''}
        </div>
        <div class="row-gap">
          <button class="btn-primary" id="btnSetPickBg">${t('导入背景图片', 'Import Wallpaper')}</button>
          <button class="btn-secondary" id="btnClearBg">${t('恢复默认樱花壁纸', 'Restore Sakura Default')}</button>
        </div>
        <div class="setting-row">
          <label>${t('背景模糊度', 'Background Blur')} (${s.backgroundBlur ?? 18}px)</label>
          <input id="rngBgBlur" type="range" min="0" max="42" step="1" value="${s.backgroundBlur ?? 18}" />
        </div>
        <div class="setting-row">
          <label>${t('背景遮罩深度', 'Background Dim')} (${Math.round((s.backgroundOverlay ?? 0.45) * 100)}%)</label>
          <input id="rngBgOverlay" type="range" min="0" max="0.85" step="0.02" value="${s.backgroundOverlay ?? 0.45}" />
        </div>
      </div>

      <div class="settings-card">
        <h3>📝 ${t('歌词与联网匹配', 'Lyrics & Online Matching')}</h3>
        <div class="setting-row">
          <label>${t('播放本地音乐时自动联网搜索歌词', 'Auto-search online lyrics for local songs')}</label>
          <input id="chkAutoLyric" type="checkbox" ${s.lyricAutoFetch !== false ? 'checked' : ''} />
        </div>
        <div class="setting-row">
          <label>${t('联网匹配到歌词后自动保存同目录 .lrc', 'Auto-save matched lyrics as sidecar .lrc')}</label>
          <input id="chkAutoSaveLrc" type="checkbox" ${s.lyricAutoSaveLrc ? 'checked' : ''} />
        </div>
        <div class="setting-row">
          <label>${t('默认显示双语翻译', 'Show bilingual translations')}</label>
          <input id="chkShowTrans" type="checkbox" ${s.lyricShowTranslation !== false ? 'checked' : ''} />
        </div>
        <div class="setting-row">
          <label>${t('播放页歌词字号', 'Now Playing Lyrics Size')} (${s.lyricFontSize ?? 28}px)</label>
          <input id="rngLyricSize" type="range" min="20" max="40" step="1" value="${s.lyricFontSize ?? 28}" />
        </div>
      </div>

      <div class="settings-card">
        <h3>🌸 ${t('关于 Iris Music & 制作人', 'About Iris Music & Producer')}</h3>
        <div class="row-between" style="align-items:center;gap:18px;flex-wrap:wrap;">
          <div style="display:flex;flex-direction:column;gap:10px;flex:1;min-width:170px;">
            <div class="row-gap">
              <img src="../assets/icon.png" style="width:42px;height:42px;border-radius:11px;box-shadow:0 4px 14px rgba(236,72,153,0.4);" alt="Iris Music" />
              <div>
                <div style="font-size:17px;font-weight:700;">Iris Music</div>
                <div class="muted">v1.0.0 · Desktop Edition</div>
              </div>
            </div>
            <div style="margin-top:4px;padding:12px 16px;border-radius:14px;background:var(--surface-hover);border:1px solid var(--border);">
              <div class="muted" style="font-size:11px;letter-spacing:1px;text-transform:uppercase;">${t('Producer / 制作人签名', 'Producer Signature')}</div>
              <div style="margin-top:6px;font-family:'Georgia','Times New Roman',serif;font-style:italic;font-size:24px;font-weight:700;background:linear-gradient(135deg,#ff6ea8,#a78bfa,#38e8ff);-webkit-background-clip:text;-webkit-text-fill-color:transparent;">
                Karin Ono
              </div>
            </div>
          </div>
          <div id="btnCopyProducerEmail" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:14px 18px;min-width:152px;border-radius:16px;background:var(--surface-hover);border:1px solid var(--border);cursor:pointer;transition:transform 0.16s,border-color 0.16s;" title="${t('点击复制联系邮箱', 'Click to copy email')}">
            <svg viewBox="0 0 64 64" width="60" height="60" style="filter:drop-shadow(0 6px 16px rgba(109,74,255,0.45));">
              <defs>
                <linearGradient id="pmBg" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stop-color="#c4b5fd"/>
                  <stop offset="45%" stop-color="#7c5cff"/>
                  <stop offset="100%" stop-color="#4c1d95"/>
                </linearGradient>
                <linearGradient id="pmFold" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stop-color="#ffffff"/>
                  <stop offset="100%" stop-color="#ddd6fe"/>
                </linearGradient>
              </defs>
              <rect x="4" y="4" width="56" height="56" rx="15" fill="url(#pmBg)"/>
              <path d="M15 21.5c0-1.4 1.1-2.5 2.5-2.5h29c1.4 0 2.5 1.1 2.5 2.5v21c0 1.4-1.1 2.5-2.5 2.5h-29c-1.4 0-2.5-1.1-2.5-2.5v-21z" fill="rgba(255,255,255,0.16)" stroke="rgba(255,255,255,0.35)" stroke-width="1"/>
              <path d="M15.5 21.5 32 34.5l16.5-13V42.5c0 1.1-.9 2-2 2H17.5c-1.1 0-2-.9-2-2v-21z" fill="url(#pmFold)"/>
              <path d="M15.5 21.5 32 34.5l10.2-8.1V44.5H46.5c1.1 0 2-.9 2-2v-21L32 34.5z" fill="#6d4aff" opacity="0.28"/>
            </svg>
            <div style="text-align:center;">
              <div style="font-size:12.5px;font-weight:600;color:var(--text-primary);letter-spacing:0.2px;">karinono@proton.me</div>
              <div class="muted" style="font-size:11px;margin-top:2px;">${t('Proton Mail · 点击复制', 'Proton Mail · Click to copy')}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  el.contentArea.querySelectorAll('[data-set-lang]').forEach((btn) => {
    btn.onclick = async () => {
      await updateSettings({ language: btn.dataset.setLang });
      renderSettingsView();
    };
  });
  const btnCopyEmail = document.getElementById('btnCopyProducerEmail');
  if (btnCopyEmail) {
    btnCopyEmail.onclick = () => {
      navigator.clipboard?.writeText('karinono@proton.me').catch(() => {});
      toast(t('已复制制作人邮箱：karinono@proton.me', 'Copied producer email: karinono@proton.me'));
    };
  }
  el.contentArea.querySelectorAll('[data-set-theme]').forEach((card) => {
    card.onclick = async () => {
      await updateSettings({ theme: card.dataset.setTheme });
      renderSettingsView();
    };
  });
  el.contentArea.querySelectorAll('[data-accent]').forEach((btn) => {
    btn.onclick = async () => {
      await updateSettings({ accentColor: btn.dataset.accent });
      renderSettingsView();
    };
  });
  document.getElementById('rngGlass').oninput = (e) => {
    const v = Number(e.target.value);
    document.getElementById('lblGlassVal').textContent = `${Math.round(v * 100)}%`;
    updateSettings({ glassIntensity: v });
  };
  document.getElementById('rngGlassBlur').oninput = (e) => {
    const v = Number(e.target.value);
    document.getElementById('lblGlassBlurVal').textContent = `${v}px`;
    updateSettings({ glassBlur: v });
  };
  document.getElementById('chkUiSound').onchange = (e) => {
    updateSettings({ uiSoundEnabled: e.target.checked });
    if (e.target.checked) playUiChime(2, 'click');
  };
  el.contentArea.querySelectorAll('[data-float-theme]').forEach((btn) => {
    btn.onclick = async () => {
      await updateSettings({ floatingTheme: btn.dataset.floatTheme });
      renderSettingsView();
    };
  });
  document.getElementById('rngFloatAlpha').oninput = (e) => {
    const v = Number(e.target.value);
    document.getElementById('lblFloatAlphaVal').textContent = `${Math.round(v * 100)}%`;
    updateSettings({ floatingOpacity: v });
  };
  document.getElementById('rngFloatFont').oninput = (e) => {
    const v = Number(e.target.value);
    document.getElementById('lblFloatFontVal').textContent = `${v}px`;
    updateSettings({ floatingFontSize: v });
  };
  document.getElementById('rngFloatPadX').oninput = (e) => {
    const v = Number(e.target.value);
    document.getElementById('lblFloatPadXVal').textContent = `${v}px`;
    updateSettings({ floatingPaddingX: v });
  };
  document.getElementById('btnFloatAlignLeft').onclick = async () => {
    await updateSettings({ floatingAlign: 'left' });
    renderSettingsView();
  };
  document.getElementById('btnFloatAlignCenter').onclick = async () => {
    await updateSettings({ floatingAlign: 'center' });
    renderSettingsView();
  };
  const chkFloatLock = document.getElementById('chkFloatLock');
  if (chkFloatLock) {
    chkFloatLock.onchange = async (e) => {
      state.floatingLocked = await api.setFloatingIgnoreMouse(e.target.checked);
      toast(state.floatingLocked
        ? t('桌面歌词已锁定鼠标穿透（可在此处或托盘右键解锁）', 'Desktop lyrics locked (click-through). Unlock via Tray or Settings.')
        : t('已解锁桌面歌词', 'Desktop lyrics unlocked'));
    };
  }
  const applyFloatSize = () => {
    const w = Math.max(240, Math.min(1600, Math.round(Number(document.getElementById('inpFloatW').value) || 440)));
    const h = Math.max(180, Math.min(1200, Math.round(Number(document.getElementById('inpFloatH').value) || 480)));
    document.getElementById('inpFloatW').value = String(w);
    document.getElementById('inpFloatH').value = String(h);
    updateSettings({ floatingWidth: w, floatingHeight: h });
    toast(`已设置桌面歌词尺寸为 ${w} × ${h}`);
  };
  document.getElementById('btnApplyFloatSize').onclick = applyFloatSize;
  document.getElementById('inpFloatW').addEventListener('keydown', (e) => { if (e.key === 'Enter') applyFloatSize(); });
  document.getElementById('inpFloatH').addEventListener('keydown', (e) => { if (e.key === 'Enter') applyFloatSize(); });
  document.getElementById('rngBgBlur').oninput = (e) => updateSettings({ backgroundBlur: Number(e.target.value) });
  document.getElementById('rngBgOverlay').oninput = (e) => updateSettings({ backgroundOverlay: Number(e.target.value) });
  document.getElementById('btnSetPickBg').onclick = async () => {
    const res = await api.pickBackgroundImage();
    if (!res.canceled && res.path) {
      state.settings.backgroundImage = res.path;
      applyAppearance();
      renderSettingsView();
      toast('已应用自定义背景图片');
    }
  };
  document.getElementById('btnClearBg').onclick = async () => {
    await updateSettings({ backgroundImage: 'builtin:default' });
    renderSettingsView();
    toast('已恢复默认樱花壁纸');
  };
  document.getElementById('chkAutoLyric').onchange = (e) => updateSettings({ lyricAutoFetch: e.target.checked });
  document.getElementById('chkAutoSaveLrc').onchange = (e) => updateSettings({ lyricAutoSaveLrc: e.target.checked });
  document.getElementById('chkShowTrans').onchange = (e) => {
    updateSettings({ lyricShowTranslation: e.target.checked });
    renderLyricsDOM();
  };
  document.getElementById('rngLyricSize').oninput = (e) => updateSettings({ lyricFontSize: Number(e.target.value) });
}

/* ==========================================================================
   Playback Core & Queue
   ========================================================================== */
async function playQueue(tracks, index = 0) {
  if (!tracks || !tracks.length) return;
  state.queue = [...tracks];
  state.currentIndex = Math.max(0, Math.min(index, state.queue.length - 1));
  await loadAndPlayCurrent();
  renderQueueDrawer();
}

async function loadAndPlayCurrent() {
  const track = state.queue[state.currentIndex];
  if (!track) return;
  state.currentTrack = track;
  state.lyricOffsetMs = 0;

  updateTrackUI(track);
  savePlaybackStateDebounced();

  // Resolve playback URL across Local, NetEase, Bilibili, YT Music & LX Source
  let playUrl = '';
  if (track.source === 'local') {
    playUrl = api.mediaUrl(track.filePath);
  } else if (track.source === 'netease') {
    toast(`正在加载网易云音频：${track.title}...`, 1600);
    const resolved = await api.neResolveUrl(track);
    if (!resolved || !resolved.ok || !resolved.url) {
      toast(resolved?.error || '无法解析网易云播放链接');
      return;
    }
    if (resolved.isTrial) toast('提示：该曲为 VIP 歌曲，当前为试听片段（登录 VIP 账号或导入洛雪音源可播完整版）', 3500);
    playUrl = resolved.url;
  } else if (track.source === 'qqmusic') {
    toast(`正在加载 QQ 音乐音频：${track.title}...`, 1600);
    const resolved = await api.qqResolveUrl(track);
    if (!resolved || !resolved.ok || !resolved.url) {
      toast(resolved?.error || '无法解析 QQ 音乐播放链接');
      return;
    }
    playUrl = api.proxyUrl(resolved.url, resolved.headers?.Referer || 'https://y.qq.com/', resolved.headers?.Cookie || '');
  } else if (track.source === 'bilibili') {
    toast(`正在提取 B站高清音频流：${track.title}...`, 1800);
    const resolved = await api.biliResolveUrl(track);
    if (!resolved || !resolved.ok || !resolved.url) {
      toast(resolved?.error || '无法解析 B站音频流');
      return;
    }
    playUrl = api.proxyUrl(resolved.url, resolved.referer || 'https://www.bilibili.com/', resolved.cookie || '');
  } else if (track.source === 'ytmusic') {
    toast(`正在解析 YT Music 音频流：${track.title}...`, 2200);
    const resolved = await api.ytmResolveUrl(track);
    if (!resolved || !resolved.ok || !resolved.url) {
      toast(resolved?.error || '无法解析 YT Music 音频流');
      return;
    }
    playUrl = api.proxyUrl(resolved.url, 'https://music.youtube.com/');
  } else {
    toast(`正在通过洛雪音源解析：${track.title}...`, 1800);
    const resolved = await api.resolveOnlineUrl(track, state.settings.quality || 'flac');
    if (!resolved.ok || !resolved.url) {
      toast(resolved.error || '无法解析在线歌曲链接');
      return;
    }
    playUrl = resolved.url;
  }

  audioEngine.init();
  audio.src = playUrl;
  audio.playbackRate = state.settings.playbackRate || 1.0;

  try {
    await audio.play();
    state.isPlaying = true;
  } catch (err) {
    if (err && err.name === 'AbortError') return; // User switched to another track while loading
    state.isPlaying = false;
    toast(`播放失败：${err.message}`);
  }
  updatePlayStateUI();
  if (state.currentView === 'songs' || state.currentView === 'favorites' || state.currentView === 'playlist') {
    renderCurrentView();
  }
  renderQueueDrawer();

  // Fetch lyrics asynchronously (local -> online auto match)
  loadLyricsForTrack(track);
}

function updateTrackUI(track) {
  const cover = getTrackCover(track);
  el.miniCover.src = cover;
  el.miniTitle.textContent = track.title || '未知歌曲';
  el.miniArtist.textContent = track.artist || '未知艺人';
  if (track.qualityTag) {
    el.miniBadge.textContent = track.qualityTag;
    el.miniBadge.classList.remove('hidden');
  } else {
    el.miniBadge.classList.add('hidden');
  }

  // Now Playing
  el.npCoverImg.src = cover;
  el.npTitle.textContent = track.title || '未知歌曲';
  el.npArtist.textContent = track.artist || '未知艺人';
  el.npAlbum.textContent = track.album || '未知专辑';
  el.npQualityBadge.textContent = track.qualityTag || track.codec || 'AUDIO';
  const sourceLabels = {
    netease: '网易云音乐',
    qqmusic: 'QQ 音乐',
    bilibili: 'Bilibili 音频流',
    ytmusic: 'YouTube Music',
    online: '洛雪在线流媒体',
  };
  el.npSourceTag.textContent = sourceLabels[track.source] || `本地音乐 · ${track.codec || 'AUDIO'}`;

  const fav = isFavorite(track.id);
  el.btnMiniFav.classList.toggle('fav-active', fav);
  el.btnNpFav.classList.toggle('fav-active', fav);

  // Dynamic Aurora background from album cover colors
  extractColorsFromImage(cover).then(([c1, c2, c3]) => {
    el.blob1.style.background = c1;
    el.blob2.style.background = c2;
    el.blob3.style.background = c3;
  });
}

function updatePlayStateUI() {
  el.iconPlay.classList.toggle('hidden', state.isPlaying);
  el.iconPause.classList.toggle('hidden', !state.isPlaying);
  el.npIconPlay.classList.toggle('hidden', state.isPlaying);
  el.npIconPause.classList.toggle('hidden', !state.isPlaying);
  el.npCoverCard.classList.toggle('paused', !state.isPlaying);
  syncFloatingLyrics();
}

function togglePlayPause() {
  if (!state.currentTrack) {
    if (state.library.tracks.length) playQueue(state.library.tracks, 0);
    return;
  }
  audioEngine.init();
  if (audio.paused) {
    audio.play().then(() => {
      state.isPlaying = true;
      updatePlayStateUI();
    }).catch(() => {});
  } else {
    audio.pause();
    state.isPlaying = false;
    updatePlayStateUI();
  }
}

function playNext(auto = false) {
  if (!state.queue.length) return;
  const mode = state.settings.playbackMode || 'list';
  if (auto && mode === 'single') {
    audio.currentTime = 0;
    audio.play().catch(() => {});
    return;
  }
  if (mode === 'shuffle' && state.queue.length > 1) {
    let next = state.currentIndex;
    while (next === state.currentIndex) {
      next = Math.floor(Math.random() * state.queue.length);
    }
    state.currentIndex = next;
  } else {
    state.currentIndex = (state.currentIndex + 1) % state.queue.length;
  }
  loadAndPlayCurrent();
}

function playPrev() {
  if (!state.queue.length) return;
  if (audio.currentTime > 4) {
    audio.currentTime = 0;
    return;
  }
  state.currentIndex = (state.currentIndex - 1 + state.queue.length) % state.queue.length;
  loadAndPlayCurrent();
}

function updateModeButtonUI() {
  const mode = state.settings.playbackMode || 'list';
  const labels = { list: '列表循环', single: '单曲循环', shuffle: '随机播放' };
  el.btnMode.title = `播放模式：${labels[mode]}`;
  el.btnMode.classList.toggle('active', mode !== 'list');
}

function cyclePlayMode() {
  const order = ['list', 'single', 'shuffle'];
  const cur = state.settings.playbackMode || 'list';
  const next = order[(order.indexOf(cur) + 1) % order.length];
  updateSettings({ playbackMode: next });
  const labels = { list: '列表循环', single: '单曲循环', shuffle: '随机播放' };
  toast(`播放模式：${labels[next]}`);
}

async function toggleFavorite(track) {
  if (!track) return;
  if (!state.playlists.onlineTracks) state.playlists.onlineTracks = {};
  const idx = state.playlists.favorites.indexOf(track.id);
  if (idx >= 0) {
    state.playlists.favorites.splice(idx, 1);
    toast('已取消收藏');
  } else {
    state.playlists.favorites.unshift(track.id);
    if (track.source !== 'local') {
      state.playlists.onlineTracks[track.id] = { ...track };
    }
    toast('已加入「我喜欢的」');
  }
  await api.savePlaylists(state.playlists);
  updateSidebarBadges();
  if (state.currentTrack && state.currentTrack.id === track.id) {
    updateTrackUI(state.currentTrack);
  }
}

/* ==========================================================================
   Lyrics Engine & AMLL Smooth Scrolling
   ========================================================================== */
async function loadLyricsForTrack(track) {
  state.rawLrc = '';
  state.rawTlyric = '';
  state.lyricLines = [];
  state.activeLyricIdx = -1;
  el.lyricSourceStatus.textContent = '歌词来源：正在联网搜索匹配...';
  el.lyricsList.innerHTML = '<div class="lyric-empty">正在搜索歌词...</div>';

  const res = await api.getLyrics(track);
  // Ignore if track changed during async fetch
  if (!state.currentTrack || state.currentTrack.id !== track.id) return;

  if (res && res.lrc) {
    state.rawLrc = res.lrc;
    state.rawTlyric = res.tlyric || '';
    state.lyricSource = res.source || 'online';
    state.lyricLines = parseLyrics(res.lrc, res.tlyric || '');
    const srcLabel = {
      sidecar: '本地同名 .lrc',
      embedded: '音频内嵌歌词',
      'online:netease': '联网自动匹配 (网易云)',
      'online:qq': '联网自动匹配 (QQ音乐)',
      'online:kugou': '联网自动匹配 (酷狗)',
      'online:lrclib': '联网自动匹配 (LRCLIB)',
      manual: '手动导入 LRC',
    }[state.lyricSource] || state.lyricSource;
    el.lyricSourceStatus.textContent = `歌词来源：${srcLabel}`;

    // If local track had no cover and backend synced a cached coverPath, persist in state & refresh UI
    if (res && res.coverPath) {
      track.coverPath = res.coverPath;
      const libTrack = state.library.tracks.find((t) => t.id === track.id);
      if (libTrack) libTrack.coverPath = res.coverPath;
      updateTrackUI(track);
      if (state.currentView === 'songs' || state.currentView === 'albums' || state.currentView === 'favorites') {
        renderCurrentView();
      }
    } else if (!track.coverPath && !track.coverUrl && res && res.cover) {
      el.npCoverImg.src = res.cover;
      el.miniCover.src = res.cover;
      extractColorsFromImage(res.cover).then(([c1, c2, c3]) => {
        el.blob1.style.background = c1;
        el.blob2.style.background = c2;
        el.blob3.style.background = c3;
      });
    }
    renderLyricsDOM();
  } else {
    el.lyricSourceStatus.textContent = '歌词来源：未找到匹配歌词';
    el.lyricsList.innerHTML = `
      <div class="lyric-empty">
        暂无歌词，点击下方「联网搜词」手动搜索匹配
      </div>`;
    syncFloatingLyrics(track.title, track.artist);
  }
}

function renderLyricsDOM() {
  if (!state.lyricLines.length) return;
  const showTrans = state.settings.lyricShowTranslation !== false;
  el.lyricsList.innerHTML = state.lyricLines
    .map(
      (line, idx) => `
      <div class="lyric-line" data-lrc-idx="${idx}">
        <div class="lyric-main">${escapeHtml(line.text)}</div>
        ${showTrans && line.trans ? `<div class="lyric-trans">${escapeHtml(line.trans)}</div>` : ''}
      </div>`
    )
    .join('');

  el.lyricsList.querySelectorAll('.lyric-line').forEach((node) => {
    node.onclick = () => {
      const idx = Number(node.dataset.lrcIdx);
      const line = state.lyricLines[idx];
      if (line && line.time >= 0) {
        audio.currentTime = Math.max(0, line.time - state.lyricOffsetMs / 1000);
      }
    };
  });
  state.activeLyricIdx = -1;
  syncActiveLyric(true);
  syncFloatingLyrics();
}

function syncActiveLyric(forceScroll = false) {
  if (!state.lyricLines.length) return;
  const idx = findActiveLyricIndex(state.lyricLines, audio.currentTime, state.lyricOffsetMs);
  if (idx === state.activeLyricIdx && !forceScroll) return;
  state.activeLyricIdx = idx;

  const nodes = el.lyricsList.querySelectorAll('.lyric-line');
  nodes.forEach((n, i) => {
    n.classList.toggle('active', i === idx);
    n.classList.toggle('passed', idx >= 0 && i < idx);
    n.classList.toggle('upcoming', idx < 0 || i > idx);
    n.classList.toggle('near', Math.abs(i - idx) === 1);
  });

  if (idx >= 0 && nodes[idx]) {
    const line = state.lyricLines[idx];
    syncFloatingLyrics(line.text, state.settings.lyricShowTranslation !== false ? line.trans : '');
    if (el.npOverlay.classList.contains('open')) {
      const viewport = el.lyricsViewport;
      const targetTop = nodes[idx].offsetTop - viewport.clientHeight * 0.38 + nodes[idx].clientHeight / 2;
      viewport.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    }
  }
}

function syncFloatingLyrics(main, sub = '') {
  if (!state.floatingLyricsOpen) return;
  const track = state.currentTrack;
  api.sendFloatingLyrics({
    title: track ? track.title : 'Iris Music',
    artist: track ? track.artist : '等待播放音乐',
    currentTime: audio.currentTime || 0,
    duration: audio.duration || (track ? track.duration : 0) || 0,
    isPlaying: state.isPlaying,
    lines: state.lyricLines,
    activeIdx: state.activeLyricIdx,
    showTrans: state.settings.lyricShowTranslation !== false,
    main: main || (track ? track.title : 'Iris Music'),
    sub: sub || '',
  });
}

/* ==========================================================================
   Modals: Manual Lyric Search, 10-Band EQ, New Playlist, Add to Playlist
   ========================================================================== */
function openModal(html) {
  el.modalCard.innerHTML = html;
  el.modalBackdrop.classList.remove('hidden');
}
function closeModal() {
  el.modalBackdrop.classList.add('hidden');
}

function openLyricSearchModal() {
  if (!state.currentTrack) return toast('请先播放一首歌曲');
  const t = state.currentTrack;
  const defaultKw = `${t.title} ${t.artist !== '未知艺人' ? t.artist : ''}`.trim();

  openModal(`
    <div class="row-between">
      <h3>联网搜索并切换歌词</h3>
      <button class="icon-btn" id="btnCloseModal">✕</button>
    </div>
    <div class="lx-search-bar" style="margin-bottom:4px;">
      <input id="modalLrcInput" type="text" value="${escapeHtml(defaultKw)}" placeholder="输入歌名或歌手关键词..." />
      <button class="btn-primary" id="btnModalLrcSearch">搜索</button>
    </div>
    <div id="modalLrcResults" style="display:flex;flex-direction:column;gap:8px;max-height:46vh;overflow-y:auto;">
      <div class="muted">正在搜索候选歌词...</div>
    </div>
  `);

  document.getElementById('btnCloseModal').onclick = closeModal;

  const runSearch = async () => {
    const kw = document.getElementById('modalLrcInput').value.trim();
    const box = document.getElementById('modalLrcResults');
    box.innerHTML = '<div class="muted">搜索中...</div>';
    const cands = await api.searchLyricsCandidates(kw, kw, '');
    if (!cands.length) {
      box.innerHTML = '<div class="muted">没有找到匹配的候选歌词，试试精简关键词</div>';
      return;
    }
    box.innerHTML = cands
      .map(
        (c, i) => `
        <div class="source-card" style="margin-bottom:0;cursor:pointer;" data-pick-cand="${i}">
          <div class="row-gap" style="min-width:0;flex:1;">
            <img class="track-thumb" src="${c.cover || DEFAULT_COVER}" alt="" />
            <div style="min-width:0;">
              <div style="font-weight:600;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                ${escapeHtml(c.title)} <span class="quality-badge">${escapeHtml(c.providerLabel || c.provider)}</span>
              </div>
              <div class="muted" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                ${escapeHtml(c.artist)} · ${escapeHtml(c.album || '')} · ${fmtTime(c.duration)}
              </div>
            </div>
          </div>
          <button class="btn-secondary" style="flex-shrink:0;">应用词+封面</button>
        </div>`
      )
      .join('');

    box.querySelectorAll('[data-pick-cand]').forEach((row) => {
      row.onclick = async () => {
        const cand = cands[Number(row.dataset.pickCand)];
        toast('正在拉取歌词...');
        const res = await api.applyLyricsCandidate(state.currentTrack, cand);
        if (res && res.coverPath && state.currentTrack) {
          state.currentTrack.coverPath = res.coverPath;
          const libTrack = state.library.tracks.find((t) => t.id === state.currentTrack.id);
          if (libTrack) libTrack.coverPath = res.coverPath;
          updateTrackUI(state.currentTrack);
        }
        if (res && res.lrc) {
          state.rawLrc = res.lrc;
          state.rawTlyric = res.tlyric || '';
          state.lyricLines = parseLyrics(res.lrc, res.tlyric || '');
          el.lyricSourceStatus.textContent = `歌词来源：手动切换 (${cand.provider})`;
          renderLyricsDOM();
          closeModal();
          toast('已切换歌词！如需永久保留可点击「存为LRC」');
        } else {
          toast('该候选暂无歌词内容');
        }
      };
    });
  };

  document.getElementById('btnModalLrcSearch').onclick = runSearch;
  document.getElementById('modalLrcInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runSearch();
  });
  runSearch();
}

function openEqModal() {
  const s = state.settings;
  const bands = Array.isArray(s.eqBands) && s.eqBands.length === 10 ? [...s.eqBands] : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

  openModal(`
    <div class="row-between">
      <h3>🎛️ 10 段实时均衡器</h3>
      <div class="row-gap">
        <label style="font-size:13px;display:flex;align-items:center;gap:6px;">
          <input id="eqEnableChk" type="checkbox" ${s.eqEnabled ? 'checked' : ''} /> 启用 EQ
        </label>
        <button class="icon-btn" id="btnCloseModal">✕</button>
      </div>
    </div>
    <div class="pill-tabs" style="margin-bottom:0;">
      ${Object.entries(EQ_PRESETS)
        .map(
          ([key, p]) =>
            `<button class="pill-tab ${s.eqPreset === key ? 'active' : ''}" data-eq-preset="${key}">${p.name}</button>`
        )
        .join('')}
    </div>
    <div class="eq-sliders">
      ${EQ_FREQUENCIES.map(
        (freq, i) => `
        <div class="eq-col">
          <span id="eqVal${i}">${bands[i] > 0 ? '+' : ''}${bands[i]}dB</span>
          <input type="range" min="-12" max="12" step="1" value="${bands[i]}" data-eq-band="${i}" />
          <span>${freq >= 1000 ? `${freq / 1000}k` : freq}</span>
        </div>`
      ).join('')}
    </div>
    <div class="setting-row">
      <label>前级增益 (${s.eqPreamp || 0} dB)</label>
      <input id="eqPreampRng" type="range" min="-6" max="6" step="0.5" value="${s.eqPreamp || 0}" />
    </div>
  `);

  document.getElementById('btnCloseModal').onclick = closeModal;
  document.getElementById('eqEnableChk').onchange = (e) => {
    audioEngine.init();
    updateSettings({ eqEnabled: e.target.checked });
  };
  document.getElementById('eqPreampRng').oninput = (e) => {
    updateSettings({ eqPreamp: Number(e.target.value) });
  };
  el.modalCard.querySelectorAll('[data-eq-band]').forEach((inp) => {
    inp.oninput = () => {
      audioEngine.init();
      const idx = Number(inp.dataset.eqBand);
      const val = Number(inp.value);
      bands[idx] = val;
      document.getElementById(`eqVal${idx}`).textContent = `${val > 0 ? '+' : ''}${val}dB`;
      updateSettings({ eqEnabled: true, eqPreset: 'custom', eqBands: [...bands] });
      document.getElementById('eqEnableChk').checked = true;
    };
  });
  el.modalCard.querySelectorAll('[data-eq-preset]').forEach((btn) => {
    btn.onclick = () => {
      audioEngine.init();
      const key = btn.dataset.eqPreset;
      const preset = EQ_PRESETS[key];
      if (!preset) return;
      updateSettings({ eqEnabled: true, eqPreset: key, eqBands: [...preset.bands] }).then(() => openEqModal());
    };
  });
}

function openNewPlaylistModal() {
  openModal(`
    <div class="row-between">
      <h3>新建自建歌单</h3>
      <button class="icon-btn" id="btnCloseModal">✕</button>
    </div>
    <input id="newPlNameInput" class="text-input" type="text" placeholder="输入歌单名称..." />
    <div class="row-gap" style="justify-content:flex-end;">
      <button class="btn-secondary" id="btnCancelPl">取消</button>
      <button class="btn-primary" id="btnCreatePlConfirm">创建</button>
    </div>
  `);
  document.getElementById('btnCloseModal').onclick = closeModal;
  document.getElementById('btnCancelPl').onclick = closeModal;
  const create = async () => {
    const name = document.getElementById('newPlNameInput').value.trim();
    if (!name) return;
    state.playlists.custom.push({
      id: `pl_${Date.now()}`,
      name,
      trackIds: [],
    });
    await api.savePlaylists(state.playlists);
    updateSidebarBadges();
    closeModal();
    toast(`已创建歌单「${name}」`);
  };
  document.getElementById('btnCreatePlConfirm').onclick = create;
  document.getElementById('newPlNameInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') create();
  });
  setTimeout(() => document.getElementById('newPlNameInput').focus(), 50);
}

function openAddToPlaylistModal(track) {
  if (!state.playlists.custom.length) {
    toast('请先在左侧新建一个自建歌单');
    return openNewPlaylistModal();
  }
  openModal(`
    <div class="row-between">
      <h3>添加到歌单</h3>
      <button class="icon-btn" id="btnCloseModal">✕</button>
    </div>
    <div class="muted">歌曲：${escapeHtml(track.title)} - ${escapeHtml(track.artist)}</div>
    <div style="display:flex;flex-direction:column;gap:8px;">
      ${state.playlists.custom
        .map(
          (pl) => `
        <div class="source-card" style="margin:0;cursor:pointer;" data-target-pl="${escapeHtml(pl.id)}">
          <span>🎵 ${escapeHtml(pl.name)}</span>
          <span class="muted">${pl.trackIds.length} 首</span>
        </div>`
        )
        .join('')}
    </div>
  `);
  document.getElementById('btnCloseModal').onclick = closeModal;
  el.modalCard.querySelectorAll('[data-target-pl]').forEach((item) => {
    item.onclick = async () => {
      const pl = state.playlists.custom.find((p) => p.id === item.dataset.targetPl);
      if (pl && !pl.trackIds.includes(track.id)) {
        pl.trackIds.push(track.id);
        if (track.source !== 'local') {
          if (!state.playlists.onlineTracks) state.playlists.onlineTracks = {};
          state.playlists.onlineTracks[track.id] = { ...track };
        }
        await api.savePlaylists(state.playlists);
        updateSidebarBadges();
        toast(`已添加到「${pl.name}」`);
      } else {
        toast('歌曲已在该歌单中');
      }
      closeModal();
    };
  });
}

/* ==========================================================================
   Queue Drawer
   ========================================================================== */
function renderQueueDrawer() {
  el.queueCount.textContent = `(${state.queue.length})`;
  el.queueList.innerHTML = state.queue
    .map(
      (t, i) => `
      <div class="queue-item ${i === state.currentIndex ? 'playing' : ''}" data-q-idx="${i}">
        <div style="width:22px;font-size:11px;color:var(--text-muted);text-align:center;">${i === state.currentIndex ? '▶' : i + 1}</div>
        <div class="queue-item-meta">
          <div class="queue-item-title">${escapeHtml(t.title)}</div>
          <div class="queue-item-artist">${escapeHtml(t.artist)}</div>
        </div>
        <button class="queue-del-btn" data-q-del="${i}" title="${isEn() ? 'Remove from queue' : '从播放列表移除'}">✕</button>
      </div>`
    )
    .join('');

  el.queueList.querySelectorAll('[data-q-idx]').forEach((item) => {
    item.onclick = (e) => {
      const delBtn = e.target.closest('[data-q-del]');
      if (delBtn) {
        e.stopPropagation();
        const delIdx = Number(delBtn.dataset.qDel);
        if (delIdx < 0 || delIdx >= state.queue.length) return;
        const removed = state.queue[delIdx];
        const wasCurrent = delIdx === state.currentIndex;
        state.queue.splice(delIdx, 1);
        if (delIdx < state.currentIndex) {
          state.currentIndex--;
        } else if (wasCurrent) {
          if (state.queue.length === 0) {
            state.currentIndex = -1;
            audio.pause();
          } else {
            state.currentIndex = Math.min(delIdx, state.queue.length - 1);
            if (state.isPlaying) loadAndPlayCurrent();
          }
        }
        renderQueueDrawer();
        savePlaybackStateDebounced();
        toast(isEn() ? `Removed "${removed.title}" from queue` : `已从播放列表移除：${removed.title}`);
        return;
      }
      state.currentIndex = Number(item.dataset.qIdx);
      loadAndPlayCurrent();
    };
  });
}

/* ==========================================================================
   Progress Bar & Spectrum Animation Loop
   ========================================================================== */
function bindSeekBar(trackEl) {
  let dragging = false;
  const seekAt = (clientX) => {
    if (!audio.duration) return;
    const rect = trackEl.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    audio.currentTime = ratio * audio.duration;
  };
  trackEl.addEventListener('mousedown', (e) => {
    dragging = true;
    seekAt(e.clientX);
  });
  window.addEventListener('mousemove', (e) => {
    if (dragging) seekAt(e.clientX);
  });
  window.addEventListener('mouseup', () => {
    dragging = false;
  });
}

let saveStateTimer = null;
function savePlaybackStateDebounced() {
  clearTimeout(saveStateTimer);
  saveStateTimer = setTimeout(() => {
    api.savePlaybackState({
      queue: state.queue.slice(0, 300),
      currentIndex: state.currentIndex,
      currentTime: audio.currentTime || 0,
    });
  }, 1500);
}

function animationLoop() {
  const vMode = state.settings.visualizerMode || (state.settings.vinylMode ? 'vinyl' : 'cover');
  const isCanvasMode = vMode === 'rings' || vMode === 'bars' || vMode === 'wave' || vMode === 'tetris' || vMode === 'racer' || vMode === 'fireworks' || vMode === 'solar' || vMode === 'ocean';

  const trackOpts = {
    trackId: state.currentTrack ? state.currentTrack.id : null,
    currentTime: audio.currentTime || 0,
    duration: audio.duration || (state.currentTrack ? state.currentTrack.duration : 0) || 0,
  };

  if (el.immersiveVizOverlay && !el.immersiveVizOverlay.classList.contains('hidden')) {
    const immCanvas = el.immersiveVizCanvas;
    if (immCanvas.width !== window.innerWidth || immCanvas.height !== window.innerHeight) {
      immCanvas.width = window.innerWidth;
      immCanvas.height = window.innerHeight;
    }
    audioEngine.drawStageVisualizer(immCanvas, isCanvasMode ? vMode : 'rings', state.isPlaying, { ...trackOpts, immersiveBg: true });
  } else if (el.npOverlay.classList.contains('open')) {
    audioEngine.drawSpectrum(el.npSpectrum, state.isPlaying, vMode);
    if (isCanvasMode && el.npStageCanvas) {
      const cw = Math.max(360, el.npStageCanvas.clientWidth || 420);
      const ch = Math.max(360, el.npStageCanvas.clientHeight || 420);
      if (el.npStageCanvas.width !== cw || el.npStageCanvas.height !== ch) {
        el.npStageCanvas.width = cw;
        el.npStageCanvas.height = ch;
      }
      audioEngine.drawStageVisualizer(el.npStageCanvas, vMode, state.isPlaying, trackOpts);
    }
  }
  requestAnimationFrame(animationLoop);
}

/* ==========================================================================
   Global Event Bindings & Bootstrap
   ========================================================================== */
function bindGlobalEvents() {
  // Window controls
  document.getElementById('btnWinMin').onclick = () => api.minimize();
  document.getElementById('btnWinMax').onclick = () => api.maximize();
  document.getElementById('btnWinClose').onclick = () => api.close();

  // Quick theme & background buttons
  document.getElementById('btnQuickTheme').onclick = () => {
    const next = state.settings.theme === 'dark' ? 'light' : 'dark';
    updateSettings({ theme: next });
    if (state.currentView === 'settings') renderSettingsView();
    toast(next === 'dark' ? '已切换至深色主题' : '已切换至浅色主题');
  };
  document.getElementById('btnQuickBg').onclick = async () => {
    const res = await api.pickBackgroundImage();
    if (!res.canceled && res.path) {
      state.settings.backgroundImage = res.path;
      applyAppearance();
      if (state.currentView === 'settings') renderSettingsView();
      toast('已导入自定义背景图片，可在「外观与设置」微调模糊度');
    }
  };

  // Global search
  el.globalSearch.addEventListener('input', () => {
    state.searchQuery = el.globalSearch.value;
    if (state.currentView === 'songs') renderSongsView();
  });
  el.globalSearch.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && el.globalSearch.value.trim()) {
      state.onlineKeyword = el.globalSearch.value.trim();
      navigateTo('lx-search');
      setTimeout(() => document.getElementById('btnDoLxSearch')?.click(), 30);
    }
  });

  // Sidebar navigation with pentatonic chime & micro-haptic pop
  document.querySelectorAll('.sidebar .nav-item[data-view]').forEach((btn, idx) => {
    btn.addEventListener('mouseenter', () => playUiChime(idx, 'hover'));
    btn.onclick = () => {
      playUiChime(idx, 'click');
      triggerHapticPop(btn);
      navigateTo(btn.dataset.view);
    };
  });
  document.getElementById('btnNewPlaylist').onclick = openNewPlaylistModal;
  const btnSidebarSound = document.getElementById('btnToggleUiSound');
  if (btnSidebarSound) {
    btnSidebarSound.onclick = async () => {
      const next = !(state.settings.uiSoundEnabled !== false);
      await updateSettings({ uiSoundEnabled: next });
      if (next) playUiChime(2, 'click');
      toast(next ? '已开启侧边栏按键音' : '已关闭侧边栏按键音');
      if (state.currentView === 'settings') renderSettingsView();
    };
  }

  // Mini player & Now Playing controls
  const openNowPlaying = () => {
    document.body.classList.add('np-open');
    el.npOverlay.classList.add('open');
    setTimeout(() => syncActiveLyric(true), 120);
  };
  const closeNowPlaying = () => {
    el.npOverlay.classList.remove('open');
    document.body.classList.remove('np-open');
    if (el.vizPickerPopover) el.vizPickerPopover.classList.add('hidden');
  };
  el.npOverlay.addEventListener('transitionend', (e) => {
    if (e.target === el.npOverlay && e.propertyName === 'transform') {
      // Force Chromium to flush Win32 WM_NCHITTEST drag/no-drag rects after slide-up
      const hdr = el.npOverlay.querySelector('.np-header');
      if (hdr) {
        hdr.style.transform = 'translateZ(0)';
        void hdr.offsetHeight;
        hdr.style.transform = '';
      }
    }
  });
  document.getElementById('btnOpenNowPlaying').onclick = (e) => {
    if (e.target.closest('#btnMiniFav')) return;
    openNowPlaying();
  };
  document.getElementById('btnCloseNowPlaying').onclick = closeNowPlaying;

  el.btnPlayPause.onclick = togglePlayPause;
  document.getElementById('btnNpPlayPause').onclick = togglePlayPause;
  document.getElementById('btnPrev').onclick = playPrev;
  document.getElementById('btnNpPrev').onclick = playPrev;
  document.getElementById('btnNext').onclick = () => playNext(false);
  document.getElementById('btnNpNext').onclick = () => playNext(false);
  el.btnMode.onclick = cyclePlayMode;
  document.getElementById('btnNpMode').onclick = cyclePlayMode;

  el.btnMiniFav.onclick = () => toggleFavorite(state.currentTrack);
  el.btnNpFav.onclick = () => toggleFavorite(state.currentTrack);

  el.volumeSlider.oninput = (e) => {
    const vol = Number(e.target.value);
    audio.volume = vol;
    updateSettings({ volume: vol });
  };

  // EQ & Queue
  document.getElementById('btnOpenEq').onclick = openEqModal;
  document.getElementById('btnNpEq').onclick = openEqModal;
  const toggleQueue = () => {
    el.queueDrawer.classList.toggle('open');
    renderQueueDrawer();
  };
  document.getElementById('btnToggleQueue').onclick = toggleQueue;
  document.getElementById('btnNpQueue').onclick = toggleQueue;
  document.getElementById('btnCloseQueue').onclick = () => el.queueDrawer.classList.remove('open');
  document.getElementById('btnClearQueue').onclick = () => {
    state.queue = [];
    state.currentIndex = -1;
    renderQueueDrawer();
  };

  // Floating desktop lyrics
  const toggleFloating = async () => {
    state.floatingLyricsOpen = await api.toggleFloatingLyrics();
    el.btnDesktopLyrics.classList.toggle('active', state.floatingLyricsOpen);
    el.btnNpFloatingLyrics.classList.toggle('active', state.floatingLyricsOpen);
    if (state.floatingLyricsOpen && state.currentTrack) {
      syncFloatingLyrics(state.currentTrack.title, state.currentTrack.artist);
    }
  };
  el.btnDesktopLyrics.onclick = toggleFloating;
  el.btnNpFloatingLyrics.onclick = toggleFloating;
  api.onFloatingLyricsClosed(() => {
    state.floatingLyricsOpen = false;
    el.btnDesktopLyrics.classList.remove('active');
    el.btnNpFloatingLyrics.classList.remove('active');
  });
  api.onFloatingLyricsCommand((cmd) => {
    if (cmd === 'toggle') togglePlayPause();
    else if (cmd === 'prev') playPrev();
    else if (cmd === 'next') playNext(false);
    else if (cmd === 'sync') syncFloatingLyrics();
  });

  // Now Playing visual mode quick-picker popover (10 visual modes, minimalist text-only)
  const renderVizPicker = () => {
    if (!el.vizPickerPopover) return;
    const cur = state.settings.visualizerMode || (state.settings.vinylMode ? 'vinyl' : 'cover');
    const items = [
      { id: 'cover',     zh: '经典封面', en: 'Cover Art' },
      { id: 'vinyl',     zh: '黑胶唱片', en: 'Vinyl Record' },
      { id: 'rings',     zh: '霓虹光球', en: 'Neon Orb' },
      { id: 'bars',      zh: '霓虹光条', en: 'Neon Bars' },
      { id: 'wave',      zh: '流体声波', en: 'Neon Wave' },
      { id: 'tetris',    zh: '像素方块', en: 'Pixel Tetris' },
      { id: 'racer',     zh: '霓虹公路', en: 'Neon Highway' },
      { id: 'fireworks', zh: '花火大会', en: 'Fireworks' },
      { id: 'solar',     zh: '太阳系',   en: 'Solar System' },
      { id: 'ocean',     zh: '海底世界', en: 'Ocean World' },
    ];
    el.vizPickerPopover.innerHTML = items
      .map(
        (it) => `
        <button class="viz-picker-item ${cur === it.id ? 'active' : ''}" data-pick-viz="${it.id}">
          <span>${isEn() ? it.en : it.zh}</span>
        </button>`
      )
      .join('');
    el.vizPickerPopover.querySelectorAll('[data-pick-viz]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const next = btn.dataset.pickViz;
        updateSettings({ visualizerMode: next, vinylMode: next === 'vinyl' });
        el.vizPickerPopover.classList.add('hidden');
      };
    });
  };
  el.btnToggleVinyl.onclick = (e) => {
    e.stopPropagation();
    if (!el.vizPickerPopover) return;
    const isHidden = el.vizPickerPopover.classList.contains('hidden');
    if (isHidden) {
      renderVizPicker();
      el.vizPickerPopover.classList.remove('hidden');
    } else {
      el.vizPickerPopover.classList.add('hidden');
    }
  };
  document.addEventListener('click', (e) => {
    if (el.vizPickerPopover && !el.vizPickerPopover.classList.contains('hidden') && !e.target.closest('.viz-picker-anchor')) {
      el.vizPickerPopover.classList.add('hidden');
    }
  });

  // System Tray & Global Media Hotkeys listener
  if (api.onTrayCommand) {
    api.onTrayCommand(async (cmd) => {
      if (!cmd) return;
      if (cmd.type === 'toggle') togglePlayPause();
      else if (cmd.type === 'prev') playPrev();
      else if (cmd.type === 'next') playNext(false);
      else if (cmd.type === 'toggle-lyrics') {
        const res = await api.toggleFloatingLyrics();
        state.floatingLyricsOpen = !!res?.open;
        el.btnDesktopLyrics.classList.toggle('active', state.floatingLyricsOpen);
        el.btnNpFloatingLyrics.classList.toggle('active', state.floatingLyricsOpen);
        if (state.floatingLyricsOpen) syncFloatingLyrics();
      } else if (cmd.type === 'lock-changed') {
        state.floatingLocked = !!cmd.locked;
        if (state.currentView === 'settings') renderSettingsView();
      }
    });
  }

  // Pure Black Full-Screen Immersive Visualizer Mode
  let immHudTimer = null;
  const openImmersive = () => {
    el.immersiveVizOverlay.classList.remove('hidden');
    el.immersiveVizOverlay.classList.add('hud-visible');
    clearTimeout(immHudTimer);
    immHudTimer = setTimeout(() => el.immersiveVizOverlay.classList.remove('hud-visible'), 2200);
  };
  const exitImmersive = () => {
    el.immersiveVizOverlay.classList.add('hidden');
    clearTimeout(immHudTimer);
  };
  el.btnEnterImmersive.onclick = openImmersive;
  document.getElementById('btnExitImmersive').onclick = exitImmersive;
  document.getElementById('btnImmSwitchMode').onclick = () => {
    const vizOrder = ['rings', 'bars', 'wave', 'tetris', 'racer', 'fireworks', 'solar', 'ocean'];
    const cur = state.settings.visualizerMode;
    const next = vizOrder[(vizOrder.indexOf(cur) + 1) % vizOrder.length];
    updateSettings({ visualizerMode: next, vinylMode: false });
  };
  el.immersiveVizOverlay.addEventListener('mousemove', () => {
    el.immersiveVizOverlay.classList.add('hud-visible');
    clearTimeout(immHudTimer);
    immHudTimer = setTimeout(() => el.immersiveVizOverlay.classList.remove('hud-visible'), 2000);
  });
  el.immersiveVizOverlay.addEventListener('dblclick', exitImmersive);
  document.getElementById('btnSearchLyricsModal').onclick = openLyricSearchModal;
  const lyricsToolbarDock = document.getElementById('lyricsToolbarDock');
  if (lyricsToolbarDock) {
    let dockHideTimer = null;
    lyricsToolbarDock.addEventListener('mouseenter', () => {
      clearTimeout(dockHideTimer);
      lyricsToolbarDock.classList.add('visible');
    });
    lyricsToolbarDock.addEventListener('mouseleave', () => {
      clearTimeout(dockHideTimer);
      dockHideTimer = setTimeout(() => {
        lyricsToolbarDock.classList.remove('visible');
      }, 1000);
    });
  }
  el.btnToggleTrans.onclick = () => {
    updateSettings({ lyricShowTranslation: !(state.settings.lyricShowTranslation !== false) });
    renderLyricsDOM();
  };
  document.getElementById('btnOffsetMinus').onclick = () => {
    state.lyricOffsetMs -= 500;
    toast(`歌词时间偏移：${state.lyricOffsetMs / 1000}s`);
    syncActiveLyric();
  };
  document.getElementById('btnOffsetPlus').onclick = () => {
    state.lyricOffsetMs += 500;
    toast(`歌词时间偏移：+${state.lyricOffsetMs / 1000}s`);
    syncActiveLyric();
  };
  document.getElementById('btnImportLrc').onclick = async () => {
    if (!state.currentTrack) return;
    const res = await api.importLrcFile(state.currentTrack);
    if (!res.canceled && res.lrc) {
      state.rawLrc = res.lrc;
      state.rawTlyric = '';
      state.lyricLines = parseLyrics(res.lrc);
      el.lyricSourceStatus.textContent = '歌词来源：手动导入 LRC';
      renderLyricsDOM();
      toast('已导入本地 LRC 歌词');
    }
  };
  document.getElementById('btnSaveLrc').onclick = async () => {
    if (!state.currentTrack || state.currentTrack.source !== 'local') {
      return toast('仅本地音乐支持保存同目录 .lrc');
    }
    if (!state.rawLrc) return toast('当前没有可保存的歌词');
    const res = await api.saveSidecarLrc(state.currentTrack, state.rawLrc);
    if (res.ok) toast(`已保存同目录歌词：${res.path}`);
    else toast(`保存失败：${res.error}`);
  };

  // Modal backdrop click close
  el.modalBackdrop.addEventListener('click', (e) => {
    if (e.target === el.modalBackdrop) closeModal();
  });

  // Audio events
  bindSeekBar(el.miniProgressTrack);
  bindSeekBar(el.npProgressTrack);

  audio.addEventListener('timeupdate', () => {
    const cur = audio.currentTime || 0;
    const dur = audio.duration || (state.currentTrack ? state.currentTrack.duration : 0) || 0;
    const pct = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;

    el.timeCurrent.textContent = fmtTime(cur);
    el.timeTotal.textContent = fmtTime(dur);
    el.miniProgressFill.style.width = `${pct}%`;
    el.miniProgressThumb.style.left = `${pct}%`;

    el.npTimeCurrent.textContent = fmtTime(cur);
    el.npTimeTotal.textContent = fmtTime(dur);
    el.npProgressFill.style.width = `${pct}%`;
    el.npProgressThumb.style.left = `${pct}%`;

    syncActiveLyric();
    if (state.floatingLyricsOpen) syncFloatingLyrics();
  });

  audio.addEventListener('ended', () => playNext(true));
  audio.addEventListener('play', () => {
    state.isPlaying = true;
    updatePlayStateUI();
  });
  audio.addEventListener('pause', () => {
    state.isPlaying = false;
    updatePlayStateUI();
    savePlaybackStateDebounced();
  });

  // Scan progress & downloads updates
  api.onScanProgress((p) => {
    if (p && p.total > 20 && (p.current === 1 || p.current === p.total)) {
      toast(`扫描进度：${p.current} / ${p.total}`);
    }
  });
  api.onDownloadsUpdated((payload) => {
    if (!payload) return;
    if (payload.tasks) state.downloads.tasks = payload.tasks;
    if (payload.library) state.library = payload.library;
    updateSidebarBadges();
    if (state.currentView === 'downloads') renderDownloadsView();
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.code === 'Space') {
      e.preventDefault();
      togglePlayPause();
    } else if (e.code === 'Escape') {
      if (el.immersiveVizOverlay && !el.immersiveVizOverlay.classList.contains('hidden')) {
        el.immersiveVizOverlay.classList.add('hidden');
        return;
      }
      if (el.vizPickerPopover && !el.vizPickerPopover.classList.contains('hidden')) {
        el.vizPickerPopover.classList.add('hidden');
        return;
      }
      closeModal();
      closeNowPlaying();
      el.queueDrawer.classList.remove('open');
    } else if (e.code === 'ArrowRight') {
      audio.currentTime = Math.min(audio.duration || 0, (audio.currentTime || 0) + 5);
    } else if (e.code === 'ArrowLeft') {
      audio.currentTime = Math.max(0, (audio.currentTime || 0) - 5);
    }
  });
}

async function init() {
  state.settings = await api.getSettings();
  state.library = await api.getLibrary();
  state.playlists = await api.getPlaylists();
  if (!state.playlists.onlineTracks) state.playlists.onlineTracks = {};
  state.downloads = await api.listDownloads();
  state.lxSources = await api.listLxSources();

  applyAppearance();
  bindGlobalEvents();
  updateSidebarBadges();
  renderCurrentView();

  // Restore last playback queue & track
  const saved = await api.getPlaybackState();
  if (saved && Array.isArray(saved.queue) && saved.queue.length && saved.currentIndex >= 0) {
    state.queue = saved.queue;
    state.currentIndex = Math.min(saved.currentIndex, saved.queue.length - 1);
    state.currentTrack = state.queue[state.currentIndex];
    if (state.currentTrack) {
      updateTrackUI(state.currentTrack);
      if (state.currentTrack.source === 'local') {
        audio.src = api.mediaUrl(state.currentTrack.filePath);
        if (saved.currentTime > 0) {
          audio.addEventListener('loadedmetadata', () => {
            audio.currentTime = Math.min(saved.currentTime, audio.duration || saved.currentTime);
          }, { once: true });
        }
        loadLyricsForTrack(state.currentTrack);
      }
    }
  } else {
    el.miniCover.src = DEFAULT_COVER;
    el.npCoverImg.src = DEFAULT_COVER;
  }

  requestAnimationFrame(animationLoop);
}

init();
