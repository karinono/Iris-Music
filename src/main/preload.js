const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('olbyine', {
  // Window
  minimize: () => ipcRenderer.invoke('win-minimize'),
  maximize: () => ipcRenderer.invoke('win-maximize'),
  close: () => ipcRenderer.invoke('win-close'),
  onMaximizedChanged: (cb) => ipcRenderer.on('window-maximized-changed', (_, v) => cb(v)),

  // Media URL helpers
  mediaUrl: (filePath) => (filePath ? `olbyine://media?path=${encodeURIComponent(filePath)}` : ''),
  proxyUrl: (url, referer = '', cookie = '') => {
    if (!url) return '';
    const params = new URLSearchParams({ url });
    if (referer) params.set('referer', referer);
    if (cookie) params.set('cookie', cookie);
    return `olbyine://proxy?${params.toString()}`;
  },

  // Settings & Playback State
  getSettings: () => ipcRenderer.invoke('settings-get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings-update', patch),
  getPlaybackState: () => ipcRenderer.invoke('playback-state-get'),
  savePlaybackState: (state) => ipcRenderer.invoke('playback-state-save', state),
  pickBackgroundImage: () => ipcRenderer.invoke('pick-background-image'),

  // Local Music Library
  getLibrary: () => ipcRenderer.invoke('library-get'),
  addFolder: () => ipcRenderer.invoke('library-add-folder'),
  addFiles: () => ipcRenderer.invoke('library-add-files'),
  removeFolder: (folderPath) => ipcRenderer.invoke('library-remove-folder', folderPath),
  rescanLibrary: () => ipcRenderer.invoke('library-rescan'),
  updateTrack: (trackId, patch) => ipcRenderer.invoke('library-update-track', { trackId, patch }),
  removeTrack: (trackId) => ipcRenderer.invoke('library-remove-track', trackId),
  revealInExplorer: (filePath) => ipcRenderer.invoke('reveal-in-explorer', filePath),
  onScanProgress: (cb) => ipcRenderer.on('library-scan-progress', (_, p) => cb(p)),

  // Playlists
  getPlaylists: () => ipcRenderer.invoke('playlists-get'),
  savePlaylists: (playlists) => ipcRenderer.invoke('playlists-save', playlists),

  // Lyrics
  getLyrics: (track) => ipcRenderer.invoke('lyrics-get', track),
  searchLyricsCandidates: (query, title, artist) =>
    ipcRenderer.invoke('lyrics-search-candidates', { query, title, artist }),
  applyLyricsCandidate: (track, candidate) =>
    ipcRenderer.invoke('lyrics-apply-candidate', { track, candidate }),
  saveSidecarLrc: (track, lrc) => ipcRenderer.invoke('lyrics-save-lrc', { track, lrc }),
  importLrcFile: (track) => ipcRenderer.invoke('lyrics-import-lrc-file', track),
  batchFetchCovers: () => ipcRenderer.invoke('cover-batch-fetch'),
  onCoverBatchProgress: (cb) => ipcRenderer.on('cover-batch-progress', (_, p) => cb(p)),

  // LX Source Engine
  listLxSources: () => ipcRenderer.invoke('lx-sources-list'),
  importLxSourceFile: () => ipcRenderer.invoke('lx-source-import-file'),
  importLxSourceUrl: (url) => ipcRenderer.invoke('lx-source-import-url', url),
  activateLxSource: (id) => ipcRenderer.invoke('lx-source-activate', id),
  removeLxSource: (id) => ipcRenderer.invoke('lx-source-remove', id),
  searchOnline: (keyword, source, page) => ipcRenderer.invoke('lx-search', { keyword, source, page }),
  getTopList: (listId) => ipcRenderer.invoke('lx-toplist', listId),
  resolveOnlineUrl: (song, quality) => ipcRenderer.invoke('lx-resolve-url', { song, quality }),
  downloadOnlineSong: (song, lrc) => ipcRenderer.invoke('lx-download-song', { song, lrc }),

  // NetEase Cloud Music
  neAuthStatus: () => ipcRenderer.invoke('ne-auth-status'),
  neLogout: () => ipcRenderer.invoke('ne-logout'),
  neLoginWindow: () => ipcRenderer.invoke('ne-login-window'),
  neSearch: (keyword) => ipcRenderer.invoke('ne-search', keyword),
  neTopPlaylists: () => ipcRenderer.invoke('ne-top-playlists'),
  neUserPlaylists: () => ipcRenderer.invoke('ne-user-playlists'),
  nePlaylistTracks: (id) => ipcRenderer.invoke('ne-playlist-tracks', id),
  neResolveUrl: (song) => ipcRenderer.invoke('ne-resolve-url', song),

  // QQ Music
  qqAuthStatus: () => ipcRenderer.invoke('qq-auth-status'),
  qqLogout: () => ipcRenderer.invoke('qq-logout'),
  qqLoginWindow: () => ipcRenderer.invoke('qq-login-window'),
  qqSearch: (keyword) => ipcRenderer.invoke('qq-search', keyword),
  qqToplist: (topId) => ipcRenderer.invoke('qq-toplist', topId),
  qqUserPlaylists: () => ipcRenderer.invoke('qq-user-playlists'),
  qqPlaylistTracks: (id) => ipcRenderer.invoke('qq-playlist-tracks', id),
  qqResolveUrl: (song) => ipcRenderer.invoke('qq-resolve-url', song),

  // Bilibili Music
  biliAuthStatus: () => ipcRenderer.invoke('bili-auth-status'),
  biliLogout: () => ipcRenderer.invoke('bili-logout'),
  biliQrGenerate: () => ipcRenderer.invoke('bili-qr-generate'),
  biliQrPoll: (key) => ipcRenderer.invoke('bili-qr-poll', key),
  biliSearch: (keyword) => ipcRenderer.invoke('bili-search', keyword),
  biliRanking: () => ipcRenderer.invoke('bili-ranking'),
  biliFavFolders: () => ipcRenderer.invoke('bili-fav-folders'),
  biliFavTracks: (mediaId) => ipcRenderer.invoke('bili-fav-tracks', mediaId),
  biliResolveUrl: (song) => ipcRenderer.invoke('bili-resolve-url', song),

  // YouTube Music
  ytmAuthStatus: () => ipcRenderer.invoke('ytm-auth-status'),
  ytmLogout: () => ipcRenderer.invoke('ytm-logout'),
  ytmLoginWindow: () => ipcRenderer.invoke('ytm-login-window'),
  ytmSearch: (keyword) => ipcRenderer.invoke('ytm-search', keyword),
  ytmPlaylistUrl: (url) => ipcRenderer.invoke('ytm-playlist-url', url),
  ytmLiked: () => ipcRenderer.invoke('ytm-liked'),
  ytmResolveUrl: (song) => ipcRenderer.invoke('ytm-resolve-url', song),

  // Download Manager
  listDownloads: () => ipcRenderer.invoke('downloads-list'),
  enqueueDownload: (track) => ipcRenderer.invoke('downloads-enqueue', track),
  removeDownload: (id, deleteFile = false) => ipcRenderer.invoke('downloads-remove', { id, deleteFile }),
  clearDownloads: () => ipcRenderer.invoke('downloads-clear'),
  openDownloadDir: () => ipcRenderer.invoke('downloads-open-dir'),
  pickDownloadDir: () => ipcRenderer.invoke('downloads-pick-dir'),
  onDownloadsUpdated: (cb) => ipcRenderer.on('downloads-updated', (_, d) => cb(d)),

  // Floating Lyrics
  toggleFloatingLyrics: () => ipcRenderer.invoke('floating-lyrics-toggle'),
  sendFloatingLyrics: (data) => ipcRenderer.send('floating-lyrics-update', data),
  sendFloatingControl: (action) => ipcRenderer.send('floating-lyrics-control', action),
  setFloatingIgnoreMouse: (ignore) => ipcRenderer.invoke('floating-lyrics-set-ignore-mouse', ignore),
  getFloatingLock: () => ipcRenderer.invoke('floating-lyrics-get-lock'),
  getFloatingBounds: () => ipcRenderer.invoke('floating-lyrics-get-bounds'),
  setFloatingBounds: (bounds) => ipcRenderer.send('floating-lyrics-set-bounds-sync', bounds),
  saveFloatingBounds: () => ipcRenderer.invoke('floating-lyrics-save-bounds'),
  onFloatingLyricsData: (cb) => ipcRenderer.on('floating-lyrics-data', (_, d) => cb(d)),
  onFloatingSettingsUpdate: (cb) => ipcRenderer.on('floating-settings-update', (_, s) => cb(s)),
  onFloatingLyricsCommand: (cb) => ipcRenderer.on('floating-lyrics-command', (_, a) => cb(a)),
  onFloatingLyricsClosed: (cb) => ipcRenderer.on('floating-lyrics-closed', () => cb()),
  onFloatingLockChanged: (cb) => ipcRenderer.on('floating-lock-changed', (_, locked) => cb(locked)),
  onTrayCommand: (cb) => ipcRenderer.on('tray-command', (_, cmd) => cb(cmd)),
});
