const fs = require('fs');
const path = require('path');

const DEFAULT_SETTINGS = {
  language: 'zh', // 'zh' | 'en'
  theme: 'dark', // 'dark' | 'light'
  accentColor: '#7c6cff',
  glassIntensity: 0.16,
  glassBlur: 31,
  floatingOpacity: 0.1,
  floatingFontSize: 18,
  floatingPaddingX: 24,
  floatingAlign: 'center', // 'left' | 'center'
  floatingColor: '#4cff88',
  floatingTheme: 'terminal', // 'terminal' | 'paper' | 'aurora' | 'editorial' | 'rain'
  uiSoundEnabled: false,
  floatingWidth: 412,
  floatingHeight: 612,
  floatingX: null,
  floatingY: null,
  backgroundImage: 'builtin:default',
  backgroundBlur: 33,
  backgroundOverlay: 0.28,
  playbackMode: 'list', // 'list' | 'single' | 'shuffle'
  volume: 0.85,
  playbackRate: 1.0,
  quality: 'flac', // '128k' | '320k' | 'flac' | 'flac24bit'
  lyricFontSize: 28,
  lyricShowTranslation: true,
  lyricAlign: 'left', // 'left' | 'center'
  lyricAutoFetch: true,
  lyricAutoSaveLrc: false,
  lyricOffsetMs: 0,
  vinylMode: false,
  visualizerMode: 'cover', // 'cover' | 'vinyl' | 'rings' | 'bars' | 'wave'
  eqEnabled: false,
  eqPreset: 'flat',
  eqPreamp: 0,
  eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  downloadDir: '',
  activeLxSourceId: '',
  albumViewMode: 'grid', // 'grid' | 'coverflow'
  searchHistory: [],
};

class AppStore {
  constructor(userDataDir) {
    this.dir = path.join(userDataDir, 'olbyine-data');
    fs.mkdirSync(this.dir, { recursive: true });
    this.settingsPath = path.join(this.dir, 'settings.json');
    this.libraryPath = path.join(this.dir, 'library.json');
    this.playlistsPath = path.join(this.dir, 'playlists.json');
    this.statePath = path.join(this.dir, 'playback-state.json');
    this.lyricCacheDir = path.join(this.dir, 'lyric-cache');
    this.coverCacheDir = path.join(this.dir, 'cover-cache');
    this.lxSourcesDir = path.join(this.dir, 'lx-sources');

    fs.mkdirSync(this.lyricCacheDir, { recursive: true });
    fs.mkdirSync(this.coverCacheDir, { recursive: true });
    fs.mkdirSync(this.lxSourcesDir, { recursive: true });

    this.settings = { ...DEFAULT_SETTINGS, ...this._readJson(this.settingsPath, {}) };
    this.library = this._readJson(this.libraryPath, { folders: [], tracks: [] });
    this.playlists = {
      favorites: [],
      custom: [],
      onlineTracks: {},
      ...this._readJson(this.playlistsPath, {}),
    };
    this.playbackState = this._readJson(this.statePath, {
      queue: [],
      currentIndex: -1,
      currentTime: 0,
    });
  }

  _readJson(filePath, fallback) {
    try {
      if (fs.existsSync(filePath)) {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
      }
    } catch (_) {}
    return fallback;
  }

  _writeJson(filePath, data) {
    try {
      const tmp = `${filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
      fs.renameSync(tmp, filePath);
    } catch (err) {
      console.error('Write JSON error:', filePath, err);
    }
  }

  getSettings() {
    return this.settings;
  }

  updateSettings(patch) {
    this.settings = { ...this.settings, ...(patch || {}) };
    this._writeJson(this.settingsPath, this.settings);
    return this.settings;
  }

  getLibrary() {
    return this.library;
  }

  saveLibrary(lib) {
    this.library = lib;
    this._writeJson(this.libraryPath, this.library);
  }

  getPlaylists() {
    return this.playlists;
  }

  savePlaylists(playlists) {
    this.playlists = playlists;
    this._writeJson(this.playlistsPath, this.playlists);
  }

  getPlaybackState() {
    return this.playbackState;
  }

  savePlaybackState(state) {
    this.playbackState = { ...this.playbackState, ...(state || {}) };
    this._writeJson(this.statePath, this.playbackState);
  }
}

module.exports = { AppStore, DEFAULT_SETTINGS };
