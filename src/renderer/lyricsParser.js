const TIME_TAG_RE = /\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g;

function parseRawLrc(text) {
  if (!text || typeof text !== 'string') return [];
  const lines = [];
  const rawLines = text.split(/\r?\n/);

  for (const raw of rawLines) {
    const matches = [...raw.matchAll(TIME_TAG_RE)];
    // Clean word-level inline timestamps like <00:12.34> or (123,456)
    const content = raw
      .replace(TIME_TAG_RE, '')
      .replace(/<\d{1,3}:\d{2}(?:\.\d{1,3})?>/g, '')
      .trim();

    if (!matches.length) continue;
    if (!content) continue;

    for (const m of matches) {
      const min = parseInt(m[1], 10) || 0;
      const sec = parseInt(m[2], 10) || 0;
      let ms = 0;
      if (m[3]) {
        ms = m[3].length === 1 ? parseInt(m[3], 10) * 100
          : m[3].length === 2 ? parseInt(m[3], 10) * 10
          : parseInt(m[3].slice(0, 3), 10);
      }
      const time = min * 60 + sec + ms / 1000;
      lines.push({ time, text: content, trans: '' });
    }
  }

  lines.sort((a, b) => a.time - b.time);

  // Merge duplicate timestamps if second line looks like translation
  const merged = [];
  for (const item of lines) {
    const prev = merged[merged.length - 1];
    if (prev && Math.abs(prev.time - item.time) < 0.08 && !prev.trans && prev.text !== item.text) {
      prev.trans = item.text;
    } else {
      merged.push(item);
    }
  }
  return merged;
}

export function parseLyrics(lrcText, tlyricText = '') {
  const mainLines = parseRawLrc(lrcText);
  if (!mainLines.length && lrcText && lrcText.trim()) {
    // Plain unsynced lyrics fallback
    return lrcText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((text) => ({ time: -1, text, trans: '' }));
  }

  if (tlyricText && tlyricText.trim()) {
    const transLines = parseRawLrc(tlyricText);
    for (const t of transLines) {
      let best = null;
      let bestDiff = 0.6;
      for (const m of mainLines) {
        const diff = Math.abs(m.time - t.time);
        if (diff < bestDiff) {
          bestDiff = diff;
          best = m;
        }
      }
      if (best && !best.trans && best.text !== t.text) {
        best.trans = t.text;
      }
    }
  }

  return mainLines;
}

export function findActiveLyricIndex(lines, currentTimeSec, offsetMs = 0) {
  if (!lines || !lines.length) return -1;
  if (lines[0].time < 0) return -1; // unsynced
  const t = currentTimeSec + offsetMs / 1000;
  let active = -1;
  for (let i = 0; i < lines.length; i++) {
    if (t >= lines[i].time - 0.12) {
      active = i;
    } else {
      break;
    }
  }
  return active;
}
