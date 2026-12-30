const { app, BrowserWindow, ipcMain, dialog, protocol, shell, screen, net, session, Tray, Menu, nativeImage, globalShortcut, nativeTheme } = require('electron');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
const path = require('path');
const fs = require('fs');
const { Readable } = require('stream');

const { AppStore } = require('./store');
const { LocalLibraryManager } = require('./localLibrary');
const { LyricsService } = require('./lyricsService');
const { LxSourceEngine } = require('./lxEngine');
const { NetEaseService } = require('./neteaseService');
const { QQMusicService } = require('./qqmusicService');
const { BilibiliService } = require('./bilibiliService');
const { YouTubeMusicService } = require('./ytmusicService');
const { DownloadManager } = require('./downloadManager');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'olbyine',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

let mainWindow = null;
let floatingWindow = null;
let tray = null;
let floatingLocked = false;
let isQuitting = false;
let store = null;
let localLib = null;
let lyricsService = null;
let lxEngine = null;
let neteaseService = null;
let qqmusicService = null;
let bilibiliService = null;
let ytmusicService = null;
let downloadManager = null;

function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const map = {
    '.mp3': 'audio/mpeg',
    '.flac': 'audio/flac',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.opus': 'audio/opus',
    '.wma': 'audio/x-ms-wma',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.bmp': 'image/bmp',
  };
  return map[ext] || 'application/octet-stream';
}

function registerMediaProtocol() {
  protocol.handle('olbyine', async (request) => {
    try {
      const urlObj = new URL(request.url);
      if (urlObj.hostname === 'proxy') {
        const targetUrl = urlObj.searchParams.get('url');
        const referer = urlObj.searchParams.get('referer') || '';
        const cookie = urlObj.searchParams.get('cookie') || '';
        if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
          return new Response('Invalid Proxy URL', { status: 400 });
        }
        const headers = {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        };
        if (referer) headers.Referer = referer;
        if (cookie) headers.Cookie = cookie;
        const rangeHeader = request.headers.get('range');
        if (rangeHeader) headers.Range = rangeHeader;

        // Use direct Node fetch for CN CDNs (Bilibili & QQ Music — faster & avoids proxy 403), Electron net.fetch for YT/global
        const isCnDirect = /bilivideo\.|bilibili\.com|hdslb\.com|\.qq\.com|qqmusic|gtimg\.cn/i.test(targetUrl);
        const upstream = isCnDirect
          ? await fetch(targetUrl, { headers })
          : await net.fetch(targetUrl, { headers });

        const respHeaders = new Headers();
        for (const key of ['content-length', 'content-range', 'accept-ranges']) {
          const val = upstream.headers.get(key);
          if (val) respHeaders.set(key, val);
        }
        let ct = (upstream.headers.get('content-type') || '').toLowerCase();
        if (!ct || ct.includes('octet-stream')) {
          ct = targetUrl.includes('.flac') ? 'audio/flac' : targetUrl.includes('.mp3') ? 'audio/mpeg' : targetUrl.includes('webm') ? 'audio/webm' : 'audio/mp4';
        }
        respHeaders.set('Content-Type', ct);
        respHeaders.set('Accept-Ranges', 'bytes');
        respHeaders.set('Access-Control-Allow-Origin', '*');
        return new Response(upstream.body, {
          status: upstream.status,
          headers: respHeaders,
        });
      }

      if (urlObj.hostname !== 'media') {
        return new Response('Not Found', { status: 404 });
      }
      const filePath = urlObj.searchParams.get('path');
      if (!filePath || !fs.existsSync(filePath)) {
        return new Response('File Not Found', { status: 404 });
      }
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) {
        return new Response('Not A File', { status: 400 });
      }
      const total = stat.size;
      const mime = getMimeType(filePath);
      const rangeHeader = request.headers.get('range');

      if (rangeHeader) {
        const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
        if (match) {
          const start = match[1] ? parseInt(match[1], 10) : 0;
          const end = match[2] ? Math.min(parseInt(match[2], 10), total - 1) : total - 1;
          if (start >= total || start > end) {
            return new Response(null, {
              status: 416,
              headers: { 'Content-Range': `bytes */${total}` },
            });
          }
          const chunkSize = end - start + 1;
          const stream = fs.createReadStream(filePath, { start, end });
          return new Response(Readable.toWeb(stream), {
            status: 206,
            headers: {
              'Content-Type': mime,
              'Content-Length': String(chunkSize),
              'Content-Range': `bytes ${start}-${end}/${total}`,
              'Accept-Ranges': 'bytes',
              'Access-Control-Allow-Origin': '*',
            },
          });
        }
      }

      const stream = fs.createReadStream(filePath);
      return new Response(Readable.toWeb(stream), {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Content-Length': String(total),
          'Accept-Ranges': 'bytes',
          'Access-Control-Allow-Origin': '*',
        },
      });
    } catch (err) {
      return new Response(`Error: ${err.message}`, { status: 500 });
    }
  });
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 980,
    minHeight: 660,
    title: 'Iris Music',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#0e0f14',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('maximize', () => {
    mainWindow.webContents.send('window-maximized-changed', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow.webContents.send('window-maximized-changed', false);
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    if (floatingWindow && !floatingWindow.isDestroyed()) {
      floatingWindow.close();
    }
  });
}

function createFloatingLyricsWindow() {
  if (floatingWindow && !floatingWindow.isDestroyed()) {
    floatingWindow.show();
    return;
  }
  const s = store.getSettings();
  const width = Math.max(300, Math.min(900, Number(s.floatingWidth) || 440));
  const height = Math.max(260, Math.min(900, Number(s.floatingHeight) || 480));

  const winOpts = {
    width,
    height,
    minWidth: 300,
    minHeight: 260,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    title: '',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  };

  // Restore saved position if still visible on any connected display
  if (Number.isFinite(s.floatingX) && Number.isFinite(s.floatingY)) {
    const displays = screen.getAllDisplays();
    const visible = displays.some((d) => {
      const b = d.workArea;
      return s.floatingX >= b.x - width + 60 && s.floatingX <= b.x + b.width - 60 &&
             s.floatingY >= b.y - 20 && s.floatingY <= b.y + b.height - 60;
    });
    if (visible) {
      winOpts.x = Math.round(s.floatingX);
      winOpts.y = Math.round(s.floatingY);
    }
  }

  floatingWindow = new BrowserWindow(winOpts);

  let moveSaveTimer = null;
  const saveFloatingBounds = () => {
    if (!floatingWindow || floatingWindow.isDestroyed()) return;
    const b = floatingWindow.getBounds();
    store.updateSettings({
      floatingX: b.x,
      floatingY: b.y,
      floatingWidth: b.width,
      floatingHeight: b.height,
    });
  };
  floatingWindow.on('moved', () => {
    clearTimeout(moveSaveTimer);
    moveSaveTimer = setTimeout(saveFloatingBounds, 250);
  });
  floatingWindow.on('resized', () => {
    clearTimeout(moveSaveTimer);
    moveSaveTimer = setTimeout(saveFloatingBounds, 250);
  });
  floatingWindow.on('close', saveFloatingBounds);

  floatingWindow.loadFile(path.join(__dirname, '..', 'renderer', 'floating-lyrics.html'));
  floatingWindow.webContents.once('did-finish-load', () => {
    if (floatingWindow && !floatingWindow.isDestroyed()) {
      floatingWindow.webContents.send('floating-settings-update', store.getSettings());
      floatingWindow.webContents.send('floating-lock-changed', floatingLocked);
      floatingWindow.setIgnoreMouseEvents(floatingLocked, { forward: true });
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('floating-lyrics-command', 'sync');
    }
    updateTrayMenu();
  });
  floatingWindow.on('closed', () => {
    floatingWindow = null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('floating-lyrics-closed');
    }
    updateTrayMenu();
  });
}

function setFloatingLock(locked) {
  floatingLocked = !!locked;
  if (floatingWindow && !floatingWindow.isDestroyed()) {
    floatingWindow.setIgnoreMouseEvents(floatingLocked, { forward: true });
    floatingWindow.webContents.send('floating-lock-changed', floatingLocked);
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('tray-command', { type: 'lock-changed', locked: floatingLocked });
  }
  updateTrayMenu();
  return floatingLocked;
}

function updateTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  const en = store && store.getSettings().language === 'en';
  const menu = Menu.buildFromTemplate([
    {
      label: en ? 'Show Iris Music' : '显示 Iris Music 主窗口',
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    { type: 'separator' },
    {
      label: en ? 'Play / Pause' : '播放 / 暂停',
      click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.send('tray-command', { type: 'toggle' }),
    },
    {
      label: en ? 'Previous Track' : '上一首',
      click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.send('tray-command', { type: 'prev' }),
    },
    {
      label: en ? 'Next Track' : '下一首',
      click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.send('tray-command', { type: 'next' }),
    },
    { type: 'separator' },
    {
      label: en
        ? (floatingWindow ? 'Hide Desktop Lyrics' : 'Show Desktop Lyrics')
        : (floatingWindow ? '关闭桌面歌词' : '打开桌面歌词'),
      click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.send('tray-command', { type: 'toggle-lyrics' }),
    },
    {
      label: en
        ? (floatingLocked ? '🔓 Unlock Lyrics Click-Through' : '🔒 Lock Lyrics (Click-Through)')
        : (floatingLocked ? '🔓 解锁桌面歌词鼠标穿透' : '🔒 锁定桌面歌词（鼠标穿透）'),
      click: () => setFloatingLock(!floatingLocked),
    },
    { type: 'separator' },
    {
      label: en ? 'Quit Iris Music' : '退出 Iris Music',
      click: () => {
        isQuitting = true;
        if (floatingWindow && !floatingWindow.isDestroyed()) floatingWindow.close();
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  const iconPath = path.join(__dirname, '..', 'assets', 'icon.png');
  let img = nativeImage.createFromPath(iconPath);
  if (!img.isEmpty()) img = img.resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setToolTip('Iris Music');
  tray.on('click', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isVisible() && !mainWindow.isMinimized()) {
        mainWindow.focus();
      } else {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
    }
  });
  updateTrayMenu();
}

function registerGlobalMediaKeys() {
  try {
    globalShortcut.register('MediaPlayPause', () => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('tray-command', { type: 'toggle' });
    });
    globalShortcut.register('MediaNextTrack', () => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('tray-command', { type: 'next' });
    });
    globalShortcut.register('MediaPreviousTrack', () => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('tray-command', { type: 'prev' });
    });
  } catch (_) {}
}

function setupIpc() {
  // Window controls
  ipcMain.handle('win-minimize', () => mainWindow && mainWindow.minimize());
  ipcMain.handle('win-maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.handle('win-close', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.hide();
    }
  });

  // Settings & playback state
  ipcMain.handle('settings-get', () => store.getSettings());
  ipcMain.handle('settings-update', (_, patch) => {
    const next = store.updateSettings(patch);
    if (patch && patch.theme !== undefined) {
      nativeTheme.themeSource = next.theme === 'light' ? 'light' : 'dark';
    }
    if (patch && patch.language !== undefined) updateTrayMenu();
    if (floatingWindow && !floatingWindow.isDestroyed()) {
      if (patch && (patch.floatingWidth !== undefined || patch.floatingHeight !== undefined)) {
        const cur = floatingWindow.getBounds();
        const w = Math.max(240, Math.min(1600, Math.round(Number(next.floatingWidth) || cur.width)));
        const h = Math.max(180, Math.min(1200, Math.round(Number(next.floatingHeight) || cur.height)));
        floatingWindow.setResizable(true);
        floatingWindow.setBounds({ x: cur.x, y: cur.y, width: w, height: h });
        floatingWindow.setResizable(false);
      }
      floatingWindow.webContents.send('floating-settings-update', next);
    }
    return next;
  });
  ipcMain.handle('playback-state-get', () => store.getPlaybackState());
  ipcMain.handle('playback-state-save', (_, state) => {
    store.savePlaybackState(state);
    return true;
  });

  // Pick custom background image
  ipcMain.handle('pick-background-image', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择自定义背景图片',
      properties: ['openFile'],
      filters: [{ name: '图片文件', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'] }],
    });
    if (res.canceled || !res.filePaths.length) return { canceled: true };
    const srcPath = res.filePaths[0];
    // Copy into app data dir so it remains valid even if original moves
    const ext = path.extname(srcPath) || '.jpg';
    const destPath = path.join(store.dir, `custom-bg-${Date.now()}${ext}`);
    fs.copyFileSync(srcPath, destPath);
    // Clean old custom-bg files
    try {
      for (const f of fs.readdirSync(store.dir)) {
        if (f.startsWith('custom-bg-') && path.join(store.dir, f) !== destPath) {
          fs.unlinkSync(path.join(store.dir, f));
        }
      }
    } catch (_) {}
    store.updateSettings({ backgroundImage: destPath });
    return { canceled: false, path: destPath };
  });

  // Local music library
  ipcMain.handle('library-get', () => {
    const lib = store.getLibrary();
    // Auto-heal any legacy mojibake strings already stored in library.json
    const { fixMojibake } = require('./localLibrary');
    let changed = false;
    for (const t of lib.tracks || []) {
      const nt = fixMojibake(t.title);
      const na = fixMojibake(t.artist);
      const nal = fixMojibake(t.album);
      if (nt && nt !== t.title) { t.title = nt; changed = true; }
      if (na && na !== t.artist) { t.artist = na; changed = true; }
      if (nal && nal !== t.album) { t.album = nal; changed = true; }
    }
    if (changed) store.saveLibrary(lib);
    return lib;
  });
  ipcMain.handle('library-add-folder', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择本地音乐文件夹',
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths.length) return { canceled: true };
    const lib = await localLib.addFolder(res.filePaths[0], (progress) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('library-scan-progress', progress);
      }
    });
    return { canceled: false, library: lib };
  });
  ipcMain.handle('library-add-files', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择本地音频文件',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '音频文件', extensions: ['mp3', 'flac', 'wav', 'ogg', 'm4a', 'aac', 'opus', 'wma', 'alac'] }],
    });
    if (res.canceled || !res.filePaths.length) return { canceled: true };
    const result = await localLib.addSingleFiles(res.filePaths, (progress) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('library-scan-progress', progress);
      }
    });
    return { canceled: false, library: store.getLibrary(), addedCount: result.addedCount };
  });
  ipcMain.handle('library-remove-folder', async (_, folderPath) => {
    return localLib.removeFolder(folderPath);
  });
  ipcMain.handle('library-rescan', async () => {
    return localLib.scanAllFolders((progress) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('library-scan-progress', progress);
      }
    });
  });
  ipcMain.handle('library-update-track', (_, { trackId, patch }) => {
    return localLib.updateTrackMetadataLocal(trackId, patch);
  });
  ipcMain.handle('library-remove-track', (_, trackId) => {
    const lib = store.getLibrary();
    lib.tracks = (lib.tracks || []).filter((t) => t.id !== trackId);
    store.saveLibrary(lib);
    return lib;
  });
  ipcMain.handle('reveal-in-explorer', (_, filePath) => {
    if (filePath && fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
    }
  });

  // Playlists & Favorites
  ipcMain.handle('playlists-get', () => store.getPlaylists());
  ipcMain.handle('playlists-save', (_, playlists) => {
    store.savePlaylists(playlists);
    return playlists;
  });

  // Lyrics: local + online auto match + manual search + save .lrc
  ipcMain.handle('lyrics-get', async (_, track) => {
    let result = { lrc: '', tlyric: '', romalrc: '', source: '', cover: '', coverPath: '' };
    // 1. Try local sidecar / embedded / cached online
    if (track.source === 'local') {
      const localRes = localLib.readLocalLyric(track);
      if (localRes && localRes.lrc) {
        result = { ...result, ...localRes };
      }
    }
    // 2. If online NetEase song, fetch directly
    if (!result.lrc && track.source === 'online' && track.lxSource === 'wy' && track.songmid) {
      try {
        const { fetchNeteaseLyric } = require('./lyricsService');
        const res = await fetchNeteaseLyric(track.songmid);
        if (res && res.lrc) result = { ...result, ...res, source: 'online:netease' };
      } catch (_) {}
    }
    // 3. Auto online search
    if (!result.lrc && store.getSettings().lyricAutoFetch !== false) {
      const matched = await lyricsService.autoMatchLyric(track);
      if (matched && matched.lrc && store.getSettings().lyricAutoSaveLrc && track.source === 'local') {
        lyricsService.saveSidecarLrc(track, matched.lrc);
      }
      if (matched) result = { ...result, ...matched };
    }
    // 4. Sync online cover art if local track has no cover yet
    if (track.source === 'local' && !track.coverPath) {
      try {
        const savedCover = await lyricsService.fetchOnlineCoverForTrack(track, result.cover || '');
        if (savedCover) {
          localLib.updateTrackMetadataLocal(track.id, { coverPath: savedCover });
          result.coverPath = savedCover;
        }
      } catch (_) {}
    }
    return result;
  });

  ipcMain.handle('lyrics-search-candidates', async (_, { query, title, artist }) => {
    return lyricsService.searchCandidates(query, title, artist);
  });

  ipcMain.handle('lyrics-apply-candidate', async (_, { track, candidate }) => {
    const res = await lyricsService.fetchLyricByCandidate(candidate);
    if (res && res.lrc && track && track.id) {
      lyricsService.cacheOnlineLyric(track.id, res);
    }
    if (track && track.source === 'local' && candidate && candidate.cover) {
      try {
        const savedCover = await lyricsService.fetchOnlineCoverForTrack(track, candidate.cover);
        if (savedCover) {
          localLib.updateTrackMetadataLocal(track.id, { coverPath: savedCover });
          res.coverPath = savedCover;
        }
      } catch (_) {}
    }
    return res;
  });

  // Batch fetch missing covers & auto-fix swapped title/artist for all local tracks
  ipcMain.handle('cover-batch-fetch', async () => {
    const lib = store.getLibrary();
    const missing = (lib.tracks || []).filter((t) => t.source === 'local' && (!t.coverPath || !fs.existsSync(t.coverPath)));
    let updated = 0;
    let swappedCount = 0;
    const total = missing.length;
    const concurrency = 4;
    let cursor = 0;

    async function worker() {
      while (cursor < total) {
        const idx = cursor++;
        const track = missing[idx];
        try {
          const res = await lyricsService.fetchOnlineCoverAndMetaForTrack(track);
          if (res.swapped && res.title && res.artist) {
            track.title = res.title;
            track.artist = res.artist;
            swappedCount++;
          }
          if (res.album) track.album = res.album;
          if (res.coverPath) {
            track.coverPath = res.coverPath;
            updated++;
          }
        } catch (_) {}
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('cover-batch-progress', {
            current: Math.min(cursor, total),
            total,
            updated,
            swappedCount,
            title: track.title,
          });
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()));
    if (updated > 0 || swappedCount > 0) store.saveLibrary(lib);
    return { ok: true, total, updated, swappedCount, library: store.getLibrary() };
  });

  ipcMain.handle('lyrics-save-lrc', async (_, { track, lrc }) => {
    return lyricsService.saveSidecarLrc(track, lrc);
  });

  ipcMain.handle('lyrics-import-lrc-file', async (_, track) => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '导入本地 LRC 歌词文件',
      properties: ['openFile'],
      filters: [{ name: '歌词文件', extensions: ['lrc', 'txt'] }],
    });
    if (res.canceled || !res.filePaths.length) return { canceled: true };
    const text = fs.readFileSync(res.filePaths[0], 'utf8');
    if (track && track.id) {
      lyricsService.cacheOnlineLyric(track.id, { lrc: text, tlyric: '', source: 'manual' });
    }
    return { canceled: false, lrc: text, tlyric: '', source: 'manual' };
  });

  // LX Source Engine
  ipcMain.handle('lx-sources-list', () => lxEngine.listSources());
  ipcMain.handle('lx-source-import-file', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '导入洛雪自定义音源脚本 (.js)',
      properties: ['openFile'],
      filters: [{ name: 'JavaScript 音源脚本', extensions: ['js'] }],
    });
    if (res.canceled || !res.filePaths.length) return { canceled: true };
    try {
      const result = await lxEngine.importFromFile(res.filePaths[0]);
      return { canceled: false, ...result, sources: lxEngine.listSources() };
    } catch (err) {
      return { canceled: false, ok: false, error: err.message };
    }
  });
  ipcMain.handle('lx-source-import-url', async (_, url) => {
    try {
      const result = await lxEngine.importFromUrl(url);
      return { ...result, sources: lxEngine.listSources() };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('lx-source-activate', async (_, id) => {
    const res = await lxEngine.activateSource(id);
    return { ...res, sources: lxEngine.listSources() };
  });
  ipcMain.handle('lx-source-remove', (_, id) => {
    lxEngine.removeSource(id);
    return lxEngine.listSources();
  });
  ipcMain.handle('lx-search', async (_, { keyword, source, page }) => {
    try {
      const songs = await lxEngine.searchOnline(keyword, source || 'wy', page || 1);
      return { ok: true, songs };
    } catch (err) {
      return { ok: false, songs: [], error: err.message };
    }
  });
  ipcMain.handle('lx-toplist', async (_, listId) => {
    try {
      const songs = await lxEngine.getNeteaseTopList(listId || '3778678');
      return { ok: true, songs };
    } catch (err) {
      return { ok: false, songs: [], error: err.message };
    }
  });
  ipcMain.handle('lx-resolve-url', async (_, { song, quality }) => {
    return lxEngine.resolveMusicUrl(song, quality || store.getSettings().quality || 'flac');
  });
  ipcMain.handle('lx-download-song', async (_, { song, lrc }) => {
    const resolved = await lxEngine.resolveMusicUrl(song, store.getSettings().quality || 'flac');
    if (!resolved.ok || !resolved.url) return resolved;
    const downloadDir = store.getSettings().downloadDir || path.join(app.getPath('downloads'), 'IrisMusic');
    fs.mkdirSync(downloadDir, { recursive: true });
    const safeName = `${song.artist} - ${song.title}`.replace(/[\\/:*?"<>|]/g, '_');
    const ext = resolved.quality && resolved.quality.includes('flac') ? '.flac' : '.mp3';
    const dest = path.join(downloadDir, `${safeName}${ext}`);
    try {
      const resp = await fetch(resolved.url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const buf = Buffer.from(await resp.arrayBuffer());
      fs.writeFileSync(dest, buf);
      if (lrc && lrc.trim()) {
        fs.writeFileSync(path.join(downloadDir, `${safeName}.lrc`), lrc, 'utf8');
      }
      return { ok: true, path: dest, quality: resolved.quality };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // ========================================================================
  // NetEase Cloud Music IPC (Guest + Account Login)
  // ========================================================================
  ipcMain.handle('ne-auth-status', () => neteaseService.getAuthStatus());
  ipcMain.handle('ne-logout', async () => {
    try { await session.fromPartition('persist:netease').clearStorageData(); } catch (_) {}
    return neteaseService.logout();
  });
  ipcMain.handle('ne-login-window', async () => {
    return new Promise((resolve) => {
      const loginWin = new BrowserWindow({
        width: 980,
        height: 680,
        parent: mainWindow,
        title: '登录网易云音乐（登录成功后关闭此窗口即可同步）',
        icon: path.join(__dirname, '..', 'assets', 'icon.png'),
        webPreferences: { partition: 'persist:netease' },
      });
      loginWin.loadURL('https://music.163.com/');
      loginWin.on('closed', async () => {
        try {
          const cookies = await session.fromPartition('persist:netease').cookies.get({ domain: 'music.163.com' });
          const cookieStr = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
          const res = await neteaseService.setCookieAndVerify(cookieStr);
          resolve(res);
        } catch (err) {
          resolve({ ok: false, error: err.message });
        }
      });
    });
  });
  ipcMain.handle('ne-search', async (_, keyword) => {
    try { return { ok: true, songs: await neteaseService.search(keyword) }; }
    catch (err) { return { ok: false, songs: [], error: err.message }; }
  });
  ipcMain.handle('ne-top-playlists', async () => {
    try { return { ok: true, playlists: await neteaseService.getTopPlaylists() }; }
    catch (err) { return { ok: false, playlists: [], error: err.message }; }
  });
  ipcMain.handle('ne-user-playlists', async () => {
    try { return { ok: true, playlists: await neteaseService.getUserPlaylists() }; }
    catch (err) { return { ok: false, playlists: [], error: err.message }; }
  });
  ipcMain.handle('ne-playlist-tracks', async (_, id) => {
    try { return { ok: true, songs: await neteaseService.getPlaylistTracks(id) }; }
    catch (err) { return { ok: false, songs: [], error: err.message }; }
  });
  ipcMain.handle('ne-resolve-url', async (_, song) => {
    return neteaseService.resolvePlayUrl(song, lxEngine, store.getSettings().quality || 'flac');
  });

  // ========================================================================
  // QQ Music IPC (Guest + Official QQ / WeChat Account Login + VIP FLAC)
  // ========================================================================
  ipcMain.handle('qq-auth-status', () => qqmusicService.getAuthStatus());
  ipcMain.handle('qq-logout', async () => {
    try { await session.fromPartition('persist:qqmusic').clearStorageData(); } catch (_) {}
    return qqmusicService.logout();
  });
  ipcMain.handle('qq-login-window', async () => {
    return new Promise((resolve) => {
      const loginWin = new BrowserWindow({
        width: 1020,
        height: 700,
        parent: mainWindow,
        title: '登录 QQ 音乐（支持 QQ / 微信扫码，登录成功后关闭此窗口即可同步）',
        icon: path.join(__dirname, '..', 'assets', 'icon.png'),
        webPreferences: { partition: 'persist:qqmusic' },
      });
      loginWin.loadURL('https://y.qq.com/');
      loginWin.on('closed', async () => {
        try {
          const cookies = await session.fromPartition('persist:qqmusic').cookies.get({ domain: 'qq.com' });
          const cookieStr = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
          const res = await qqmusicService.setCookieAndVerify(cookieStr);
          resolve(res);
        } catch (err) {
          resolve({ ok: false, error: err.message });
        }
      });
    });
  });
  ipcMain.handle('qq-search', async (_, keyword) => {
    try { return { ok: true, songs: await qqmusicService.search(keyword) }; }
    catch (err) { return { ok: false, songs: [], error: err.message }; }
  });
  ipcMain.handle('qq-toplist', async (_, topId) => {
    try { return { ok: true, songs: await qqmusicService.getTopList(topId || 26) }; }
    catch (err) { return { ok: false, songs: [], error: err.message }; }
  });
  ipcMain.handle('qq-user-playlists', async () => {
    try { return { ok: true, playlists: await qqmusicService.getUserPlaylists() }; }
    catch (err) { return { ok: false, playlists: [], error: err.message }; }
  });
  ipcMain.handle('qq-playlist-tracks', async (_, id) => {
    try { return { ok: true, songs: await qqmusicService.getPlaylistTracks(id) }; }
    catch (err) { return { ok: false, songs: [], error: err.message }; }
  });
  ipcMain.handle('qq-resolve-url', async (_, song) => {
    return qqmusicService.resolvePlayUrl(song, lxEngine, store.getSettings().quality || 'flac');
  });

  // ========================================================================
  // Bilibili Music IPC (Guest + Official QR Code Login)
  // ========================================================================
  ipcMain.handle('bili-auth-status', () => bilibiliService.getAuthStatus());
  ipcMain.handle('bili-logout', () => bilibiliService.logout());
  ipcMain.handle('bili-qr-generate', () => bilibiliService.generateQrCode());
  ipcMain.handle('bili-qr-poll', (_, key) => bilibiliService.pollQrCode(key));
  ipcMain.handle('bili-search', async (_, keyword) => {
    try { return { ok: true, songs: await bilibiliService.search(keyword) }; }
    catch (err) { return { ok: false, songs: [], error: err.message }; }
  });
  ipcMain.handle('bili-ranking', async () => {
    try { return { ok: true, songs: await bilibiliService.getMusicRanking() }; }
    catch (err) { return { ok: false, songs: [], error: err.message }; }
  });
  ipcMain.handle('bili-fav-folders', async () => {
    try { return { ok: true, folders: await bilibiliService.getUserFavFolders() }; }
    catch (err) { return { ok: false, folders: [], error: err.message }; }
  });
  ipcMain.handle('bili-fav-tracks', async (_, mediaId) => {
    try { return { ok: true, songs: await bilibiliService.getFavFolderTracks(mediaId) }; }
    catch (err) { return { ok: false, songs: [], error: err.message }; }
  });
  ipcMain.handle('bili-resolve-url', async (_, song) => {
    return bilibiliService.resolveAudioUrl(song);
  });

  // ========================================================================
  // YouTube Music IPC (Guest + Account Login via Electron Session)
  // ========================================================================
  ipcMain.handle('ytm-auth-status', () => ytmusicService.getAuthStatus());
  ipcMain.handle('ytm-logout', async () => {
    try { await session.fromPartition('persist:ytmusic').clearStorageData(); } catch (_) {}
    return ytmusicService.logout();
  });
  ipcMain.handle('ytm-login-window', async () => {
    return new Promise((resolve) => {
      const loginWin = new BrowserWindow({
        width: 1020,
        height: 700,
        parent: mainWindow,
        title: '登录 YouTube Music（登录 Google 账号后关闭此窗口即可同步）',
        icon: path.join(__dirname, '..', 'assets', 'icon.png'),
        webPreferences: { partition: 'persist:ytmusic' },
      });
      loginWin.loadURL('https://music.youtube.com');
      loginWin.on('closed', async () => {
        try {
          const cookies = await session.fromPartition('persist:ytmusic').cookies.get({});
          const ytCookies = cookies.filter((c) => /youtube\.com|google\.com/i.test(c.domain || ''));
          const res = ytmusicService.saveNetscapeCookies(ytCookies);
          resolve(res);
        } catch (err) {
          resolve({ ok: false, error: err.message });
        }
      });
    });
  });
  ipcMain.handle('ytm-search', async (_, keyword) => {
    try { return { ok: true, songs: await ytmusicService.search(keyword) }; }
    catch (err) { return { ok: false, songs: [], error: err.message }; }
  });
  ipcMain.handle('ytm-playlist-url', async (_, url) => {
    try { return { ok: true, ...(await ytmusicService.fetchPlaylistByUrl(url)) }; }
    catch (err) { return { ok: false, tracks: [], error: err.message }; }
  });
  ipcMain.handle('ytm-liked', async () => {
    try { return { ok: true, ...(await ytmusicService.getLikedMusic()) }; }
    catch (err) { return { ok: false, tracks: [], error: err.message }; }
  });
  ipcMain.handle('ytm-resolve-url', async (_, song) => {
    return ytmusicService.resolveAudioUrl(song);
  });

  // ========================================================================
  // Unified Download Manager IPC
  // ========================================================================
  ipcMain.handle('downloads-list', () => ({
    tasks: downloadManager.listTasks(),
    dir: downloadManager.getDownloadDir(),
  }));
  ipcMain.handle('downloads-enqueue', (_, track) => downloadManager.enqueue(track));
  ipcMain.handle('downloads-remove', (_, { id, deleteFile }) => downloadManager.removeTask(id, !!deleteFile));
  ipcMain.handle('downloads-clear', () => downloadManager.clearCompleted());
  ipcMain.handle('downloads-open-dir', () => {
    shell.openPath(downloadManager.getDownloadDir());
  });
  ipcMain.handle('downloads-pick-dir', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择音乐下载保存文件夹',
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths.length) return { canceled: true };
    store.updateSettings({ downloadDir: res.filePaths[0] });
    return { canceled: false, dir: res.filePaths[0] };
  });

  // Floating desktop lyrics window
  ipcMain.handle('floating-lyrics-toggle', () => {
    if (floatingWindow && !floatingWindow.isDestroyed()) {
      floatingWindow.close();
      return false;
    }
    createFloatingLyricsWindow();
    return true;
  });
  ipcMain.on('floating-lyrics-update', (_, data) => {
    if (floatingWindow && !floatingWindow.isDestroyed()) {
      floatingWindow.webContents.send('floating-lyrics-data', data);
    }
  });
  ipcMain.on('floating-lyrics-control', (_, action) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('floating-lyrics-command', action);
    }
  });
  ipcMain.handle('floating-lyrics-set-ignore-mouse', (_, ignore) => {
    return setFloatingLock(!!ignore);
  });
  ipcMain.handle('floating-lyrics-get-lock', () => floatingLocked);
  ipcMain.handle('floating-lyrics-get-bounds', () => {
    if (floatingWindow && !floatingWindow.isDestroyed()) {
      return floatingWindow.getBounds();
    }
    return null;
  });
  ipcMain.on('floating-lyrics-set-bounds-sync', (_, bounds) => {
    if (floatingWindow && !floatingWindow.isDestroyed() && bounds) {
      const next = {
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.max(240, Math.min(1600, Math.round(bounds.width))),
        height: Math.max(180, Math.min(1200, Math.round(bounds.height))),
      };
      floatingWindow.setResizable(true);
      floatingWindow.setBounds(next);
      floatingWindow.setResizable(false);
    }
  });
  ipcMain.handle('floating-lyrics-save-bounds', () => {
    if (floatingWindow && !floatingWindow.isDestroyed()) {
      const b = floatingWindow.getBounds();
      store.updateSettings({
        floatingWidth: b.width,
        floatingHeight: b.height,
        floatingX: b.x,
        floatingY: b.y,
      });
    }
  });
}

app.whenReady().then(() => {
  store = new AppStore(app.getPath('userData'));
  nativeTheme.themeSource = store.getSettings().theme === 'light' ? 'light' : 'dark';
  localLib = new LocalLibraryManager(store);
  lyricsService = new LyricsService(store);
  lxEngine = new LxSourceEngine(store);
  neteaseService = new NetEaseService(store);
  qqmusicService = new QQMusicService(store);
  bilibiliService = new BilibiliService(store);
  ytmusicService = new YouTubeMusicService(store);
  downloadManager = new DownloadManager(
    store,
    {
      localLib,
      lyricsService,
      lxEngine,
      neteaseService,
      qqmusicService,
      bilibiliService,
      ytmusicService,
      defaultDir: path.join(app.getPath('downloads'), 'IrisMusic'),
    },
    (tasks) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('downloads-updated', {
          tasks,
          library: store.getLibrary(),
        });
      }
    }
  );

  registerMediaProtocol();
  setupIpc();
  createMainWindow();
  createTray();
  registerGlobalMediaKeys();

  if (mainWindow) {
    mainWindow.on('close', (e) => {
      if (!isQuitting) {
        e.preventDefault();
        mainWindow.hide();
      }
    });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    else if (mainWindow) { mainWindow.show(); mainWindow.focus(); }
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && isQuitting) app.quit();
});
