export const EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

export const EQ_PRESETS = {
  flat: { name: '原声 (Flat)', bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  pop: { name: '流行 (Pop)', bands: [-1, 2, 4, 4, 1, -1, -1, 1, 2, 3] },
  rock: { name: '摇滚 (Rock)', bands: [4, 3, 2, 0, -1, 0, 2, 3, 4, 4] },
  vocal: { name: '人声 (Vocal)', bands: [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1] },
  bass: { name: '重低音 (Bass)', bands: [6, 5, 4, 2, 0, 0, 0, 0, 1, 1] },
  classical: { name: '古典 (Classical)', bands: [3, 2, 1, 0, 0, 0, 1, 2, 3, 4] },
  electronic: { name: '电音 (EDM)', bands: [5, 4, 1, 0, -2, 1, 2, 4, 5, 5] },
};

export class AudioEngine {
  constructor(audioElement) {
    this.audio = audioElement;
    this.ctx = null;
    this.source = null;
    this.preampNode = null;
    this.filters = [];
    this.analyser = null;
    this.dataArray = null;
    this.timeDataArray = null;
    this.peaks = new Array(48).fill(0);
    this.phase = 0;
    this.bassAvg = 0.15;
    this.beatPulse = 0;
    this.shockwaves = [];
    this.meteors = [];
    this.noteParticles = [];
    this.tetrisPieces = [];
    this.tetrisLastStep = 0;
    this.fireworks = {
      rockets: [],
      bursts: [],
      lastLaunch: 0,
      lastClimax: 0,
    };
    this.solarPlanets = [
      { name: 'Mercury', orbit: 0.16, size: 0.017, speed: 0.0175, angle: 0.6, spin: 0, spinSpeed: 0.004, trailColor: '214,211,209', rimColor: null },
      { name: 'Venus',   orbit: 0.24, size: 0.026, speed: 0.0128, angle: 2.1, spin: 0, spinSpeed: -0.002, trailColor: '253,230,138', rimColor: 'rgba(253,224,130,0.45)' },
      { name: 'Earth',   orbit: 0.33, size: 0.029, speed: 0.0096, angle: 3.7, spin: 0, spinSpeed: 0.012, moonAngle: 0, trailColor: '96,165,250', rimColor: 'rgba(56,189,248,0.62)' },
      { name: 'Mars',    orbit: 0.42, size: 0.023, speed: 0.0074, angle: 5.1, spin: 0, spinSpeed: 0.011, trailColor: '251,146,60', rimColor: 'rgba(251,146,60,0.38)' },
      { name: 'Jupiter', orbit: 0.56, size: 0.062, speed: 0.0046, angle: 1.2, spin: 0, spinSpeed: 0.018, trailColor: '245,208,169', rimColor: 'rgba(245,200,150,0.28)' },
      { name: 'Saturn',  orbit: 0.72, size: 0.052, speed: 0.0033, angle: 4.3, spin: 0, spinSpeed: 0.016, trailColor: '254,240,138', rimColor: 'rgba(254,240,138,0.28)' },
      { name: 'Uranus',  orbit: 0.85, size: 0.036, speed: 0.0023, angle: 2.8, spin: 0, spinSpeed: -0.013, trailColor: '103,232,249', rimColor: 'rgba(103,232,249,0.48)' },
      { name: 'Neptune', orbit: 0.97, size: 0.034, speed: 0.0017, angle: 0.2, spin: 0, spinSpeed: 0.014, trailColor: '96,165,250', rimColor: 'rgba(59,130,246,0.52)' },
    ];
    this.planetTextures = null;
    this.solarBgCanvas = null;
    this.solarBgSize = { w: 0, h: 0 };
    this.halley = {
      trackId: null,
      introDone: false,
      outroDone: false,
      active: false,
      t: 0,
      dir: 1,
      dust: [],
    };
    this.solarStars = Array.from({ length: 110 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: 0.6 + Math.random() * 1.4,
      twinkle: Math.random() * Math.PI * 2,
      alpha: 0.25 + Math.random() * 0.65,
    }));
    this.ocean = null;
    this.racer = {
      scroll: 0,
      carLane: 0, // -1 left, 0 center, 1 right (smoothly interpolated)
      targetLane: 0,
      notes: [],
      trees: [],
      sparks: [],
    };
    this.eqEnabled = false;
    this.bands = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    this.preamp = 0;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    this.ctx = new AudioCtx();
    this.source = this.ctx.createMediaElementSource(this.audio);
    this.preampNode = this.ctx.createGain();

    this.filters = EQ_FREQUENCIES.map((freq, idx) => {
      const f = this.ctx.createBiquadFilter();
      f.type = idx === 0 ? 'lowshelf' : idx === EQ_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking';
      f.frequency.value = freq;
      f.Q.value = 1.2;
      f.gain.value = 0;
      return f;
    });

    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.68;
    this.dataArray = new Uint8Array(this.analyser.frequencyBinCount);
    this.timeDataArray = new Uint8Array(this.analyser.fftSize);

    // Connect chain: source -> preamp -> filters... -> analyser -> destination
    this.source.connect(this.preampNode);
    let node = this.preampNode;
    for (const filter of this.filters) {
      node.connect(filter);
      node = filter;
    }
    node.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);

    this.applyEq(this.eqEnabled, this.bands, this.preamp);
  }

  applyEq(enabled, bands, preamp = 0) {
    this.eqEnabled = !!enabled;
    if (Array.isArray(bands) && bands.length === 10) this.bands = [...bands];
    this.preamp = Number(preamp) || 0;
    if (!this.ctx || !this.filters.length) return;

    const gainLinear = this.eqEnabled ? Math.pow(10, this.preamp / 20) : 1;
    this.preampNode.gain.setTargetAtTime(gainLinear, this.ctx.currentTime, 0.02);
    this.filters.forEach((f, i) => {
      const val = this.eqEnabled ? Number(this.bands[i]) || 0 : 0;
      f.gain.setTargetAtTime(val, this.ctx.currentTime, 0.02);
    });
  }

  drawSpectrum(canvas, isPlaying, mode = 'cover') {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const bars = 42;
    const gap = 4;
    const barW = (w - gap * (bars - 1)) / bars;
    const now = performance.now() * 0.001;

    const tetrisColors = ['#38e8ff', '#fbbf24', '#a78bfa', '#4cff88', '#ff5c77', '#60a5fa', '#fb923c'];

    // LED Dot-Matrix Spectrum with Peak-Hold Dots for Tetris / Racer / Fireworks
    if (mode === 'tetris' || mode === 'racer' || mode === 'fireworks') {
      const cols = 42;
      const rows = 8;
      if (!this.dotPeaks || this.dotPeaks.length !== cols) {
        this.dotPeaks = new Array(cols).fill(0);
      }
      const padX = 4;
      const padY = 3;
      const stepX = (w - padX * 2) / (cols - 1);
      const stepY = (h - padY * 2) / (rows - 1);
      const dotR = Math.min(2.15, Math.min(stepX, stepY) * 0.36);

      if (this.analyser && this.dataArray && isPlaying) {
        this.analyser.getByteFrequencyData(this.dataArray);
      }

      const getDotColor = (col, rowRatio, alpha) => {
        if (mode === 'tetris') {
          const hex = tetrisColors[col % tetrisColors.length];
          if (alpha >= 0.95) return hex;
          // Dim unlit dot
          const r = parseInt(hex.slice(1, 3), 16);
          const g = parseInt(hex.slice(3, 5), 16);
          const b = parseInt(hex.slice(5, 7), 16);
          return `rgba(${r}, ${g}, ${b}, ${alpha})`;
        }
        if (mode === 'racer') {
          // Bottom: electric cyan (190) -> Mid: neon purple (275) -> Top: hot magenta (330)
          const hue = 190 + rowRatio * 142;
          return `hsla(${hue}, 96%, ${56 + rowRatio * 12}%, ${alpha})`;
        }
        // fireworks: Bottom: warm gold (48) -> Mid: coral orange (24) -> Top: blazing rose-pink (344)
        const hue = (48 - rowRatio * 64 + 360) % 360;
        return `hsla(${hue}, 96%, ${56 + rowRatio * 10}%, ${alpha})`;
      };

      ctx.save();
      for (let c = 0; c < cols; c++) {
        let val = 0;
        if (this.analyser && this.dataArray && isPlaying) {
          const idx = Math.floor((c / cols) * (this.dataArray.length * 0.76));
          val = Math.pow(this.dataArray[idx] / 255, 0.85);
        }
        const litCount = isPlaying ? Math.round(val * rows) : 0;
        if (litCount >= this.dotPeaks[c]) {
          this.dotPeaks[c] = litCount;
        } else {
          this.dotPeaks[c] = Math.max(0, this.dotPeaks[c] - 0.14);
        }
        const peakRow = Math.min(rows - 1, Math.floor(this.dotPeaks[c]));
        const cx = padX + c * stepX;

        for (let r = 0; r < rows; r++) {
          const rowRatio = r / (rows - 1);
          const cy = h - padY - r * stepY;
          const isLit = r < litCount;
          const isPeak = isPlaying && this.dotPeaks[c] >= 1 && r === peakRow && r >= litCount;

          if (isLit || isPeak) {
            const colStr = getDotColor(c, rowRatio, 1);
            ctx.fillStyle = colStr;
            ctx.shadowColor = colStr;
            ctx.shadowBlur = isPeak ? 8 : 4;
          } else {
            ctx.fillStyle = getDotColor(c, rowRatio, 0.12);
            ctx.shadowBlur = 0;
          }
          ctx.beginPath();
          ctx.arc(cx, cy, dotR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
      return;
    }

    const makeBarColor = (i, val, alpha) => {
      const ratio = i / (bars - 1);
      if (mode === 'tetris') {
        return tetrisColors[i % tetrisColors.length];
      }
      if (mode === 'bars') {
        const hue = 190 + ratio * 145; // electric cyan -> neon pink
        return `hsla(${hue}, 95%, ${56 + val * 16}%, ${alpha})`;
      }
      if (mode === 'wave') {
        const hue = 342 + Math.sin(ratio * Math.PI) * 14; // blazing crimson -> rose white-hot
        return `hsla(${hue}, 96%, ${52 + val * 28}%, ${alpha})`;
      }
      if (mode === 'racer') {
        const hue = 320 + ratio * 195; // synthwave magenta -> amber -> cyan
        return `hsla(${hue % 360}, 95%, ${56 + val * 16}%, ${alpha})`;
      }
      if (mode === 'fireworks') {
        const hue = 38 + ratio * 295; // warm gold -> coral -> pink -> sky spark
        return `hsla(${hue % 360}, 96%, ${58 + val * 16}%, ${alpha})`;
      }
      if (mode === 'solar') {
        const hue = 42 + ratio * 170; // solar gold -> amber -> cosmic blue -> starlight cyan
        return `hsla(${hue}, 92%, ${58 + val * 16}%, ${alpha})`;
      }
      if (mode === 'ocean') {
        const hue = 165 + ratio * 55; // bioluminescent mint -> aqua -> deep sky
        return `hsla(${hue}, 90%, ${56 + val * 18}%, ${alpha})`;
      }
      if (mode === 'vinyl') {
        const hue = 28 + ratio * 38; // warm vintage amber -> rose gold
        return `hsla(${hue}, 90%, ${58 + val * 14}%, ${alpha})`;
      }
      // cover & rings: flowing full-spectrum iridescent rainbow
      const hue = (ratio * 300 + now * 45) % 360;
      return `hsla(${hue}, 94%, ${58 + val * 16}%, ${alpha})`;
    };

    if (this.analyser && this.dataArray && isPlaying) {
      this.analyser.getByteFrequencyData(this.dataArray);
      ctx.save();
      for (let i = 0; i < bars; i++) {
        const idx = Math.floor((i / bars) * (this.dataArray.length * 0.78));
        const val = this.dataArray[idx] / 255;
        const barH = Math.max(4, val * (h - 6));
        const x = i * (barW + gap);
        const y = (h - barH) / 2;
        const col = makeBarColor(i, val, 0.55 + val * 0.45);
        ctx.fillStyle = col;
        ctx.shadowColor = col;
        ctx.shadowBlur = val > 0.35 ? 8 * val : 0;
        ctx.beginPath();
        ctx.roundRect(x, y, barW, barH, mode === 'tetris' ? 1.5 : 3);
        ctx.fill();
      }
      ctx.restore();
    } else {
      for (let i = 0; i < bars; i++) {
        const x = i * (barW + gap);
        const barH = 4;
        const y = (h - barH) / 2;
        ctx.fillStyle = makeBarColor(i, 0.1, 0.34);
        ctx.beginPath();
        ctx.roundRect(x, y, barW, barH, mode === 'tetris' ? 1.5 : 3);
        ctx.fill();
      }
    }
  }

  _initMeteors(count = 72) {
    const palette = ['#ff6ea8', '#38e8ff', '#a78bfa', '#6366f1', '#4cff88', '#f472b6'];
    this.meteors = [];
    for (let i = 0; i < count; i++) {
      this.meteors.push({
        x: (Math.random() - 0.5) * 2.2,
        y: (Math.random() - 0.5) * 2.2,
        z: Math.random() * 1.4 + 0.08,
        speed: 0.004 + Math.random() * 0.008,
        size: 2.2 + Math.random() * 3.8,
        color: palette[Math.floor(Math.random() * palette.length)],
      });
    }
  }

  _drawMeteorBackdrop(ctx, w, h, beatBoost, isPlaying) {
    // Deep dark cosmic backdrop (subtle, never overpowers foreground)
    ctx.fillStyle = '#03040a';
    ctx.fillRect(0, 0, w, h);

    if (!this.meteors.length) this._initMeteors(76);
    const cx = w / 2;
    const cy = h / 2;
    const fov = Math.min(w, h) * 0.65;
    const speedMult = isPlaying ? 1.0 + beatBoost * 2.8 : 0.28;

    ctx.save();
    for (const m of this.meteors) {
      const prevZ = m.z;
      m.z -= m.speed * speedMult;
      if (m.z <= 0.04) {
        m.x = (Math.random() - 0.5) * 2.2;
        m.y = (Math.random() - 0.5) * 2.2;
        m.z = 1.45;
        continue;
      }

      const sx = cx + (m.x / m.z) * fov;
      const sy = cy + (m.y / m.z) * fov;
      const px = cx + (m.x / (prevZ + 0.045)) * fov;
      const py = cy + (m.y / (prevZ + 0.045)) * fov;

      if (sx < -40 || sx > w + 40 || sy < -40 || sy > h + 40) {
        m.x = (Math.random() - 0.5) * 2.2;
        m.y = (Math.random() - 0.5) * 2.2;
        m.z = 1.45;
        continue;
      }

      const depth = Math.max(0, Math.min(1, 1 - m.z / 1.45));
      const alpha = depth * (0.34 + beatBoost * 0.28);
      const sqSize = Math.max(1.5, m.size * (0.4 + depth * 1.55));

      // Subtle meteor trail line
      ctx.strokeStyle = m.color;
      ctx.globalAlpha = alpha * 0.45;
      ctx.lineWidth = Math.max(1, sqSize * 0.45);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(sx, sy);
      ctx.stroke();

      // Glowing digital pixel square
      ctx.globalAlpha = alpha;
      ctx.fillStyle = m.color;
      ctx.shadowColor = m.color;
      ctx.shadowBlur = 8 * depth;
      ctx.fillRect(sx - sqSize / 2, sy - sqSize / 2, sqSize, sqSize);
    }
    ctx.restore();
  }

  drawStageVisualizer(canvas, mode, isPlaying, options = {}) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const minDim = Math.min(w, h);
    ctx.clearRect(0, 0, w, h);

    const hasAudio = !!(this.analyser && this.dataArray && isPlaying);
    let bass = 0.08;
    let mid = 0.08;
    let treble = 0.06;

    if (hasAudio) {
      this.analyser.getByteFrequencyData(this.dataArray);
      if (this.timeDataArray) this.analyser.getByteTimeDomainData(this.timeDataArray);

      // Compute band energies (kick/bass, vocals/mid, hi-hat/treble)
      bass = (this.dataArray[1] + this.dataArray[2] + this.dataArray[3] + this.dataArray[4] + this.dataArray[5]) / (5 * 255);
      mid = (this.dataArray[8] + this.dataArray[12] + this.dataArray[16] + this.dataArray[20]) / (4 * 255);
      treble = (this.dataArray[28] + this.dataArray[34] + this.dataArray[42]) / (3 * 255);

      // Real-time beat transient detector (kick hits spike above exponential moving average)
      this.bassAvg = this.bassAvg * 0.9 + bass * 0.1;
      const delta = bass - this.bassAvg;
      if (delta > 0.055 && bass > 0.28) {
        const hit = Math.min(1, delta * 5.2);
        if (hit > this.beatPulse) {
          this.beatPulse = hit;
          if (mode === 'rings' && this.shockwaves.length < 4) {
            this.shockwaves.push({ r: 0, alpha: 0.65, hue: (this.phase * 36) % 360 });
          }
        }
      }
      this.beatPulse *= 0.86;
    } else {
      this.beatPulse *= 0.85;
      bass = 0.06 + 0.03 * Math.sin(this.phase);
      mid = 0.06 + 0.03 * Math.cos(this.phase * 1.2);
    }

    // Advance phase dynamically with rhythm energy
    this.phase += isPlaying ? (0.02 + bass * 0.055 + this.beatPulse * 0.045) : 0.008;

    // Optional dark 3D digital-pixel meteor background (used in full-screen immersive mode)
    if (options && options.immersiveBg) {
      if (mode === 'solar' || mode === 'ocean') {
        ctx.fillStyle = mode === 'ocean' ? '#021526' : '#03040a';
        ctx.fillRect(0, 0, w, h);
      } else {
        this._drawMeteorBackdrop(ctx, w, h, this.beatPulse, isPlaying);
      }
    }

    if (mode === 'rings') {
      const cx = w / 2;
      const cy = h / 2;
      const scale = minDim / 420;

      // 1. Climax-reactive rainbow musical notes bursting radially from the orb
      const energy = hasAudio ? (bass * 0.55 + mid * 0.3 + treble * 0.15 + this.beatPulse * 0.5) : 0.12;
      const noteGlyphs = ['♪', '♫', '♬', '♩'];
      const notePalette = ['#ff6ea8', '#fbbf24', '#4cff88', '#38e8ff', '#a78bfa', '#f472b6'];
      if (isPlaying && this.noteParticles.length < 95) {
        // Gentle trickle in quiet sections, dense bursts during chorus/climax & kick hits
        let spawnCount = 0;
        if (this.beatPulse > 0.48) spawnCount = 2 + Math.floor(energy * 4);
        else if (energy > 0.55 && Math.random() < 0.75) spawnCount = 2;
        else if (Math.random() < 0.12 + energy * 0.65) spawnCount = 1;

        for (let k = 0; k < spawnCount; k++) {
          const ang = Math.random() * Math.PI * 2;
          const speed = (1.6 + Math.random() * 2.4 + energy * 2.8) * scale;
          const startDist = (46 + Math.random() * 22) * scale;
          this.noteParticles.push({
            x: cx + Math.cos(ang) * startDist,
            y: cy + Math.sin(ang) * startDist,
            vx: Math.cos(ang) * speed,
            vy: Math.sin(ang) * speed,
            size: (13 + Math.random() * 11 + this.beatPulse * 5) * scale,
            glyph: noteGlyphs[Math.floor(Math.random() * noteGlyphs.length)],
            color: notePalette[Math.floor(Math.random() * notePalette.length)],
            rot: (Math.random() - 0.5) * 0.7,
            vrot: (Math.random() - 0.5) * 0.04,
            life: 0,
            maxLife: 55 + Math.random() * 45,
          });
        }
      }

      ctx.save();
      for (let i = this.noteParticles.length - 1; i >= 0; i--) {
        const p = this.noteParticles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vx *= 1.006;
        p.vy *= 1.006;
        p.rot += p.vrot;
        p.life += 1;
        if (p.life >= p.maxLife || p.x < -30 || p.x > w + 30 || p.y < -30 || p.y > h + 30) {
          this.noteParticles.splice(i, 1);
          continue;
        }
        const t = p.life / p.maxLife;
        const alpha = t < 0.15 ? (t / 0.15) : Math.max(0, 1 - (t - 0.15) / 0.85);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = alpha * 0.92;
        ctx.font = `700 ${Math.round(p.size)}px "Segoe UI Symbol", "Segoe UI", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = p.color;
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 12 * scale;
        ctx.fillText(p.glyph, 0, 0);
        ctx.restore();
      }
      ctx.restore();

      // 2. Beat-reactive shockwave ripples expanding from orb
      ctx.save();
      for (let i = this.shockwaves.length - 1; i >= 0; i--) {
        const sw = this.shockwaves[i];
        sw.r += (5.2 + this.beatPulse * 4) * scale;
        sw.alpha *= 0.94;
        if (sw.alpha < 0.03 || sw.r > minDim * 0.52) {
          this.shockwaves.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(cx, cy, (68 * scale) + sw.r, 0, Math.PI * 2);
        ctx.strokeStyle = `hsla(${sw.hue}, 100%, 72%, ${sw.alpha})`;
        ctx.lineWidth = 2 * scale;
        ctx.stroke();
      }
      ctx.restore();

      // 2. Central Fluid Color-Shifting Neon Energy Orb (strongly synced to kick/bass beats)
      const orbR = (62 + bass * 26 + this.beatPulse * 18) * scale;
      const hueA = (this.phase * 28) % 360;
      const hueB = (hueA + 95) % 360;
      const hueC = (hueA + 200) % 360;

      ctx.save();
      const haloGrad = ctx.createRadialGradient(cx, cy, orbR * 0.35, cx, cy, orbR * (1.85 + this.beatPulse * 0.45));
      haloGrad.addColorStop(0, `hsla(${hueA}, 98%, 68%, ${0.42 + bass * 0.32 + this.beatPulse * 0.25})`);
      haloGrad.addColorStop(0.55, `hsla(${hueB}, 95%, 58%, ${0.15 + this.beatPulse * 0.14})`);
      haloGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, orbR * (1.85 + this.beatPulse * 0.45), 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx, cy, orbR, 0, Math.PI * 2);
      ctx.clip();

      const baseGrad = ctx.createLinearGradient(
        cx - orbR * Math.cos(this.phase * 0.9),
        cy - orbR * Math.sin(this.phase * 0.9),
        cx + orbR * Math.cos(this.phase * 0.9),
        cy + orbR * Math.sin(this.phase * 0.9)
      );
      baseGrad.addColorStop(0, `hsl(${hueA}, 95%, ${54 + this.beatPulse * 14}%)`);
      baseGrad.addColorStop(0.5, `hsl(${hueB}, 92%, ${50 + mid * 14}%)`);
      baseGrad.addColorStop(1, `hsl(${hueC}, 94%, 50%)`);
      ctx.fillStyle = baseGrad;
      ctx.fillRect(cx - orbR, cy - orbR, orbR * 2, orbR * 2);

      const blobs = [
        { ang: this.phase * 1.25, dist: orbR * (0.34 + this.beatPulse * 0.14), r: orbR * 0.72, hue: hueB },
        { ang: -this.phase * 0.95 + 2.1, dist: orbR * (0.38 + mid * 0.12), r: orbR * 0.65, hue: hueC },
        { ang: this.phase * 0.7 + 4.2, dist: orbR * 0.28, r: orbR * 0.58, hue: (hueA + 45) % 360 },
      ];
      ctx.globalCompositeOperation = 'lighter';
      for (const b of blobs) {
        const bx = cx + Math.cos(b.ang) * b.dist;
        const by = cy + Math.sin(b.ang) * b.dist;
        const bg = ctx.createRadialGradient(bx, by, 0, bx, by, b.r);
        bg.addColorStop(0, `hsla(${b.hue}, 100%, 78%, ${0.62 + this.beatPulse * 0.3})`);
        bg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.arc(bx, by, b.r, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalCompositeOperation = 'source-over';
      const spec = ctx.createRadialGradient(
        cx - orbR * 0.32,
        cy - orbR * 0.34,
        orbR * 0.04,
        cx - orbR * 0.25,
        cy - orbR * 0.25,
        orbR * 0.72
      );
      spec.addColorStop(0, 'rgba(255,255,255,0.65)');
      spec.addColorStop(0.45, 'rgba(255,255,255,0.12)');
      spec.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = spec;
      ctx.beginPath();
      ctx.arc(cx, cy, orbR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Thin glowing rim around orb
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, orbR, 0, Math.PI * 2);
      ctx.strokeStyle = `hsla(${hueA}, 100%, 84%, ${0.75 + this.beatPulse * 0.25})`;
      ctx.lineWidth = (2.2 + this.beatPulse * 2) * scale;
      ctx.shadowColor = `hsl(${hueA}, 100%, 70%)`;
      ctx.shadowBlur = (16 + this.beatPulse * 16) * scale;
      ctx.stroke();

      // 3. 3 glowing wobbling neon rings tied tightly to bass / mid / treble
      const rings = [
        { r: (96 + bass * 28 + this.beatPulse * 14) * scale, color: '#ff6ea8', alpha: 0.9, wobble: (6 + bass * 20 + this.beatPulse * 12) * scale, freq: 3, speed: 1.1, width: (2.8 + this.beatPulse * 1.4) * scale },
        { r: (114 + mid * 28 + this.beatPulse * 10) * scale, color: '#38e8ff', alpha: 0.78, wobble: (8 + mid * 22) * scale, freq: 4, speed: -1.35, width: 2.5 * scale },
        { r: (132 + treble * 26 + bass * 14) * scale, color: '#a78bfa', alpha: 0.6, wobble: (9 + treble * 24) * scale, freq: 5, speed: 0.85, width: 2 * scale },
      ];

      for (const ring of rings) {
        ctx.beginPath();
        const steps = 100;
        for (let i = 0; i <= steps; i++) {
          const angle = (i / steps) * Math.PI * 2;
          const idx = Math.floor((i / steps) * (this.dataArray ? this.dataArray.length * 0.5 : 32));
          const audioBump = hasAudio ? Math.pow(this.dataArray[idx] / 255, 1.3) * 24 * scale : 0;
          const wave = Math.sin(angle * ring.freq + this.phase * ring.speed) * ring.wobble;
          const rad = ring.r + wave + audioBump;
          const x = cx + Math.cos(angle) * rad;
          const y = cy + Math.sin(angle) * rad;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle = ring.color;
        ctx.globalAlpha = ring.alpha;
        ctx.lineWidth = ring.width;
        ctx.shadowColor = ring.color;
        ctx.shadowBlur = (16 + this.beatPulse * 12) * scale;
        ctx.stroke();
      }

      // 4. Radial neon spectrum spokes around orb
      const spokes = 64;
      const baseR = (82 + bass * 16 + this.beatPulse * 10) * scale;
      for (let i = 0; i < spokes; i++) {
        const angle = (i / spokes) * Math.PI * 2 - Math.PI / 2 + this.phase * 0.14;
        const bin = Math.floor((i / spokes) * (this.dataArray ? this.dataArray.length * 0.65 : 40));
        const rawV = hasAudio ? this.dataArray[bin] / 255 : 0.08 + 0.04 * Math.sin(this.phase + i * 0.4);
        const v = Math.pow(rawV, 1.25);
        const len = (5 + v * 58 + this.beatPulse * 10) * scale;
        const x1 = cx + Math.cos(angle) * baseR;
        const y1 = cy + Math.sin(angle) * baseR;
        const x2 = cx + Math.cos(angle) * (baseR + len);
        const y2 = cy + Math.sin(angle) * (baseR + len);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        const hue = (hueA + (i / spokes) * 160) % 360;
        ctx.strokeStyle = `hsla(${hue}, 95%, 68%, ${0.42 + v * 0.58})`;
        ctx.lineWidth = 3 * scale;
        ctx.lineCap = 'round';
        ctx.shadowColor = `hsl(${hue}, 95%, 65%)`;
        ctx.shadowBlur = 12 * scale;
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    if (mode === 'bars') {
      const count = w > 700 ? 48 : 32;
      if (this.peaks.length !== count) this.peaks = new Array(count).fill(0);
      const padX = Math.max(24, w * 0.08);
      const gap = w > 700 ? 8 : 5;
      const barW = (w - padX * 2 - gap * (count - 1)) / count;
      const baseY = h * 0.75;
      const maxH = h * 0.54;

      ctx.save();
      for (let i = 0; i < count; i++) {
        const bin = Math.floor((i / count) * (this.dataArray ? this.dataArray.length * 0.72 : 48));
        const rawV = hasAudio
          ? this.dataArray[bin] / 255
          : 0.1 + 0.08 * Math.abs(Math.sin(this.phase * 1.4 + i * 0.35));
        const v = Math.pow(rawV, 1.15);
        const barH = Math.max(8, v * maxH);
        const x = padX + i * (barW + gap);
        const y = baseY - barH;

        if (barH > this.peaks[i]) this.peaks[i] = barH;
        else this.peaks[i] = Math.max(barH, this.peaks[i] - (h * 0.006));

        const grad = ctx.createLinearGradient(x, baseY, x, y);
        grad.addColorStop(0, '#6366f1');
        grad.addColorStop(0.45, '#38e8ff');
        grad.addColorStop(1, '#ff6ea8');

        ctx.fillStyle = grad;
        ctx.shadowColor = '#38e8ff';
        ctx.shadowBlur = 14 + this.beatPulse * 12;
        ctx.beginPath();
        ctx.roundRect(x, y, barW, barH, [6, 6, 2, 2]);
        ctx.fill();

        ctx.shadowBlur = 0;
        ctx.fillStyle = 'rgba(124, 108, 255, 0.22)';
        ctx.beginPath();
        ctx.roundRect(x, baseY + 5, barW, barH * 0.24, [2, 2, 5, 5]);
        ctx.fill();

        const peakY = baseY - this.peaks[i] - 8;
        ctx.fillStyle = '#ffffff';
        ctx.shadowColor = '#ff6ea8';
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.roundRect(x, peakY, barW, 4, 2);
        ctx.fill();
      }
      ctx.restore();
      return;
    }

    if (mode === 'wave') {
      const cy = h * 0.52;
      const scale = Math.max(0.85, minDim / 380);
      const pts = 54;
      if (!this.waveSmooth || this.waveSmooth.length !== pts) {
        this.waveSmooth = new Array(pts).fill(0);
      }

      const maxAmp = h * 0.44;
      const padX = w * 0.04;
      const spanW = w - padX * 2;
      const coords = [];

      // Pre-scan active spectrum dynamic range (auto-gain so peaks stay tall & dramatic at any loudness)
      let frameMax = 0.25;
      const rawBins = new Array(pts).fill(0);
      if (hasAudio && this.dataArray) {
        const usableLen = Math.floor(this.dataArray.length * 0.72);
        for (let i = 0; i < pts; i++) {
          const ratio = i / (pts - 1);
          // Spread distinct frequency bins with gentle treble lift so both sides have rich peaks
          const idx = Math.min(usableLen - 1, Math.floor(ratio * usableLen));
          const trebleLift = 1 + ratio * 0.95;
          // Add subtle alternating ridge emphasis to carve crisp mountain peaks & valleys
          const ridge = 0.72 + 0.48 * Math.abs(Math.sin(i * 1.45 + this.phase * 0.9));
          const val = (this.dataArray[idx] / 255) * trebleLift * ridge;
          rawBins[i] = val;
          if (val > frameMax) frameMax = val;
        }
      }

      for (let i = 0; i < pts; i++) {
        const ratio = i / (pts - 1);
        // Flat horizontal tails at far left/right, wide active window in the middle
        let env = 0;
        if (ratio > 0.06 && ratio < 0.94) {
          const inner = (ratio - 0.06) / 0.88;
          env = Math.pow(Math.sin(inner * Math.PI), 0.48);
        }

        let target = 0;
        if (hasAudio && this.dataArray) {
          const norm = Math.min(1.15, rawBins[i] / Math.max(0.28, frameMax * 0.88));
          // High-contrast peak shaping: valleys stay low, peaks soar high!
          const shaped = Math.pow(norm, 1.55);
          target = shaped * maxAmp * (0.95 + this.beatPulse * 0.32) * env;
        } else {
          // Sculpted multi-peak idle silhouette when paused
          const idle =
            0.35 * Math.pow(Math.abs(Math.sin(ratio * Math.PI * 6 + this.phase * 0.9)), 1.6) +
            0.28 * Math.pow(Math.abs(Math.cos(ratio * Math.PI * 10 - this.phase * 0.7)), 2.0);
          target = idle * maxAmp * 0.65 * env;
        }

        // Punchy rise, crisp fluid fall
        const cur = this.waveSmooth[i];
        this.waveSmooth[i] = target > cur ? (cur + (target - cur) * 0.52) : (cur + (target - cur) * 0.22);
        coords.push({ x: padX + ratio * spanW, amp: this.waveSmooth[i] });
      }

      // Helper to trace smooth quadratic spline along (x, cy + sign * amp)
      const traceSpline = (sign, closeToBase = false) => {
        ctx.beginPath();
        ctx.moveTo(coords[0].x, cy + sign * coords[0].amp);
        for (let i = 1; i < coords.length - 1; i++) {
          const xc = (coords[i].x + coords[i + 1].x) / 2;
          const yc = cy + sign * ((coords[i].amp + coords[i + 1].amp) / 2);
          ctx.quadraticCurveTo(coords[i].x, cy + sign * coords[i].amp, xc, yc);
        }
        const last = coords[coords.length - 1];
        ctx.lineTo(last.x, cy + sign * last.amp);
        if (closeToBase) {
          ctx.lineTo(last.x, cy);
          ctx.lineTo(coords[0].x, cy);
          ctx.closePath();
        }
      };

      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      // 1. Lower Mirrored Reflection Fill (subtle dark crimson fade)
      traceSpline(1, true);
      const refFill = ctx.createLinearGradient(0, cy, 0, cy + maxAmp);
      refFill.addColorStop(0, 'rgba(136, 19, 55, 0.22)');
      refFill.addColorStop(0.65, 'rgba(88, 12, 36, 0.08)');
      refFill.addColorStop(1, 'rgba(30, 6, 16, 0)');
      ctx.fillStyle = refFill;
      ctx.fill();

      // 2. Lower Mirrored Reflection Thin Translucent Line
      traceSpline(1, false);
      ctx.strokeStyle = 'rgba(226, 212, 222, 0.42)';
      ctx.lineWidth = Math.max(1.2, 1.5 * scale);
      ctx.shadowColor = 'rgba(244, 63, 94, 0.25)';
      ctx.shadowBlur = 6 * scale;
      ctx.stroke();

      // 3. Upper Main Spectrum Velvet Crimson-Ruby Gradient Fill
      traceSpline(-1, true);
      const upFill = ctx.createLinearGradient(0, cy - maxAmp, 0, cy);
      upFill.addColorStop(0, 'rgba(225, 29, 72, 0.56)');
      upFill.addColorStop(0.55, 'rgba(159, 18, 57, 0.28)');
      upFill.addColorStop(1, 'rgba(76, 5, 25, 0.02)');
      ctx.shadowBlur = 0;
      ctx.fillStyle = upFill;
      ctx.fill();

      // 4. Blazing Single Neon Tube Line (3-Layer Glass Neon Glow + White-Hot Core!)
      // Outer wide neon crimson aura
      traceSpline(-1, false);
      ctx.strokeStyle = 'rgba(225, 29, 72, 0.52)';
      ctx.lineWidth = (9.5 + this.beatPulse * 2.5) * scale;
      ctx.shadowColor = '#f43f5e';
      ctx.shadowBlur = (26 + this.beatPulse * 14) * scale;
      ctx.stroke();

      // Mid intense hot neon rose sheath
      traceSpline(-1, false);
      ctx.strokeStyle = '#ff2a5f';
      ctx.lineWidth = (5.0 + this.beatPulse * 1.2) * scale;
      ctx.shadowColor = '#ff2a5f';
      ctx.shadowBlur = 14 * scale;
      ctx.stroke();

      // Blazing pure white-hot inner filament
      traceSpline(-1, false);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.4 * scale;
      ctx.shadowColor = '#ffffff';
      ctx.shadowBlur = 6 * scale;
      ctx.stroke();

      ctx.restore();
      return;
    }

    if (mode === 'tetris') {
      const shapes = [
        { color: '#38e8ff', cells: [[0,0],[1,0],[2,0],[3,0]] }, // I
        { color: '#fbbf24', cells: [[0,0],[1,0],[0,1],[1,1]] }, // O
        { color: '#a78bfa', cells: [[1,0],[0,1],[1,1],[2,1]] }, // T
        { color: '#4cff88', cells: [[1,0],[2,0],[0,1],[1,1]] }, // S
        { color: '#ff5c77', cells: [[0,0],[1,0],[1,1],[2,1]] }, // Z
        { color: '#3b82f6', cells: [[0,0],[0,1],[1,1],[2,1]] }, // J
        { color: '#fb923c', cells: [[2,0],[0,1],[1,1],[2,1]] }, // L
      ];

      const cell = Math.max(16, Math.round(minDim / 20));
      const totalCols = Math.max(6, Math.floor(w / cell));
      const totalRows = Math.max(8, Math.ceil(h / cell));

      // Subtle retro pixel grid background
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
      ctx.lineWidth = 1;
      for (let gx = 0; gx <= w; gx += cell) {
        ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke();
      }
      for (let gy = 0; gy <= h; gy += cell) {
        ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke();
      }
      ctx.restore();

      // Authentic uniform grid-snapped step-by-step falling (1 cell per tick)
      const now = performance.now();
      const stepInterval = 400; // consistent classic Tetris cadence
      if (isPlaying && now - this.tetrisLastStep >= stepInterval) {
        this.tetrisLastStep = now;

        // Step every active piece down by exactly 1 grid cell
        for (let i = this.tetrisPieces.length - 1; i >= 0; i--) {
          const p = this.tetrisPieces[i];
          p.row += 1;
          if (p.row > totalRows + 2) {
            this.tetrisPieces.splice(i, 1);
          }
        }

        // Spawn cleanly spaced pieces (slightly richer while staying neat)
        const maxPieces = w > 700 ? 14 : 8;
        if (this.tetrisPieces.length < maxPieces && Math.random() < 0.72) {
          const tpl = shapes[Math.floor(Math.random() * shapes.length)];
          const rotSteps = Math.floor(Math.random() * 4);
          let cells = tpl.cells.map(([cx, cy]) => [cx, cy]);
          for (let r = 0; r < rotSteps; r++) {
            cells = cells.map(([cx, cy]) => [-cy, cx]);
          }
          // Normalize cells so min cx/cy is 0
          const minCx = Math.min(...cells.map(([cx]) => cx));
          const minCy = Math.min(...cells.map(([, cy]) => cy));
          cells = cells.map(([cx, cy]) => [cx - minCx, cy - minCy]);
          const maxCx = Math.max(...cells.map(([cx]) => cx));

          // Pick a column that isn't crowded near the top
          for (let attempt = 0; attempt < 8; attempt++) {
            const col = 1 + Math.floor(Math.random() * Math.max(1, totalCols - maxCx - 2));
            const tooClose = this.tetrisPieces.some((p) => p.row < 5 && Math.abs(p.col - col) < 3);
            if (!tooClose) {
              this.tetrisPieces.push({
                col,
                row: -3,
                color: tpl.color,
                cells,
              });
              break;
            }
          }
        }
      }

      // Draw grid-locked pixel tetrominoes
      ctx.save();
      for (const p of this.tetrisPieces) {
        const fade = p.row > totalRows - 3 ? Math.max(0, (totalRows + 1 - p.row) / 4) : 1;
        ctx.globalAlpha = 0.92 * fade;
        for (const [cx, cy] of p.cells) {
          const px = (p.col + cx) * cell;
          const py = (p.row + cy) * cell;
          if (py < -cell || py > h + cell) continue;
          // Main pixel block
          ctx.fillStyle = p.color;
          ctx.shadowColor = p.color;
          ctx.shadowBlur = isPlaying ? 10 : 5;
          ctx.fillRect(px + 1, py + 1, cell - 2, cell - 2);
          // Retro 8-bit top-left specular bevel & bottom-right shadow
          ctx.shadowBlur = 0;
          ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
          ctx.fillRect(px + 2, py + 2, cell - 4, 2.5);
          ctx.fillRect(px + 2, py + 2, 2.5, cell - 4);
          ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
          ctx.fillRect(px + 2, py + cell - 4, cell - 4, 2.5);
          ctx.fillRect(px + cell - 4, py + 2, 2.5, cell - 4);
        }
      }
      ctx.restore();

      if (!isPlaying) {
        this.drawPixelPause(ctx, w, h);
      }
      return;
    }

    if (mode === 'fireworks') {
      const fw = this.fireworks;
      const now = performance.now();
      const px = Math.max(4, Math.round(minDim / 72));
      const energy = hasAudio ? (bass * 0.55 + mid * 0.3 + treble * 0.15 + this.beatPulse * 0.45) : 0.25;
      const palette = ['#ff6ea8', '#fbbf24', '#38e8ff', '#4cff88', '#a78bfa', '#fb923c', '#f472b6', '#fef08a', '#60a5fa'];

      const spawnRocket = (xNorm = null, big = false) => {
        const x = xNorm !== null ? w * xNorm : w * (0.1 + Math.random() * 0.8);
        const targetY = h * (0.12 + Math.random() * 0.42);
        const color = palette[Math.floor(Math.random() * palette.length)];
        const color2 = palette[Math.floor(Math.random() * palette.length)];
        const color3 = palette[Math.floor(Math.random() * palette.length)];
        const styles = ['dots', 'streaks', 'ring'];
        const style = styles[Math.floor(Math.random() * styles.length)];
        fw.rockets.push({
          x,
          y: h + px * 2,
          vx: (Math.random() - 0.5) * 0.4 * (px / 4),
          vy: -(2.2 + Math.random() * 0.9) * (h / 420),
          targetY,
          color,
          color2,
          color3,
          style,
          big,
          trail: [],
        });
      };

      const createBurst = (rk) => {
        const unit = (minDim / 230) * (rk.big ? 1.22 : 1);
        if (rk.style === 'streaks') {
          // Grand pixel beams radiating outward & extinguishing sequentially from inner to outer
          const rays = 18 + Math.floor(Math.random() * 7);
          const segCount = 10;
          const beams = [];
          for (let i = 0; i < rays; i++) {
            const ang = (i / rays) * Math.PI * 2 + (Math.random() - 0.5) * 0.09;
            const len = (72 + Math.random() * 44) * unit;
            beams.push({ ang, len, segCount });
          }
          fw.bursts.push({
            style: 'streaks',
            x: rk.x,
            y: rk.y,
            color: rk.color,
            color2: rk.color2,
            beams,
            age: 0,
            duration: 224,
          });
        } else if (rk.style === 'ring') {
          // Triple-layer grand chrysanthemum pixel firework
          const pts = [];
          const layers = [
            { n: 28, spd: 1.15, col: rk.color },
            { n: 18, spd: 0.74, col: rk.color2 },
            { n: 10, spd: 0.40, col: rk.color3 },
          ];
          for (const ly of layers) {
            for (let i = 0; i < ly.n; i++) {
              const ang = (i / ly.n) * Math.PI * 2 + (Math.random() - 0.5) * 0.06;
              const spd = (ly.spd + Math.random() * 0.14) * unit;
              pts.push({ x: rk.x, y: rk.y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, color: ly.col, life: 1.05 });
            }
          }
          fw.bursts.push({ style: 'dots', pts, flash: 1, x: rk.x, y: rk.y, color: rk.color });
        } else {
          // Dense grand shower of glowing colorful pixel sparks
          const pts = [];
          const count = 52 + Math.floor(Math.random() * 18);
          for (let i = 0; i < count; i++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = (0.38 + Math.random() * 1.28) * unit;
            pts.push({
              x: rk.x,
              y: rk.y,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd,
              color: i % 3 === 0 ? rk.color2 : (i % 5 === 0 ? rk.color3 : rk.color),
              life: 0.9 + Math.random() * 0.28,
            });
          }
          fw.bursts.push({ style: 'dots', pts, flash: 1, x: rk.x, y: rk.y, color: rk.color });
        }
      };

      if (isPlaying) {
        // Immediate opening pair when switching to Fireworks mode
        if (fw.rockets.length === 0 && fw.bursts.length === 0) {
          spawnRocket(0.32, true);
          spawnRocket(0.68, true);
          fw.lastLaunch = now;
        }
        // Climax multi-shell grand salvo (at least 5s cooldown so it stays dramatic & clean)
        const isClimax = energy > 0.58 && this.beatPulse > 0.36;
        const maxRockets = w > 700 ? 8 : 5;
        const maxBursts = w > 700 ? 14 : 9;
        if (isClimax && now - fw.lastClimax > 5200 && fw.rockets.length < maxRockets) {
          fw.lastClimax = now;
          fw.lastLaunch = now;
          const positions = [0.16, 0.34, 0.52, 0.70, 0.86];
          const count = w > 700 ? 5 : 4;
          for (let k = 0; k < count; k++) {
            spawnRocket(positions[k] + (Math.random() - 0.5) * 0.06, true);
          }
        } else if (now - fw.lastLaunch > (w > 700 ? 920 : 1150) && fw.rockets.length < maxRockets && fw.bursts.length < maxBursts) {
          fw.lastLaunch = now;
          spawnRocket(null, Math.random() < 0.35);
        }
      }

      // Draw & update rising pixel rockets
      ctx.save();
      for (let i = fw.rockets.length - 1; i >= 0; i--) {
        const rk = fw.rockets[i];
        if (isPlaying) {
          rk.trail.push({ x: rk.x, y: rk.y });
          if (rk.trail.length > 11) rk.trail.shift();
          rk.x += rk.vx;
          rk.y += rk.vy;
          rk.vy *= 0.996;
          if (rk.y <= rk.targetY) {
            createBurst(rk);
            fw.rockets.splice(i, 1);
            continue;
          }
        }
        for (let t = 0; t < rk.trail.length; t++) {
          const tp = rk.trail[t];
          ctx.globalAlpha = ((t + 1) / rk.trail.length) * 0.7;
          ctx.fillStyle = rk.color;
          ctx.shadowColor = rk.color;
          ctx.shadowBlur = 8;
          ctx.fillRect(Math.round(tp.x / px) * px, Math.round(tp.y / px) * px, px - 1, px - 1);
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#ffffff';
        ctx.shadowColor = rk.color;
        ctx.shadowBlur = 16;
        ctx.fillRect(Math.round(rk.x / px) * px, Math.round(rk.y / px) * px, px + 1, px + 1);
      }
      ctx.restore();

      // Draw & update firework bursts
      ctx.save();
      for (let i = fw.bursts.length - 1; i >= 0; i--) {
        const b = fw.bursts[i];
        if (b.style === 'streaks') {
          if (isPlaying) {
            b.age += 1;
            if (b.age >= b.duration) { fw.bursts.splice(i, 1); continue; }
          }
          const t = b.age / b.duration;
          const expandT = Math.min(1, t / 0.34);
          const easeOut = 1 - Math.pow(1 - expandT, 3);
          const extProgress = t > 0.34 ? (t - 0.34) / 0.66 : 0;

          // Brief ignition flash at burst center
          if (t < 0.14) {
            const flashAlpha = (1 - t / 0.14) * 0.55;
            const flashR = px * 7 * (1 + t * 4);
            const g = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, flashR);
            g.addColorStop(0, `rgba(255,255,255,${flashAlpha})`);
            g.addColorStop(0.5, b.color);
            g.addColorStop(1, 'transparent');
            ctx.globalAlpha = flashAlpha;
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(b.x, b.y, flashR, 0, Math.PI * 2);
            ctx.fill();
          }

          for (const beam of b.beams) {
            for (let s = 0; s < beam.segCount; s++) {
              const segNorm = s / beam.segCount;
              const segFade = extProgress <= segNorm ? 1 : Math.max(0, 1 - (extProgress - segNorm) * beam.segCount * 1.12);
              if (segFade <= 0.02) continue;
              const dist = ((s + 1) / beam.segCount) * beam.len * easeOut;
              const drop = t * t * 30 * (minDim / 360);
              const bx = b.x + Math.cos(beam.ang) * dist;
              const by = b.y + Math.sin(beam.ang) * dist + drop;
              const sx = Math.round(bx / px) * px;
              const sy = Math.round(by / px) * px;
              ctx.globalAlpha = segFade;
              ctx.fillStyle = s >= beam.segCount - 3 ? b.color2 : b.color;
              ctx.shadowColor = ctx.fillStyle;
              ctx.shadowBlur = 12;
              ctx.fillRect(sx, sy, px - 1, px - 1);
            }
          }
        } else {
          // Brief burst glow halo
          if (b.flash > 0.02) {
            if (isPlaying) b.flash *= 0.86;
            const flashR = px * 10;
            const g = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, flashR);
            g.addColorStop(0, '#ffffff');
            g.addColorStop(0.45, b.color);
            g.addColorStop(1, 'transparent');
            ctx.globalAlpha = b.flash * 0.45;
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(b.x, b.y, flashR, 0, Math.PI * 2);
            ctx.fill();
          }

          let alive = 0;
          for (const pt of b.pts) {
            if (isPlaying) {
              pt.x += pt.vx;
              pt.y += pt.vy;
              pt.vx *= 0.988;
              pt.vy = pt.vy * 0.988 + 0.011 * (minDim / 360);
              pt.life -= 0.005;
            }
            if (pt.life <= 0) continue;
            alive++;
            const twinkle = pt.life < 0.38 ? (0.4 + 0.6 * Math.sin(now * 0.014 + pt.x)) : 1;
            ctx.globalAlpha = Math.max(0, Math.min(1, pt.life * twinkle));
            ctx.fillStyle = pt.color;
            ctx.shadowColor = pt.color;
            ctx.shadowBlur = 12;
            const sx = Math.round(pt.x / px) * px;
            const sy = Math.round(pt.y / px) * px;
            ctx.fillRect(sx, sy, px - 1, px - 1);
          }
          if (alive === 0) fw.bursts.splice(i, 1);
        }
      }
      ctx.restore();

      if (!isPlaying) {
        this.drawPixelPause(ctx, w, h);
      }
      return;
    }

    if (mode === 'solar') {
      this._ensureSolarAssets(w, h);
      const cx = w / 2;
      const cy = h * 0.50;
      const rxMax = w * 0.46;
      const ryMax = Math.min(h * 0.39, rxMax * 0.42);
      const sizeBase = Math.min(w * 0.56, h * 0.62);
      const now = performance.now();

      // True 3D perspective projection for orbital point (angle, orbitNorm)
      const projectOrbit = (orbitNorm, angle) => {
        const zNorm = Math.sin(angle);
        const persp = 1.0 / (1.0 - zNorm * 0.34); // far ~0.75x, near ~1.52x
        const x = cx + Math.cos(angle) * orbitNorm * rxMax * (0.86 + 0.14 * persp);
        const y = cy + zNorm * orbitNorm * ryMax * (0.88 + 0.12 * persp);
        return { x, y, zNorm, persp };
      };

      // 1. Rich Cosmic Deep-Space Night Sky (Milky Way spiral arms + colorful nebulae + twinkling stars)
      if (this.solarBgCanvas) {
        ctx.drawImage(this.solarBgCanvas, 0, 0, w, h);
      }
      ctx.save();
      for (const st of this.solarStars) {
        const tw = 0.45 + 0.55 * Math.sin(now * 0.002 + st.twinkle);
        ctx.globalAlpha = st.alpha * tw;
        ctx.fillStyle = st.r > 1.55 ? '#fef3c7' : (st.r < 0.9 ? '#93c5fd' : '#f8fafc');
        ctx.beginPath();
        ctx.arc(st.x * w, st.y * h, st.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 2. Dynamic Fading Orbital Trails (bright right behind each planet -> dim -> invisible far away!)
      ctx.save();
      ctx.lineCap = 'round';
      for (const pl of this.solarPlanets) {
        const trailSpan = Math.PI * 0.72; // ~130 deg graceful fading wake
        const steps = 32;
        for (let i = 0; i < steps; i++) {
          const frac0 = i / steps;       // 0 = right behind planet, 1 = tail end (invisible)
          const frac1 = (i + 1) / steps;
          const a0 = pl.angle - frac0 * trailSpan;
          const a1 = pl.angle - frac1 * trailSpan;
          const p0 = projectOrbit(pl.orbit, a0);
          const p1 = projectOrbit(pl.orbit, a1);
          const fade = Math.pow(1 - frac0, 2.4); // cubic smooth disappearance to 0
          if (fade <= 0.01) continue;
          const frontBoost = 0.65 + 0.35 * ((p0.zNorm + 1) / 2);
          ctx.strokeStyle = `rgba(${pl.trailColor}, ${fade * 0.58 * frontBoost})`;
          ctx.lineWidth = (0.5 + fade * 1.9) * Math.max(0.8, p0.persp * 0.85);
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
        }
      }
      ctx.restore();

      // 3. Halley's Comet lifecycle: once at song intro, once near song outro!
      const hl = this.halley;
      const trackId = options.trackId || null;
      const curSec = Number(options.currentTime) || 0;
      const durSec = Number(options.duration) || 0;
      if (trackId && trackId !== hl.trackId) {
        hl.trackId = trackId;
        hl.introDone = false;
        hl.outroDone = false;
        hl.active = false;
        hl.dust = [];
      }
      if (isPlaying && !hl.active) {
        if (!hl.introDone && curSec < 16) {
          hl.introDone = true;
          hl.active = true;
          hl.t = 0;
          hl.dir = 1;
          hl.dust = [];
        } else if (!hl.outroDone && durSec > 20 && (durSec - curSec) <= 18 && (durSec - curSec) > 1) {
          hl.outroDone = true;
          hl.active = true;
          hl.t = 0;
          hl.dir = -1;
          hl.dust = [];
        }
      }

      // Advance planet orbital angles & axial spins ONLY while playing (no PAUSE overlay when paused)
      const speedBoost = isPlaying ? (1 + bass * 0.25) : 0;
      for (const pl of this.solarPlanets) {
        if (isPlaying) {
          pl.angle = (pl.angle + pl.speed * speedBoost) % (Math.PI * 2);
          pl.spin = (pl.spin + pl.spinSpeed) % 1;
          if (pl.moonAngle !== undefined) {
            pl.moonAngle = (pl.moonAngle + 0.055) % (Math.PI * 2);
          }
        }
      }

      // Depth-sorted draw list (Sun + 8 Planets + Halley's Comet)
      const sunR = sizeBase * (0.105 + (isPlaying ? bass * 0.012 : 0));
      const drawables = [{ type: 'sun', z: 0, y: cy }];
      for (const pl of this.solarPlanets) {
        const pr = projectOrbit(pl.orbit, pl.angle);
        drawables.push({
          type: 'planet',
          pl,
          x: pr.x,
          y: pr.y,
          z: pr.zNorm,
          persp: pr.persp,
          r: Math.max(4, pl.size * sizeBase * pr.persp),
        });
      }

      // Compute Halley's Comet 3D sweeping arc if active
      if (hl.active) {
        if (isPlaying) {
          hl.t += 0.00145; // ~11.5s graceful cinematic passage across the solar system
          if (hl.t >= 1) {
            hl.active = false;
          }
        }
        if (hl.active) {
          const u = hl.t;
          // Curved slingshot trajectory approaching from outer edge, whipping near the Sun, exiting opposite side
          const xNorm = hl.dir === 1 ? (-0.62 + u * 1.24) : (0.62 - u * 1.24);
          const yArc = -0.34 * Math.pow(1 - u, 1.4) + 0.28 * Math.sin(u * Math.PI) + 0.14 * u;
          const zNorm = Math.sin(u * Math.PI) * 0.65 - 0.15;
          const persp = 1.0 / (1.0 - zNorm * 0.34);
          const hx = cx + xNorm * w;
          const hy = cy + yArc * h;
          drawables.push({ type: 'halley', x: hx, y: hy, z: zNorm, persp, u });
        }
      }

      drawables.sort((a, b) => a.z - b.z);

      const drawSphere = (x, y, r, colors, sunDirX, sunDirY) => {
        const lx = x + sunDirX * r * 0.42;
        const ly = y + sunDirY * r * 0.42;
        const grad = ctx.createRadialGradient(lx, ly, r * 0.08, x, y, r);
        colors.forEach(([stop, col]) => grad.addColorStop(stop, col));
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      };

      for (const item of drawables) {
        if (item.type === 'sun') {
          ctx.save();
          const coronaR = sunR * (2.7 + (isPlaying ? this.beatPulse * 0.35 : 0));
          const corona = ctx.createRadialGradient(cx, cy, sunR * 0.4, cx, cy, coronaR);
          corona.addColorStop(0, 'rgba(255, 244, 180, 0.88)');
          corona.addColorStop(0.28, 'rgba(251, 146, 60, 0.5)');
          corona.addColorStop(0.62, 'rgba(234, 88, 12, 0.15)');
          corona.addColorStop(1, 'rgba(234, 88, 12, 0)');
          ctx.fillStyle = corona;
          ctx.beginPath();
          ctx.arc(cx, cy, coronaR, 0, Math.PI * 2);
          ctx.fill();

          const sunGrad = ctx.createRadialGradient(cx - sunR * 0.2, cy - sunR * 0.2, sunR * 0.1, cx, cy, sunR);
          sunGrad.addColorStop(0, '#ffffff');
          sunGrad.addColorStop(0.35, '#fef08a');
          sunGrad.addColorStop(0.75, '#f59e0b');
          sunGrad.addColorStop(1, '#ea580c');
          ctx.fillStyle = sunGrad;
          ctx.shadowColor = '#f59e0b';
          ctx.shadowBlur = 32;
          ctx.beginPath();
          ctx.arc(cx, cy, sunR, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          continue;
        }

        if (item.type === 'halley') {
          const { x: hx, y: hy, persp, u } = item;
          // Tail always streams away from the Sun (solar wind!)
          const awayX = hx - cx;
          const awayY = hy - cy;
          const awayLen = Math.hypot(awayX, awayY) || 1;
          const ux = awayX / awayLen;
          const uy = awayY / awayLen;

          const edgeFade = Math.min(1, u * 6, (1 - u) * 6);
          const proxBoost = 1 + 0.55 * Math.sin(u * Math.PI); // brighter near perihelion
          const tailLen = sizeBase * 0.44 * persp * proxBoost;
          const nucR = Math.max(3.5, sizeBase * 0.015 * persp);

          // Emit shimmering comet dust sparkles
          if (isPlaying && hl.dust.length < 48 && Math.random() < 0.65) {
            hl.dust.push({
              x: hx + (Math.random() - 0.5) * nucR * 2,
              y: hy + (Math.random() - 0.5) * nucR * 2,
              vx: ux * (0.6 + Math.random() * 1.4) + (Math.random() - 0.5) * 0.5,
              vy: uy * (0.6 + Math.random() * 1.4) + (Math.random() - 0.5) * 0.5,
              r: 1 + Math.random() * 1.8 * persp,
              life: 1,
            });
          }

          ctx.save();
          ctx.globalAlpha = edgeFade;

          // 1. Broad silvery-gold dust tail (slightly curved)
          const dustEndX = hx + ux * tailLen * 0.85 - uy * tailLen * 0.14 * hl.dir;
          const dustEndY = hy + uy * tailLen * 0.85 + ux * tailLen * 0.14 * hl.dir;
          const dustGrad = ctx.createLinearGradient(hx, hy, dustEndX, dustEndY);
          dustGrad.addColorStop(0, 'rgba(254, 249, 195, 0.72)');
          dustGrad.addColorStop(0.45, 'rgba(186, 230, 253, 0.32)');
          dustGrad.addColorStop(1, 'rgba(186, 230, 253, 0)');
          ctx.fillStyle = dustGrad;
          ctx.beginPath();
          ctx.moveTo(hx - uy * nucR * 0.9, hy + ux * nucR * 0.9);
          ctx.lineTo(dustEndX - uy * nucR * 4.2, dustEndY + ux * nucR * 4.2);
          ctx.lineTo(dustEndX + uy * nucR * 4.2, dustEndY - ux * nucR * 4.2);
          ctx.lineTo(hx + uy * nucR * 0.9, hy - ux * nucR * 0.9);
          ctx.closePath();
          ctx.fill();

          // 2. Crisp straight icy-blue ion tail
          const ionEndX = hx + ux * tailLen * 1.15;
          const ionEndY = hy + uy * tailLen * 1.15;
          const ionGrad = ctx.createLinearGradient(hx, hy, ionEndX, ionEndY);
          ionGrad.addColorStop(0, 'rgba(125, 211, 252, 0.95)');
          ionGrad.addColorStop(0.5, 'rgba(56, 189, 248, 0.45)');
          ionGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
          ctx.strokeStyle = ionGrad;
          ctx.lineWidth = Math.max(2, nucR * 0.85);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(hx, hy);
          ctx.lineTo(ionEndX, ionEndY);
          ctx.stroke();

          // 3. Shimmering comet dust particles
          for (let di = hl.dust.length - 1; di >= 0; di--) {
            const dp = hl.dust[di];
            if (isPlaying) {
              dp.x += dp.vx;
              dp.y += dp.vy;
              dp.life -= 0.022;
              if (dp.life <= 0) { hl.dust.splice(di, 1); continue; }
            }
            ctx.fillStyle = `rgba(224, 242, 254, ${dp.life * 0.75 * edgeFade})`;
            ctx.beginPath();
            ctx.arc(dp.x, dp.y, dp.r, 0, Math.PI * 2);
            ctx.fill();
          }

          // 4. Glowing turquoise coma halo & bright icy nucleus
          const comaGrad = ctx.createRadialGradient(hx, hy, nucR * 0.2, hx, hy, nucR * 3.8);
          comaGrad.addColorStop(0, '#ffffff');
          comaGrad.addColorStop(0.3, 'rgba(125, 211, 252, 0.85)');
          comaGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
          ctx.fillStyle = comaGrad;
          ctx.beginPath();
          ctx.arc(hx, hy, nucR * 3.8, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#ffffff';
          ctx.shadowColor = '#7dd3fc';
          ctx.shadowBlur = 18;
          ctx.beginPath();
          ctx.arc(hx, hy, nucR, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          continue;
        }

        const { pl, x, y, r, z } = item;
        const dx = cx - x;
        const dy = cy - y;
        const dist = Math.hypot(dx, dy) || 1;
        const sdx = dx / dist;
        const sdy = dy / dist;

        ctx.save();
        ctx.globalAlpha = 0.88 + 0.12 * ((z + 1) / 2);

        // Saturn Back Rings (multi-band with realistic Cassini Division!)
        if (pl.name === 'Saturn') {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(-0.30);
          // Outer A-ring
          ctx.strokeStyle = 'rgba(218, 198, 158, 0.48)';
          ctx.lineWidth = Math.max(1.8, r * 0.22);
          ctx.beginPath(); ctx.ellipse(0, 0, r * 2.22, r * 0.66, 0, Math.PI, Math.PI * 2); ctx.stroke();
          // Bright B-ring (inside dark Cassini Division gap)
          ctx.strokeStyle = 'rgba(248, 232, 188, 0.72)';
          ctx.lineWidth = Math.max(2.2, r * 0.28);
          ctx.beginPath(); ctx.ellipse(0, 0, r * 1.78, r * 0.52, 0, Math.PI, Math.PI * 2); ctx.stroke();
          // Dusky inner C-ring
          ctx.strokeStyle = 'rgba(170, 145, 108, 0.32)';
          ctx.lineWidth = Math.max(1.0, r * 0.14);
          ctx.beginPath(); ctx.ellipse(0, 0, r * 1.44, r * 0.42, 0, Math.PI, Math.PI * 2); ctx.stroke();
          ctx.restore();
        }

        // Uranus Back Ring (tilted nearly vertical)
        if (pl.name === 'Uranus') {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(1.18);
          ctx.strokeStyle = 'rgba(165, 243, 252, 0.30)';
          ctx.lineWidth = Math.max(1, r * 0.09);
          ctx.beginPath(); ctx.ellipse(0, 0, r * 1.62, r * 0.38, 0, Math.PI, Math.PI * 2); ctx.stroke();
          ctx.restore();
        }

        // Draw High-Detail Rotating Procedural Planet Texture Sphere + 3D Spherical Shading
        const tex = this.planetTextures && this.planetTextures[pl.name];
        if (tex) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.clip();

          // Seamless scrolling axial rotation of the 2:1 equirectangular texture
          const texW = r * 4;
          const texH = r * 2;
          const offsetX = (((pl.spin % 1) + 1) % 1) * texW;
          ctx.drawImage(tex, x - r - offsetX, y - r, texW, texH);
          ctx.drawImage(tex, x - r - offsetX + texW, y - r, texW, texH);

          // 3D Spherical Day/Night Terminator Shading (lit facing the Sun, rich shadow on night side)
          const litX = x + sdx * r * 0.55;
          const litY = y + sdy * r * 0.55;
          const shadeGrad = ctx.createRadialGradient(litX, litY, r * 0.12, x - sdx * r * 0.25, y - sdy * r * 0.25, r * 1.48);
          shadeGrad.addColorStop(0, 'rgba(255, 255, 245, 0.20)');
          shadeGrad.addColorStop(0.42, 'rgba(255, 255, 255, 0)');
          shadeGrad.addColorStop(0.72, 'rgba(4, 6, 16, 0.56)');
          shadeGrad.addColorStop(1, 'rgba(2, 3, 10, 0.88)');
          ctx.fillStyle = shadeGrad;
          ctx.fillRect(x - r, y - r, r * 2, r * 2);

          // Subtle Fresnel Atmospheric Rim Glow on sun-facing edge
          if (pl.rimColor) {
            const rimGrad = ctx.createRadialGradient(x, y, r * 0.72, x, y, r);
            rimGrad.addColorStop(0, 'rgba(0,0,0,0)');
            rimGrad.addColorStop(0.78, 'rgba(0,0,0,0)');
            rimGrad.addColorStop(1, pl.rimColor);
            ctx.fillStyle = rimGrad;
            ctx.fillRect(x - r, y - r, r * 2, r * 2);
          }
          ctx.restore();

          // Outer faint atmospheric halo for Earth / Venus / Ice Giants
          if (pl.rimColor) {
            ctx.save();
            ctx.strokeStyle = pl.rimColor;
            ctx.lineWidth = Math.max(0.8, r * 0.06);
            ctx.shadowColor = pl.rimColor;
            ctx.shadowBlur = Math.max(4, r * 0.35);
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
        } else {
          drawSphere(x, y, r, [[0, '#e2e8f0'], [1, '#475569']], sdx, sdy);
        }

        // Earth's orbiting shaded Moon
        if (pl.name === 'Earth') {
          const mx = x + Math.cos(pl.moonAngle) * r * 1.85;
          const my = y + Math.sin(pl.moonAngle) * r * 0.92;
          const mr = Math.max(2, r * 0.25);
          drawSphere(mx, my, mr, [[0, '#f1f5f9'], [0.55, '#94a3b8'], [1, '#334155']], sdx, sdy);
        }

        // Saturn Front Rings
        if (pl.name === 'Saturn') {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(-0.30);
          ctx.strokeStyle = 'rgba(226, 206, 166, 0.68)';
          ctx.lineWidth = Math.max(1.8, r * 0.22);
          ctx.beginPath(); ctx.ellipse(0, 0, r * 2.22, r * 0.66, 0, 0, Math.PI); ctx.stroke();
          ctx.strokeStyle = 'rgba(254, 240, 200, 0.92)';
          ctx.lineWidth = Math.max(2.2, r * 0.28);
          ctx.beginPath(); ctx.ellipse(0, 0, r * 1.78, r * 0.52, 0, 0, Math.PI); ctx.stroke();
          ctx.strokeStyle = 'rgba(180, 155, 118, 0.44)';
          ctx.lineWidth = Math.max(1.0, r * 0.14);
          ctx.beginPath(); ctx.ellipse(0, 0, r * 1.44, r * 0.42, 0, 0, Math.PI); ctx.stroke();
          ctx.restore();
        }

        // Uranus Front Ring
        if (pl.name === 'Uranus') {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(1.18);
          ctx.strokeStyle = 'rgba(165, 243, 252, 0.46)';
          ctx.lineWidth = Math.max(1, r * 0.09);
          ctx.beginPath(); ctx.ellipse(0, 0, r * 1.62, r * 0.38, 0, 0, Math.PI); ctx.stroke();
          ctx.restore();
        }
        ctx.restore();
      }
      return;
    }

    if (mode === 'ocean') {
      const now = performance.now();
      const unit = Math.max(0.85, minDim / 380);
      if (!this.ocean) {
        const fishSpecies = [
          { top: '#1e3a8a', mid: '#2563eb', belly: '#93c5fd', fin: 'rgba(250, 204, 21, 0.72)', stripe: 'rgba(15, 23, 42, 0.55)' }, // Regal Blue Tang
          { top: '#b45309', mid: '#ea580c', belly: '#fed7aa', fin: 'rgba(251, 146, 60, 0.65)', stripe: 'rgba(255, 255, 255, 0.85)' }, // Natural Clownfish
          { top: '#ca8a04', mid: '#eab308', belly: '#fef9c3', fin: 'rgba(253, 224, 71, 0.62)', stripe: 'rgba(30, 41, 59, 0.5)' },    // Yellow Tang
          { top: '#9d174d', mid: '#e11d48', belly: '#fecdd3', fin: 'rgba(251, 113, 133, 0.58)', stripe: 'rgba(255, 241, 242, 0.45)' }, // Anthias
          { top: '#0f766e', mid: '#14b8a6', belly: '#ccfbf1', fin: 'rgba(94, 234, 212, 0.55)', stripe: 'rgba(15, 23, 42, 0.32)' },    // Reef Chromis
          { top: '#334155', mid: '#64748b', belly: '#e2e8f0', fin: 'rgba(148, 163, 184, 0.52)', stripe: 'rgba(254, 240, 138, 0.38)' }, // Silver Fusilier
        ];
        this.ocean = {
          fish: Array.from({ length: 11 }, (_, i) => ({
            x: Math.random(),
            y: 0.14 + Math.random() * 0.62,
            dir: i % 2 === 0 ? 1 : -1,
            speed: 0.00038 + Math.random() * 0.00055,
            size: 0.65 + Math.random() * 0.65,
            depth: 0.45 + Math.random() * 0.55, // underwater atmospheric depth
            phase: Math.random() * Math.PI * 2,
            pal: fishSpecies[i % fishSpecies.length],
          })),
          jellies: Array.from({ length: 3 }, (_, i) => ({
            x: 0.18 + i * 0.32 + (Math.random() - 0.5) * 0.08,
            y: 0.25 + Math.random() * 0.42,
            phase: Math.random() * Math.PI * 2,
            hue: [215, 195, 275][i],
            scale: 0.85 + Math.random() * 0.35,
          })),
          crabs: [
            { x: 0.28, dir: 1, speed: 0.00028, phase: 0 },
            { x: 0.72, dir: -1, speed: 0.00024, phase: 2.2 },
          ],
          shells: [
            { x: 0.15, color1: '#e7d5c0', color2: '#a89078', scale: 1.0 },
            { x: 0.46, color1: '#dfd0c4', color2: '#9a7e6e', scale: 0.85 },
            { x: 0.84, color1: '#d8cfc4', color2: '#8c7d6d', scale: 1.05 },
          ],
          bubbles: Array.from({ length: 16 }, () => ({
            x: Math.random(),
            y: Math.random(),
            r: 2.2 + Math.random() * 4.2,
            speed: 0.00055 + Math.random() * 0.0009,
            wobble: Math.random() * Math.PI * 2,
          })),
          plankton: Array.from({ length: 45 }, () => ({
            x: Math.random(),
            y: Math.random(),
            r: 0.6 + Math.random() * 1.1,
            phase: Math.random() * Math.PI * 2,
          })),
          battle: {
            active: false,
            nextTime: now + 4500,
            x: -0.35,
            y: 0.42,
            dir: 1,
            ink: [],
          },
        };
      }
      const oc = this.ocean;

      // 1. Realistic Pelagic Deep-Sea Gradient & Soft Volumetric Sunbeams
      ctx.save();
      const seaG = ctx.createLinearGradient(0, 0, 0, h);
      seaG.addColorStop(0, '#0d4a6b');
      seaG.addColorStop(0.28, '#08314d');
      seaG.addColorStop(0.68, '#041c32');
      seaG.addColorStop(1, '#020e1c');
      ctx.fillStyle = seaG;
      ctx.fillRect(0, 0, w, h);

      // Soft dappled sunlight surface glow
      const surfG = ctx.createRadialGradient(w * 0.5, -h * 0.1, 10, w * 0.5, 0, w * 0.72);
      surfG.addColorStop(0, 'rgba(186, 230, 253, 0.24)');
      surfG.addColorStop(0.55, 'rgba(56, 189, 248, 0.07)');
      surfG.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.fillStyle = surfG;
      ctx.fillRect(0, 0, w, h * 0.65);

      // Volumetric drifting underwater light shafts
      for (let i = 0; i < 6; i++) {
        const bx = w * (0.08 + i * 0.17) + Math.sin(now * 0.00045 + i * 1.6) * 24;
        const bw = w * (0.06 + (i % 2) * 0.04);
        const rayG = ctx.createLinearGradient(bx, 0, bx + 55, h * 0.85);
        rayG.addColorStop(0, 'rgba(186, 230, 253, 0.11)');
        rayG.addColorStop(0.55, 'rgba(125, 211, 252, 0.04)');
        rayG.addColorStop(1, 'rgba(56, 189, 248, 0)');
        ctx.fillStyle = rayG;
        ctx.beginPath();
        ctx.moveTo(bx - bw * 0.35, 0);
        ctx.lineTo(bx + bw * 0.65, 0);
        ctx.lineTo(bx + bw * 2.1 + 55, h * 0.88);
        ctx.lineTo(bx - bw * 0.1 + 25, h * 0.88);
        ctx.closePath();
        ctx.fill();
      }

      // Distant silhouetted reef ridge in underwater haze for 3D depth
      const sandY = h * 0.85;
      ctx.fillStyle = 'rgba(3, 22, 40, 0.72)';
      ctx.beginPath();
      ctx.moveTo(0, sandY);
      ctx.quadraticCurveTo(w * 0.18, sandY - 48 * unit, w * 0.36, sandY - 18 * unit);
      ctx.quadraticCurveTo(w * 0.56, sandY - 56 * unit, w * 0.76, sandY - 22 * unit);
      ctx.quadraticCurveTo(w * 0.90, sandY - 40 * unit, w, sandY - 12 * unit);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();

      // Subtle floating marine snow / plankton motes
      for (const pk of oc.plankton) {
        const px = ((pk.x + Math.sin(now * 0.0003 + pk.phase) * 0.02 + 1) % 1) * w;
        const py = ((pk.y + now * 0.000012 * (isPlaying ? 1 : 0)) % 1) * h;
        ctx.fillStyle = 'rgba(186, 230, 253, 0.18)';
        ctx.beginPath(); ctx.arc(px, py, pk.r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();

      // 2. Occasional Epic Cameo: Realistic Sperm Whale vs. Giant Squid veiled in deep blue haze
      const bt = oc.battle;
      if (isPlaying) {
        if (!bt.active && now >= bt.nextTime) {
          bt.active = true;
          bt.dir = Math.random() < 0.5 ? 1 : -1;
          bt.x = bt.dir === 1 ? -0.34 : 1.34;
          bt.y = 0.34 + Math.random() * 0.20;
          bt.ink = [];
        }
        if (bt.active) {
          bt.x += bt.dir * 0.00095;
          bt.y += Math.sin(now * 0.002) * 0.00035;
          if ((bt.dir === 1 && bt.x > 1.38) || (bt.dir === -1 && bt.x < -0.38)) {
            bt.active = false;
            bt.nextTime = now + 26000 + Math.random() * 10000;
          }
        }
      }

      if (bt.active) {
        const wx = bt.x * w, wy = bt.y * h, ws = 58 * unit;
        const struggle = Math.sin(now * 0.0065) * 0.09;

        if (isPlaying && bt.ink.length < 24 && Math.random() < 0.22) {
          bt.ink.push({
            x: wx + bt.dir * ws * 0.85 + (Math.random() - 0.5) * 18,
            y: wy + (Math.random() - 0.5) * 18,
            r: (6 + Math.random() * 12) * unit,
            life: 1,
          });
        }
        ctx.save();
        for (let i = bt.ink.length - 1; i >= 0; i--) {
          const ik = bt.ink[i];
          if (isPlaying) {
            ik.r += 0.22 * unit;
            ik.y -= 0.14 * unit;
            ik.life -= 0.011;
            if (ik.life <= 0) { bt.ink.splice(i, 1); continue; }
          }
          const ig = ctx.createRadialGradient(ik.x, ik.y, 1, ik.x, ik.y, ik.r);
          ig.addColorStop(0, `rgba(6, 12, 24, ${ik.life * 0.45})`);
          ig.addColorStop(1, 'rgba(6, 12, 24, 0)');
          ctx.fillStyle = ig;
          ctx.beginPath(); ctx.arc(ik.x, ik.y, ik.r, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();

        ctx.save();
        ctx.globalAlpha = 0.84; // deep-water atmospheric haze
        ctx.translate(wx, wy);
        ctx.scale(bt.dir, 1);
        ctx.rotate(struggle * 0.5);

        const tailWag = Math.sin(now * 0.006) * ws * 0.15;
        const whaleG = ctx.createLinearGradient(0, -ws * 0.42, 0, ws * 0.36);
        whaleG.addColorStop(0, '#475569');
        whaleG.addColorStop(0.45, '#1e293b');
        whaleG.addColorStop(1, '#0b1322');
        ctx.fillStyle = whaleG;
        ctx.beginPath();
        ctx.moveTo(ws * 0.96, -ws * 0.27);
        ctx.quadraticCurveTo(ws * 0.35, -ws * 0.40, -ws * 0.45, -ws * 0.15);
        ctx.lineTo(-ws * 1.15, -ws * 0.05 + tailWag);
        ctx.lineTo(-ws * 1.44, -ws * 0.34 + tailWag);
        ctx.quadraticCurveTo(-ws * 1.24, tailWag, -ws * 1.44, ws * 0.34 + tailWag);
        ctx.lineTo(-ws * 1.15, ws * 0.12 + tailWag);
        ctx.quadraticCurveTo(-ws * 0.3, ws * 0.25, ws * 0.52, ws * 0.21);
        ctx.lineTo(ws * 0.88, ws * 0.17);
        ctx.lineTo(ws * 0.96, ws * 0.05);
        ctx.quadraticCurveTo(ws * 1.02, -ws * 0.12, ws * 0.96, -ws * 0.27);
        ctx.closePath();
        ctx.fill();
        // Subtle sunlit dorsal rim & battle scar marks on whale
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
        ctx.lineWidth = 1.4 * unit;
        ctx.beginPath();
        ctx.moveTo(ws * 0.82, -ws * 0.25);
        ctx.quadraticCurveTo(ws * 0.30, -ws * 0.35, -ws * 0.35, -ws * 0.13);
        ctx.stroke();

        // Realistic deep-sea crimson Giant Squid grappling whale head
        const sqX = ws * 1.18, sqY = -ws * 0.03 + Math.sin(now * 0.008) * ws * 0.05;
        const sqG = ctx.createRadialGradient(sqX, sqY - ws * 0.06, 2, sqX, sqY, ws * 0.52);
        sqG.addColorStop(0, '#c2410c');
        sqG.addColorStop(0.55, '#881337');
        sqG.addColorStop(1, '#450a0a');
        ctx.fillStyle = sqG;
        ctx.beginPath();
        ctx.moveTo(sqX - ws * 0.15, sqY - ws * 0.15);
        ctx.quadraticCurveTo(sqX + ws * 0.38, sqY - ws * 0.22, sqX + ws * 0.72, sqY);
        ctx.quadraticCurveTo(sqX + ws * 0.38, sqY + ws * 0.22, sqX - ws * 0.15, sqY + ws * 0.15);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = '#9f1239';
        ctx.lineCap = 'round';
        for (let ti = 0; ti < 6; ti++) {
          const wave = Math.sin(now * 0.01 + ti * 1.2) * ws * 0.12;
          ctx.lineWidth = (ti < 2 ? 2.8 : 1.9) * unit;
          ctx.beginPath();
          ctx.moveTo(sqX - ws * 0.12, sqY + (ti - 2.5) * ws * 0.05);
          ctx.bezierCurveTo(
            ws * 0.85, sqY + (ti - 2.5) * ws * 0.15 + wave,
            ws * 0.55, sqY + (ti - 2.5) * ws * 0.17 - wave,
            ws * 0.42 + (ti % 2) * ws * 0.24, (ti % 2 === 0 ? -1 : 1) * ws * 0.22 + wave * 0.5
          );
          ctx.stroke();
        }
        ctx.restore();
      }

      // 3. Realistic Translucent Bioluminescent Jellyfish
      for (const jf of oc.jellies) {
        if (isPlaying) {
          jf.phase += 0.025;
          jf.y -= 0.00024 + Math.max(0, Math.sin(jf.phase)) * 0.00032;
          jf.x += Math.sin(jf.phase * 0.35) * 0.00022;
          if (jf.y < -0.12) { jf.y = 0.88; jf.x = 0.14 + Math.random() * 0.72; }
        }
        const jx = jf.x * w, jy = jf.y * h;
        const pulse = Math.sin(jf.phase);
        const jr = 16 * jf.scale * unit * (1 + pulse * 0.09);
        ctx.save();
        // Delicate translucent trailing filaments & frilly oral arms
        for (let t = -3; t <= 3; t++) {
          ctx.strokeStyle = `hsla(${jf.hue}, 78%, 76%, ${t === 0 ? 0.42 : 0.24})`;
          ctx.lineWidth = (Math.abs(t) <= 1 ? 2.2 : 0.9) * unit;
          ctx.beginPath();
          ctx.moveTo(jx + t * jr * 0.24, jy + jr * 0.12);
          ctx.bezierCurveTo(
            jx + t * jr * 0.3 + Math.sin(jf.phase + t * 0.7) * 6 * unit, jy + jr * 1.15,
            jx + t * jr * 0.2 - Math.sin(jf.phase + t * 0.7) * 6 * unit, jy + jr * 2.1,
            jx + t * jr * 0.25 + Math.sin(jf.phase * 1.1 + t) * 8 * unit, jy + jr * 2.95
          );
          ctx.stroke();
        }
        // Multi-layered translucent umbrella bell
        const bellG = ctx.createRadialGradient(jx, jy - jr * 0.25, 1, jx, jy, jr);
        bellG.addColorStop(0, `hsla(${jf.hue}, 90%, 92%, 0.65)`);
        bellG.addColorStop(0.55, `hsla(${jf.hue}, 80%, 68%, 0.36)`);
        bellG.addColorStop(0.92, `hsla(${jf.hue}, 85%, 78%, 0.55)`);
        bellG.addColorStop(1, `hsla(${jf.hue}, 85%, 65%, 0)`);
        ctx.fillStyle = bellG;
        ctx.beginPath();
        ctx.arc(jx, jy, jr, Math.PI, 0);
        ctx.quadraticCurveTo(jx, jy + jr * 0.28, jx - jr, jy);
        ctx.fill();
        ctx.restore();
      }

      // 4. Realistic Fusiform Tropical Fish with Iridescent Shading & Translucent Fins
      for (const f of oc.fish) {
        if (isPlaying) {
          f.phase += 0.12;
          f.x += f.dir * f.speed * (1 + bass * 0.35);
          f.y += Math.sin(f.phase * 0.22) * 0.00035;
          if (f.dir === 1 && f.x > 1.1) { f.x = -0.1; f.y = 0.14 + Math.random() * 0.60; }
          if (f.dir === -1 && f.x < -0.1) { f.x = 1.1; f.y = 0.14 + Math.random() * 0.60; }
        }
        const fx = f.x * w, fy = f.y * h, fs = 13 * f.size * unit;
        const wag = Math.sin(f.phase) * fs * 0.22;
        ctx.save();
        ctx.globalAlpha = 0.55 + f.depth * 0.45;
        ctx.translate(fx, fy);
        ctx.scale(f.dir, 1);

        // Translucent dorsal & ventral fins
        ctx.fillStyle = f.pal.fin;
        ctx.beginPath();
        ctx.moveTo(fs * 0.25, -fs * 0.34);
        ctx.quadraticCurveTo(-fs * 0.25, -fs * 0.72, -fs * 0.68, -fs * 0.24);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(fs * 0.1, fs * 0.32);
        ctx.quadraticCurveTo(-fs * 0.28, fs * 0.62, -fs * 0.58, fs * 0.2);
        ctx.closePath();
        ctx.fill();

        // Forked realistic caudal tail fin
        ctx.beginPath();
        ctx.moveTo(-fs * 0.82, 0);
        ctx.quadraticCurveTo(-fs * 1.15, -fs * 0.35 + wag * 0.6, -fs * 1.48, -fs * 0.52 + wag);
        ctx.quadraticCurveTo(-fs * 1.18, wag * 0.5, -fs * 1.48, fs * 0.52 + wag);
        ctx.quadraticCurveTo(-fs * 1.15, fs * 0.35 + wag * 0.6, -fs * 0.82, 0);
        ctx.fill();

        // Streamlined fusiform fish body with 3D dorsal-to-belly iridescent shading
        const bodyG = ctx.createLinearGradient(0, -fs * 0.45, 0, fs * 0.45);
        bodyG.addColorStop(0, f.pal.top);
        bodyG.addColorStop(0.52, f.pal.mid);
        bodyG.addColorStop(1, f.pal.belly);
        ctx.fillStyle = bodyG;
        ctx.beginPath();
        ctx.moveTo(fs * 0.98, 0);
        ctx.bezierCurveTo(fs * 0.65, -fs * 0.54, -fs * 0.38, -fs * 0.48, -fs * 0.88, -fs * 0.08);
        ctx.lineTo(-fs * 0.88, fs * 0.08);
        ctx.bezierCurveTo(-fs * 0.38, fs * 0.48, fs * 0.65, fs * 0.54, fs * 0.98, 0);
        ctx.closePath();
        ctx.fill();

        // Natural soft anatomical stripe & gill highlight clipped to body
        ctx.save();
        ctx.clip();
        ctx.fillStyle = f.pal.stripe;
        ctx.beginPath();
        ctx.ellipse(-fs * 0.05, 0, fs * 0.14, fs * 0.55, 0.15, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.beginPath();
        ctx.ellipse(fs * 0.15, -fs * 0.16, fs * 0.55, fs * 0.14, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Realistic dark-rimmed eye
        ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
        ctx.beginPath(); ctx.arc(fs * 0.58, -fs * 0.08, fs * 0.11, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
        ctx.beginPath(); ctx.arc(fs * 0.61, -fs * 0.11, fs * 0.04, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }

      // 5. Realistic Seabed: Swaying Kelp Blades + Textured Sand + Shaded Shells + Natural Crabs
      ctx.save();
      // Tapered natural kelp fronds swaying in underwater current
      for (let i = 0; i < 8; i++) {
        const sx = w * (0.06 + i * 0.125);
        const sh = (42 + (i % 3) * 22) * unit;
        const sway = Math.sin(now * 0.0014 + i * 1.1) * 14 * unit;
        const kelpG = ctx.createLinearGradient(sx, sandY, sx + sway, sandY - sh);
        kelpG.addColorStop(0, 'rgba(15, 68, 52, 0.85)');
        kelpG.addColorStop(0.6, 'rgba(26, 110, 82, 0.65)');
        kelpG.addColorStop(1, 'rgba(52, 152, 112, 0.35)');
        ctx.fillStyle = kelpG;
        ctx.beginPath();
        ctx.moveTo(sx - 3.5 * unit, sandY + 8);
        ctx.quadraticCurveTo(sx + sway * 0.6 - 5 * unit, sandY - sh * 0.5, sx + sway, sandY - sh);
        ctx.quadraticCurveTo(sx + sway * 0.6 + 4 * unit, sandY - sh * 0.5, sx + 3.5 * unit, sandY + 8);
        ctx.closePath();
        ctx.fill();
      }

      // Textured realistic underwater sand floor with subtle blue-depth tint
      const sandG = ctx.createLinearGradient(0, sandY - 10, 0, h);
      sandG.addColorStop(0, '#9c8c6c');
      sandG.addColorStop(0.35, '#7c6e52');
      sandG.addColorStop(1, '#3d372b');
      ctx.fillStyle = sandG;
      ctx.beginPath();
      ctx.moveTo(0, sandY);
      ctx.quadraticCurveTo(w * 0.28, sandY - 12 * unit, w * 0.55, sandY + 4 * unit);
      ctx.quadraticCurveTo(w * 0.82, sandY + 12 * unit, w, sandY - 5 * unit);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();

      // Subtle dappled caustic sunlight ripples across the sand
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.14)';
      ctx.lineWidth = 2 * unit;
      for (let c = 0; c < 4; c++) {
        const cxS = w * (0.14 + c * 0.24) + Math.sin(now * 0.0012 + c) * 14;
        ctx.beginPath();
        ctx.ellipse(cxS, sandY + (12 + (c % 2) * 8) * unit, 26 * unit, 4 * unit, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Shaded Natural Ribbed Shells with soft contact shadows
      for (const sh of oc.shells) {
        const sx = sh.x * w, sy = sandY + 11 * unit, sr = 9.5 * sh.scale * unit;
        ctx.fillStyle = 'rgba(15, 18, 22, 0.35)';
        ctx.beginPath(); ctx.ellipse(sx, sy + 2, sr * 1.1, sr * 0.3, 0, 0, Math.PI * 2); ctx.fill();
        const shG = ctx.createRadialGradient(sx - sr * 0.2, sy - sr * 0.4, 1, sx, sy, sr);
        shG.addColorStop(0, sh.color1);
        shG.addColorStop(1, sh.color2);
        ctx.fillStyle = shG;
        ctx.beginPath(); ctx.arc(sx, sy, sr, Math.PI, 0); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = 'rgba(40, 30, 24, 0.3)';
        ctx.lineWidth = 0.9;
        for (let r = -2; r <= 2; r++) {
          ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + r * sr * 0.4, sy - sr * 0.88); ctx.stroke();
        }
      }

      // Natural Mottled Reef Crabs (realistic muted terracotta carapace + segmented legs, no cartoon eyes)
      for (const cr of oc.crabs) {
        if (isPlaying) {
          cr.phase += 0.09;
          cr.x += cr.dir * cr.speed;
          if (cr.x > 0.86) cr.dir = -1;
          if (cr.x < 0.14) cr.dir = 1;
        }
        const cxC = cr.x * w, cyC = sandY + 8 * unit, cs = 8.5 * unit;
        const legMove = Math.sin(cr.phase) * 2 * unit;
        // Ground contact shadow
        ctx.fillStyle = 'rgba(12, 16, 22, 0.38)';
        ctx.beginPath(); ctx.ellipse(cxC, cyC + cs * 0.45, cs * 1.3, cs * 0.35, 0, 0, Math.PI * 2); ctx.fill();
        // Articulated legs & realistic pincers
        ctx.strokeStyle = '#9a3412';
        ctx.lineWidth = 1.4 * unit;
        for (let lg = -1; lg <= 1; lg += 2) {
          for (let k = 0; k < 3; k++) {
            ctx.beginPath();
            ctx.moveTo(cxC + lg * cs * 0.68, cyC + k * 1.6);
            ctx.lineTo(cxC + lg * cs * 1.15, cyC - cs * 0.05 + k * 2);
            ctx.lineTo(cxC + lg * cs * 1.38, cyC + cs * 0.48 + (k % 2 === 0 ? legMove : -legMove));
            ctx.stroke();
          }
          ctx.beginPath();
          ctx.moveTo(cxC + lg * cs * 0.65, cyC - cs * 0.15);
          ctx.lineTo(cxC + lg * cs * 1.12, cyC - cs * 0.72 - Math.abs(legMove) * 0.3);
          ctx.stroke();
          ctx.fillStyle = '#b45309';
          ctx.beginPath(); ctx.ellipse(cxC + lg * cs * 1.16, cyC - cs * 0.76 - Math.abs(legMove) * 0.3, cs * 0.32, cs * 0.2, lg * 0.4, 0, Math.PI * 2); ctx.fill();
        }
        const crG = ctx.createRadialGradient(cxC - cs * 0.2, cyC - cs * 0.25, 1, cxC, cyC, cs);
        crG.addColorStop(0, '#c2542d');
        crG.addColorStop(0.65, '#8c3318');
        crG.addColorStop(1, '#4a1b0c');
        ctx.fillStyle = crG;
        ctx.beginPath(); ctx.ellipse(cxC, cyC, cs, cs * 0.58, 0, 0, Math.PI * 2); ctx.fill();
        // Small realistic dark eyes
        ctx.fillStyle = '#0f172a';
        ctx.beginPath(); ctx.arc(cxC - cs * 0.28, cyC - cs * 0.45, cs * 0.1, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(cxC + cs * 0.28, cyC - cs * 0.45, cs * 0.1, 0, Math.PI * 2); ctx.fill();
      }

      // 6. Realistic Glossy Refractive Bubbles
      for (const bb of oc.bubbles) {
        if (isPlaying) {
          bb.y -= bb.speed;
          bb.wobble += 0.035;
          if (bb.y < -0.05) { bb.y = 0.90; bb.x = Math.random(); }
        }
        const bx = bb.x * w + Math.sin(bb.wobble) * 5 * unit;
        const by = bb.y * h;
        const br = bb.r * unit;
        const bgG = ctx.createRadialGradient(bx - br * 0.3, by - br * 0.3, br * 0.1, bx, by, br);
        bgG.addColorStop(0, 'rgba(255, 255, 255, 0.35)');
        bgG.addColorStop(0.7, 'rgba(125, 211, 252, 0.08)');
        bgG.addColorStop(1, 'rgba(186, 230, 253, 0.42)');
        ctx.fillStyle = bgG;
        ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
        ctx.beginPath(); ctx.arc(bx - br * 0.32, by - br * 0.32, Math.max(0.8, br * 0.22), 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
      return;
    }

    if (mode === 'racer') {
      const r = this.racer;
      const horizonY = h * 0.34;
      const roadH = h - horizonY;
      const cx = w / 2;
      const topHalfW = w * 0.06;
      const botHalfW = w * 0.44;
      const unit = Math.max(0.85, Math.min(w, h) / 360);
      const speed = isPlaying ? (0.0028 + bass * 0.0008) : 0;
      r.scroll = (r.scroll + speed) % 1;

      const project = (z, laneNorm) => {
        // z in (0.02..1): 0 = horizon, 1 = bottom near camera
        const p = Math.pow(z, 1.75);
        const y = horizonY + p * roadH;
        const halfW = topHalfW + p * (botHalfW - topHalfW);
        const x = cx + laneNorm * halfW;
        return { x, y, halfW, scale: (0.24 + p * 1.2) * unit };
      };

      // 1. Retro Synthwave Horizon Sun & Glow
      ctx.save();
      const sunR = Math.min(w, h) * 0.13;
      const sunGrad = ctx.createLinearGradient(cx, horizonY - sunR * 1.3, cx, horizonY);
      sunGrad.addColorStop(0, '#fbbf24');
      sunGrad.addColorStop(0.55, '#ff6ea8');
      sunGrad.addColorStop(1, '#7c3aed');
      ctx.fillStyle = sunGrad;
      ctx.shadowColor = '#ff6ea8';
      ctx.shadowBlur = 24;
      ctx.beginPath();
      ctx.arc(cx, horizonY - sunR * 0.12, sunR, Math.PI, 0);
      ctx.fill();
      ctx.restore();

      // Horizon line
      ctx.save();
      ctx.strokeStyle = '#ff6ea8';
      ctx.lineWidth = 2;
      ctx.shadowColor = '#ff6ea8';
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.moveTo(0, horizonY);
      ctx.lineTo(w, horizonY);
      ctx.stroke();

      // 2. Perspective Colorful Neon Highway Lines
      // Horizontal scrolling speed lines
      const hLines = 12;
      for (let i = 0; i < hLines; i++) {
        const z = ((i / hLines) + r.scroll) % 1;
        if (z < 0.03) continue;
        const pr = project(z, 0);
        const hue = (i * 32 + this.phase * 40) % 360;
        ctx.strokeStyle = `hsla(${hue}, 95%, 64%, ${0.22 + z * 0.55})`;
        ctx.lineWidth = 1 + z * 1.6;
        ctx.shadowColor = `hsl(${hue}, 95%, 60%)`;
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.moveTo(cx - pr.halfW, pr.y);
        ctx.lineTo(cx + pr.halfW, pr.y);
        ctx.stroke();
      }

      // Outer road edges (pink & cyan)
      const edges = [
        { lane: -1, color: '#ff6ea8', width: 3 },
        { lane: 1, color: '#38e8ff', width: 3 },
        { lane: -0.333, color: '#a78bfa', width: 1.6, dash: true },
        { lane: 0.333, color: '#4cff88', width: 1.6, dash: true },
      ];
      for (const e of edges) {
        const p0 = project(0.01, e.lane);
        const p1 = project(1.0, e.lane);
        ctx.strokeStyle = e.color;
        ctx.lineWidth = e.width;
        ctx.shadowColor = e.color;
        ctx.shadowBlur = 12;
        if (e.dash) ctx.setLineDash([10, 12]);
        else ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.restore();

      // 3. Roadside Pixel Trees rushing past (freeze when paused)
      if (isPlaying && r.trees.length < 14 && Math.random() < 0.032) {
        const side = Math.random() < 0.5 ? -1 : 1;
        r.trees.push({
          z: 0.04,
          side,
          offset: 1.22 + Math.random() * 0.42,
          color: side < 0 ? '#4cff88' : '#38e8ff',
        });
      }
      ctx.save();
      for (let i = r.trees.length - 1; i >= 0; i--) {
        const tr = r.trees[i];
        if (isPlaying) {
          tr.z += speed * 1.0;
          if (tr.z > 1.08) { r.trees.splice(i, 1); continue; }
        }
        const pr = project(tr.z, tr.side * tr.offset);
        const th = 42 * pr.scale;
        const tw = 20 * pr.scale;
        ctx.globalAlpha = Math.min(1, tr.z * 2.2);
        // Trunk
        ctx.fillStyle = '#a855f7';
        ctx.fillRect(pr.x - tw * 0.14, pr.y - th * 0.35, tw * 0.28, th * 0.35);
        // Retro layered pixel pine tree
        ctx.fillStyle = tr.color;
        ctx.shadowColor = tr.color;
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.moveTo(pr.x, pr.y - th);
        ctx.lineTo(pr.x - tw * 0.65, pr.y - th * 0.3);
        ctx.lineTo(pr.x + tw * 0.65, pr.y - th * 0.3);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      // 4. Musical Notes on the 3 lanes approaching the car (freeze when paused)
      const noteColors = ['#ff6ea8', '#fbbf24', '#38e8ff', '#4cff88', '#a78bfa'];
      const noteGlyphs = ['♪', '♫', '♬'];
      if (isPlaying && r.notes.length < 6 && Math.random() < (0.018 + this.beatPulse * 0.028)) {
        const laneIdx = [-1, 0, 1][Math.floor(Math.random() * 3)];
        r.notes.push({
          z: 0.05,
          lane: laneIdx,
          color: noteColors[Math.floor(Math.random() * noteColors.length)],
          glyph: noteGlyphs[Math.floor(Math.random() * noteGlyphs.length)],
        });
      }

      // Auto-steer car toward the closest incoming note (only while moving)
      if (isPlaying) {
        let nearestNote = null;
        for (const n of r.notes) {
          if (n.z > 0.18 && n.z < 0.88 && (!nearestNote || n.z > nearestNote.z)) {
            nearestNote = n;
          }
        }
        if (nearestNote) {
          r.targetLane = nearestNote.lane;
        }
        r.carLane += (r.targetLane - r.carLane) * 0.075;
      }

      // Update & draw road notes + collision check with car
      const carZ = 0.85;
      ctx.save();
      for (let i = r.notes.length - 1; i >= 0; i--) {
        const n = r.notes[i];
        if (isPlaying) {
          n.z += speed * 0.95;
        }
        const laneNorm = n.lane * 0.66;
        const pr = project(n.z, laneNorm);

        // Collision!
        if (isPlaying && n.z >= carZ - 0.06 && n.z <= carZ + 0.08 && Math.abs(r.carLane - n.lane) < 0.45) {
          for (let s = 0; s < 10; s++) {
            const ang = Math.random() * Math.PI * 2;
            const sp = (1.8 + Math.random() * 3.8) * unit;
            r.sparks.push({
              x: pr.x,
              y: pr.y - 10 * pr.scale,
              vx: Math.cos(ang) * sp,
              vy: Math.sin(ang) * sp - 1.2 * unit,
              color: n.color,
              life: 1,
            });
          }
          r.notes.splice(i, 1);
          continue;
        }
        if (n.z > 1.06) { r.notes.splice(i, 1); continue; }

        ctx.globalAlpha = Math.min(1, n.z * 2.4);
        ctx.font = `700 ${Math.round(28 * pr.scale)}px "Segoe UI Symbol", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = n.color;
        ctx.shadowColor = n.color;
        ctx.shadowBlur = 14 * unit;
        ctx.fillText(n.glyph, pr.x, pr.y - 13 * pr.scale);
      }
      ctx.restore();

      // 5. Colorful Pixel Music Car (shifts left / center / right to catch notes)
      const carPr = project(carZ, r.carLane * 0.66);
      const cw = 52 * carPr.scale;
      const ch = 25 * carPr.scale;
      const cxCar = carPr.x;
      const cyCar = carPr.y;

      ctx.save();
      // Underglow
      ctx.fillStyle = 'rgba(255, 110, 168, 0.32)';
      ctx.shadowColor = '#ff6ea8';
      ctx.shadowBlur = 18 * unit;
      ctx.fillRect(cxCar - cw * 0.56, cyCar - 3 * unit, cw * 1.12, 6 * unit);

      // Pixel car body (gradient neon pink-purple)
      const carGrad = ctx.createLinearGradient(cxCar - cw / 2, cyCar - ch, cxCar + cw / 2, cyCar);
      carGrad.addColorStop(0, '#ff6ea8');
      carGrad.addColorStop(0.5, '#a78bfa');
      carGrad.addColorStop(1, '#38e8ff');
      ctx.fillStyle = carGrad;
      ctx.shadowColor = '#38e8ff';
      ctx.shadowBlur = 12 * unit;
      ctx.fillRect(cxCar - cw / 2, cyCar - ch * 0.58, cw, ch * 0.58);
      // Cabin top
      ctx.fillStyle = '#1e1b4b';
      ctx.fillRect(cxCar - cw * 0.34, cyCar - ch, cw * 0.68, ch * 0.45);
      // Rear window glow
      ctx.fillStyle = '#38e8ff';
      ctx.fillRect(cxCar - cw * 0.28, cyCar - ch * 0.9, cw * 0.56, ch * 0.26);
      // Glowing pixel taillights
      ctx.fillStyle = '#ff2a5f';
      ctx.shadowColor = '#ff2a5f';
      ctx.shadowBlur = 10 * unit;
      ctx.fillRect(cxCar - cw * 0.44, cyCar - ch * 0.42, cw * 0.18, ch * 0.18);
      ctx.fillRect(cxCar + cw * 0.26, cyCar - ch * 0.42, cw * 0.18, ch * 0.18);
      // Emblem musical note on rear
      ctx.shadowBlur = 6 * unit;
      ctx.fillStyle = '#fef08a';
      ctx.font = `700 ${Math.max(10, Math.round(13 * carPr.scale))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('♪', cxCar, cyCar - ch * 0.18);
      ctx.restore();

      // 6. Collision Spark Particles
      ctx.save();
      const sparkSz = Math.max(4, 5 * unit);
      for (let i = r.sparks.length - 1; i >= 0; i--) {
        const sp = r.sparks[i];
        if (isPlaying) {
          sp.x += sp.vx;
          sp.y += sp.vy;
          sp.vy += 0.12 * unit;
          sp.life -= 0.035;
          if (sp.life <= 0) { r.sparks.splice(i, 1); continue; }
        }
        ctx.globalAlpha = sp.life;
        ctx.fillStyle = sp.color;
        ctx.shadowColor = sp.color;
        ctx.shadowBlur = 8 * unit;
        ctx.fillRect(sp.x - sparkSz / 2, sp.y - sparkSz / 2, sparkSz, sparkSz);
      }
      ctx.restore();

      if (!isPlaying) {
        this.drawPixelPause(ctx, w, h);
      }
    }
  }

  drawPixelPause(ctx, w, h) {
    const letters = [
      {
        color: '#ff6ea8',
        rows: [
          '11110',
          '10001',
          '10001',
          '11110',
          '10000',
          '10000',
          '10000',
        ],
      },
      {
        color: '#fbbf24',
        rows: [
          '01110',
          '10001',
          '10001',
          '11111',
          '10001',
          '10001',
          '10001',
        ],
      },
      {
        color: '#4cff88',
        rows: [
          '10001',
          '10001',
          '10001',
          '10001',
          '10001',
          '10001',
          '01110',
        ],
      },
      {
        color: '#38e8ff',
        rows: [
          '01111',
          '10000',
          '10000',
          '01110',
          '00001',
          '00001',
          '11110',
        ],
      },
      {
        color: '#a78bfa',
        rows: [
          '11111',
          '10000',
          '10000',
          '11110',
          '10000',
          '10000',
          '11111',
        ],
      },
    ];

    const px = Math.max(4, Math.round(Math.min(w, h) / 54));
    const letterCols = 5;
    const letterRows = 7;
    const gapCols = 2;
    const totalCols = letters.length * letterCols + (letters.length - 1) * gapCols;
    const totalW = totalCols * px;
    const totalH = letterRows * px;
    const startX = Math.round((w - totalW) / 2);
    const startY = Math.round((h - totalH) / 2);

    const pulse = 0.78 + 0.22 * Math.sin(performance.now() * 0.0045);

    ctx.save();
    // Retro dark translucent frame behind PAUSE
    const padX = px * 3;
    const padY = px * 2.2;
    ctx.fillStyle = 'rgba(8, 10, 20, 0.76)';
    ctx.fillRect(startX - padX, startY - padY, totalW + padX * 2, totalH + padY * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = Math.max(2, Math.round(px * 0.45));
    ctx.strokeRect(startX - padX, startY - padY, totalW + padX * 2, totalH + padY * 2);

    ctx.globalAlpha = pulse;
    letters.forEach((lt, li) => {
      const ox = startX + li * (letterCols + gapCols) * px;
      for (let r = 0; r < letterRows; r++) {
        for (let c = 0; c < letterCols; c++) {
          if (lt.rows[r][c] !== '1') continue;
          const x = ox + c * px;
          const y = startY + r * px;
          // Crisp dark pixel drop shadow
          ctx.shadowBlur = 0;
          ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
          ctx.fillRect(x + Math.max(2, px * 0.3), y + Math.max(2, px * 0.3), px - 1, px - 1);
          // Vibrant neon pixel block
          ctx.fillStyle = lt.color;
          ctx.shadowColor = lt.color;
          ctx.shadowBlur = 12;
          ctx.fillRect(x, y, px - 1, px - 1);
          // 8-bit top highlight bevel
          ctx.shadowBlur = 0;
          ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
          ctx.fillRect(x, y, px - 1, Math.max(1.5, px * 0.25));
        }
      }
    });
    ctx.restore();
  }

  _ensureSolarAssets(w, h) {
    // 1. Pre-generate high-detail 256x128 seamless equirectangular textures for all 8 planets
    if (!this.planetTextures) {
      const makeTex = (drawFn) => {
        const c = document.createElement('canvas');
        c.width = 256;
        c.height = 128;
        const g = c.getContext('2d');
        drawFn(g, 256, 128);
        return c;
      };
      // Deterministic PRNG so textures always look consistently crafted
      const prng = (seed) => {
        let s = seed >>> 0;
        return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
      };
      // Helper to draw wrapped features across the horizontal seam (x=0 / x=W)
      const wrapDraw = (W, fn) => { fn(0); fn(-W); fn(W); };

      this.planetTextures = {
        Mercury: makeTex((g, W, H) => {
          const rnd = prng(101);
          const bg = g.createLinearGradient(0, 0, 0, H);
          bg.addColorStop(0, '#9c9690'); bg.addColorStop(0.5, '#b8b2aa'); bg.addColorStop(1, '#857f79');
          g.fillStyle = bg; g.fillRect(0, 0, W, H);
          // Stippled rocky regolith basins
          for (let i = 0; i < 160; i++) {
            const x = rnd() * W, y = rnd() * H, r = 3 + rnd() * 14;
            g.fillStyle = rnd() < 0.5 ? 'rgba(72,66,62,0.22)' : 'rgba(220,215,210,0.18)';
            wrapDraw(W, (ox) => { g.beginPath(); g.arc(x + ox, y, r, 0, Math.PI * 2); g.fill(); });
          }
          // Detailed shaded impact craters
          for (let i = 0; i < 42; i++) {
            const x = rnd() * W, y = 10 + rnd() * (H - 20), r = 2 + rnd() * 7.5;
            wrapDraw(W, (ox) => {
              g.fillStyle = 'rgba(55,50,46,0.45)';
              g.beginPath(); g.arc(x + ox, y, r, 0, Math.PI * 2); g.fill();
              g.strokeStyle = 'rgba(235,230,224,0.38)';
              g.lineWidth = 1;
              g.beginPath(); g.arc(x + ox + 0.8, y + 0.6, r, 0, Math.PI * 2); g.stroke();
            });
          }
        }),

        Venus: makeTex((g, W, H) => {
          const rnd = prng(202);
          const bg = g.createLinearGradient(0, 0, 0, H);
          bg.addColorStop(0, '#d99b43'); bg.addColorStop(0.25, '#f5d282');
          bg.addColorStop(0.5, '#fae2a0'); bg.addColorStop(0.75, '#e6b25c'); bg.addColorStop(1, '#c2812e');
          g.fillStyle = bg; g.fillRect(0, 0, W, H);
          // Thick swirling sulfuric-acid cloud chevrons
          for (let i = 0; i < 48; i++) {
            const y = rnd() * H, h = 4 + rnd() * 10;
            g.fillStyle = rnd() < 0.5 ? 'rgba(255,248,220,0.24)' : 'rgba(180,108,32,0.22)';
            g.beginPath();
            for (let x = 0; x <= W; x += 8) {
              const wy = y + Math.sin((x / W) * Math.PI * 4 + i) * 6;
              if (x === 0) g.moveTo(x, wy); else g.lineTo(x, wy);
            }
            for (let x = W; x >= 0; x -= 8) {
              const wy = y + h + Math.sin((x / W) * Math.PI * 4 + i + 0.6) * 6;
              g.lineTo(x, wy);
            }
            g.closePath(); g.fill();
          }
        }),

        Earth: makeTex((g, W, H) => {
          const rnd = prng(303);
          // Deep ocean base
          const bg = g.createLinearGradient(0, 0, 0, H);
          bg.addColorStop(0, '#1e3a8a'); bg.addColorStop(0.2, '#1d4ed8');
          bg.addColorStop(0.5, '#0284c7'); bg.addColorStop(0.8, '#1d4ed8'); bg.addColorStop(1, '#1e3a8a');
          g.fillStyle = bg; g.fillRect(0, 0, W, H);
          // Realistic multi-lobe continents (green lowlands + warm desert interiors)
          const blobs = [
            { x: 48, y: 44, rx: 32, ry: 20 }, { x: 72, y: 66, rx: 18, ry: 24 },
            { x: 142, y: 38, rx: 44, ry: 22 }, { x: 158, y: 68, rx: 24, ry: 22 },
            { x: 218, y: 52, rx: 28, ry: 18 }, { x: 210, y: 86, rx: 20, ry: 12 },
          ];
          for (const b of blobs) {
            wrapDraw(W, (ox) => {
              // Lush green landmass
              g.fillStyle = '#22a055';
              g.beginPath(); g.ellipse(b.x + ox, b.y, b.rx, b.ry, 0.2, 0, Math.PI * 2); g.fill();
              // Coastal lighter green & arid tan highland interior
              g.fillStyle = '#4ade80';
              g.beginPath(); g.ellipse(b.x + ox - 4, b.y - 3, b.rx * 0.68, b.ry * 0.62, -0.1, 0, Math.PI * 2); g.fill();
              g.fillStyle = '#ca9a54';
              g.beginPath(); g.ellipse(b.x + ox + 4, b.y + 2, b.rx * 0.42, b.ry * 0.36, 0.3, 0, Math.PI * 2); g.fill();
            });
          }
          // Polar ice caps
          g.fillStyle = 'rgba(248, 250, 252, 0.92)';
          g.fillRect(0, 0, W, 10);
          g.fillRect(0, H - 10, W, 10);
          // Wispy swirling white cloud cover
          for (let i = 0; i < 42; i++) {
            const x = rnd() * W, y = 12 + rnd() * (H - 24);
            const rx = 10 + rnd() * 24, ry = 2.5 + rnd() * 5.5;
            g.fillStyle = `rgba(255, 255, 255, ${0.22 + rnd() * 0.34})`;
            wrapDraw(W, (ox) => { g.beginPath(); g.ellipse(x + ox, y, rx, ry, (rnd() - 0.5) * 0.4, 0, Math.PI * 2); g.fill(); });
          }
        }),

        Mars: makeTex((g, W, H) => {
          const rnd = prng(404);
          const bg = g.createLinearGradient(0, 0, 0, H);
          bg.addColorStop(0, '#c85a32'); bg.addColorStop(0.5, '#e07244'); bg.addColorStop(1, '#a84220');
          g.fillStyle = bg; g.fillRect(0, 0, W, H);
          // Dark basaltic plains & Valles Marineris canyon tones
          for (let i = 0; i < 36; i++) {
            const x = rnd() * W, y = 14 + rnd() * (H - 28), rx = 10 + rnd() * 26, ry = 5 + rnd() * 14;
            g.fillStyle = rnd() < 0.6 ? 'rgba(110, 36, 18, 0.36)' : 'rgba(245, 160, 100, 0.25)';
            wrapDraw(W, (ox) => { g.beginPath(); g.ellipse(x + ox, y, rx, ry, (rnd() - 0.5) * 0.6, 0, Math.PI * 2); g.fill(); });
          }
          // Bright polar ice caps
          g.fillStyle = 'rgba(255, 245, 238, 0.88)';
          g.fillRect(0, 0, W, 8);
          g.fillRect(0, H - 7, W, 7);
        }),

        Jupiter: makeTex((g, W, H) => {
          const rnd = prng(505);
          // 14+ finely blended atmospheric cloud belts & zones
          const bands = [
            [0.00, '#8c6d53'], [0.08, '#c9a682'], [0.16, '#9c5230'], [0.24, '#f5e1c3'],
            [0.33, '#c46b3b'], [0.42, '#fae8cc'], [0.50, '#d99058'], [0.58, '#a64d2b'],
            [0.67, '#f7e4c6'], [0.76, '#b86238'], [0.85, '#d6b08a'], [0.93, '#7d5a42'], [1.00, '#634634'],
          ];
          const bg = g.createLinearGradient(0, 0, 0, H);
          bands.forEach(([s, c]) => bg.addColorStop(s, c));
          g.fillStyle = bg; g.fillRect(0, 0, W, H);
          // Turbulent wavy festoons & eddies along belt boundaries
          for (let i = 0; i < 38; i++) {
            const y = 8 + rnd() * (H - 16), amp = 1.5 + rnd() * 3.5;
            g.strokeStyle = rnd() < 0.5 ? 'rgba(255,244,224,0.28)' : 'rgba(128,54,26,0.28)';
            g.lineWidth = 1.5 + rnd() * 2.5;
            g.beginPath();
            for (let x = 0; x <= W; x += 6) {
              const wy = y + Math.sin((x / W) * Math.PI * 6 + i * 1.7) * amp;
              if (x === 0) g.moveTo(x, wy); else g.lineTo(x, wy);
            }
            g.stroke();
          }
          // Iconic Great Red Spot with pale cream collar
          wrapDraw(W, (ox) => {
            g.fillStyle = 'rgba(255, 238, 212, 0.72)';
            g.beginPath(); g.ellipse(110 + ox, 82, 22, 13, 0, 0, Math.PI * 2); g.fill();
            const spotG = g.createRadialGradient(110 + ox, 82, 2, 110 + ox, 82, 17);
            spotG.addColorStop(0, '#e05336'); spotG.addColorStop(0.65, '#c43e22'); spotG.addColorStop(1, '#8c2b16');
            g.fillStyle = spotG;
            g.beginPath(); g.ellipse(110 + ox, 82, 17, 9.5, 0, 0, Math.PI * 2); g.fill();
          });
        }),

        Saturn: makeTex((g, W, H) => {
          const bands = [
            [0.00, '#8f7e5e'], [0.12, '#cbb88c'], [0.26, '#e8d7a8'], [0.40, '#f5e7be'],
            [0.52, '#dfc68e'], [0.65, '#f2e2b6'], [0.78, '#c9b07c'], [0.90, '#a38d63'], [1.00, '#786747'],
          ];
          const bg = g.createLinearGradient(0, 0, 0, H);
          bands.forEach(([s, c]) => bg.addColorStop(s, c));
          g.fillStyle = bg; g.fillRect(0, 0, W, H);
          // Delicate silky atmospheric streaks
          for (let y = 10; y < H - 10; y += 7) {
            g.fillStyle = y % 14 === 0 ? 'rgba(255,250,232,0.16)' : 'rgba(148,118,68,0.14)';
            g.fillRect(0, y, W, 3);
          }
        }),

        Uranus: makeTex((g, W, H) => {
          const bg = g.createLinearGradient(0, 0, 0, H);
          bg.addColorStop(0, '#a5f3fc'); bg.addColorStop(0.22, '#67e8f9');
          bg.addColorStop(0.55, '#22d3ee'); bg.addColorStop(0.85, '#0891b2'); bg.addColorStop(1, '#155e75');
          g.fillStyle = bg; g.fillRect(0, 0, W, H);
          // Subtle pale cyan methane haze bands
          for (let y = 16; y < H - 16; y += 14) {
            g.fillStyle = 'rgba(236, 254, 255, 0.14)';
            g.fillRect(0, y, W, 5);
          }
        }),

        Neptune: makeTex((g, W, H) => {
          const rnd = prng(808);
          const bg = g.createLinearGradient(0, 0, 0, H);
          bg.addColorStop(0, '#1e3a8a'); bg.addColorStop(0.25, '#2563eb');
          bg.addColorStop(0.5, '#3b82f6'); bg.addColorStop(0.75, '#1d4ed8'); bg.addColorStop(1, '#172554');
          g.fillStyle = bg; g.fillRect(0, 0, W, H);
          // High-speed banded methane winds
          for (let y = 12; y < H - 12; y += 10) {
            g.fillStyle = y % 20 === 0 ? 'rgba(147, 197, 253, 0.20)' : 'rgba(15, 23, 82, 0.22)';
            g.fillRect(0, y, W, 4);
          }
          // Great Dark Spot + bright white high-altitude methane cirrus streaks
          wrapDraw(W, (ox) => {
            g.fillStyle = 'rgba(15, 23, 66, 0.62)';
            g.beginPath(); g.ellipse(150 + ox, 76, 15, 8, 0, 0, Math.PI * 2); g.fill();
            g.fillStyle = 'rgba(224, 242, 254, 0.72)';
            g.beginPath(); g.ellipse(152 + ox, 66, 12, 2.2, 0.1, 0, Math.PI * 2); g.fill();
          });
          for (let i = 0; i < 10; i++) {
            const x = rnd() * W, y = 20 + rnd() * (H - 40);
            g.fillStyle = 'rgba(219, 234, 254, 0.35)';
            wrapDraw(W, (ox) => { g.fillRect(x + ox, y, 10 + rnd() * 16, 1.8); });
          }
        }),
      };
    }

    // 2. Pre-generate lush Cosmic Deep-Space Night Sky (Milky Way spiral band + colorful Nebulae + rich star clusters)
    if (!this.solarBgCanvas || this.solarBgSize.w !== w || this.solarBgSize.h !== h) {
      this.solarBgSize = { w, h };
      const bg = document.createElement('canvas');
      bg.width = w;
      bg.height = h;
      const g = bg.getContext('2d');

      // Deep midnight cosmic indigo base gradient (soft vignette edge so stage blends seamlessly)
      const baseG = g.createRadialGradient(w * 0.5, h * 0.48, 0, w * 0.5, h * 0.5, Math.max(w, h) * 0.58);
      baseG.addColorStop(0, 'rgba(12, 16, 40, 0.92)');
      baseG.addColorStop(0.55, 'rgba(6, 9, 24, 0.65)');
      baseG.addColorStop(1, 'rgba(2, 3, 9, 0)');
      g.fillStyle = baseG;
      g.fillRect(0, 0, w, h);

      // Diagonal Sweeping Milky Way Galactic Band & Spiral Star-Clouds
      g.save();
      g.translate(w * 0.5, h * 0.48);
      g.rotate(-0.42);
      const bandLen = Math.hypot(w, h) * 0.72;
      const bandThick = Math.min(w, h) * 0.28;

      const mwGrad = g.createLinearGradient(0, -bandThick, 0, bandThick);
      mwGrad.addColorStop(0, 'rgba(30, 27, 75, 0)');
      mwGrad.addColorStop(0.32, 'rgba(99, 102, 241, 0.11)');
      mwGrad.addColorStop(0.5, 'rgba(196, 181, 253, 0.16)');
      mwGrad.addColorStop(0.68, 'rgba(56, 189, 248, 0.09)');
      mwGrad.addColorStop(1, 'rgba(30, 27, 75, 0)');
      g.fillStyle = mwGrad;
      g.fillRect(-bandLen, -bandThick, bandLen * 2, bandThick * 2);

      // Subtle dark cosmic dust rift along the center of the Milky Way
      const riftG = g.createLinearGradient(0, -bandThick * 0.25, 0, bandThick * 0.25);
      riftG.addColorStop(0, 'rgba(3, 4, 12, 0)');
      riftG.addColorStop(0.5, 'rgba(3, 4, 12, 0.42)');
      riftG.addColorStop(1, 'rgba(3, 4, 12, 0)');
      g.fillStyle = riftG;
      g.fillRect(-bandLen, -bandThick * 0.25, bandLen * 2, bandThick * 0.5);

      // Dense Milky Way star-dust along the galactic arm
      let s = 9091;
      const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
      const starColors = ['#ffffff', '#dbeafe', '#fef3c7', '#e9d5ff', '#bae6fd', '#fbcfe8'];
      for (let i = 0; i < 320; i++) {
        const sx = (rnd() - 0.5) * bandLen * 1.9;
        const sy = (rnd() + rnd() - 1) * bandThick * 0.95; // gaussian concentration near center
        const sr = 0.45 + rnd() * 1.15;
        g.fillStyle = starColors[Math.floor(rnd() * starColors.length)];
        g.globalAlpha = 0.18 + rnd() * 0.52;
        g.beginPath(); g.arc(sx, sy, sr, 0, Math.PI * 2); g.fill();
      }
      g.restore();

      // Colorful Distant Space Nebulae (Violet-Magenta, Teal-Cyan, Warm Rose-Gold wisps)
      const nebulae = [
        { x: w * 0.18, y: h * 0.24, r: Math.min(w, h) * 0.34, c0: 'rgba(168, 85, 247, 0.16)', c1: 'rgba(236, 72, 153, 0.08)' },
        { x: w * 0.82, y: h * 0.72, r: Math.min(w, h) * 0.36, c0: 'rgba(14, 165, 233, 0.15)', c1: 'rgba(99, 102, 241, 0.08)' },
        { x: w * 0.78, y: h * 0.20, r: Math.min(w, h) * 0.26, c0: 'rgba(244, 114, 182, 0.12)', c1: 'rgba(251, 191, 36, 0.05)' },
        { x: w * 0.22, y: h * 0.78, r: Math.min(w, h) * 0.28, c0: 'rgba(56, 189, 248, 0.12)', c1: 'rgba(139, 92, 246, 0.06)' },
      ];
      for (const nb of nebulae) {
        const ng = g.createRadialGradient(nb.x, nb.y, 0, nb.x, nb.y, nb.r);
        ng.addColorStop(0, nb.c0);
        ng.addColorStop(0.5, nb.c1);
        ng.addColorStop(1, 'rgba(0, 0, 0, 0)');
        g.fillStyle = ng;
        g.beginPath(); g.arc(nb.x, nb.y, nb.r, 0, Math.PI * 2); g.fill();
      }

      // Scattered Deep-Field Stars + occasional 4-point star diffraction flares
      let s2 = 4242;
      const rnd2 = () => { s2 = (s2 * 1664525 + 1013904223) >>> 0; return s2 / 4294967296; };
      for (let i = 0; i < 140; i++) {
        const sx = rnd2() * w, sy = rnd2() * h, sr = 0.5 + rnd2() * 1.2;
        g.globalAlpha = 0.25 + rnd2() * 0.55;
        g.fillStyle = rnd2() < 0.25 ? '#fef08a' : (rnd2() < 0.5 ? '#93c5fd' : '#ffffff');
        g.beginPath(); g.arc(sx, sy, sr, 0, Math.PI * 2); g.fill();
        if (i < 10) {
          // Subtle 4-point cosmic star sparkle on brightest stars
          g.strokeStyle = g.fillStyle;
          g.globalAlpha = 0.35;
          g.lineWidth = 0.8;
          const sp = 5 + rnd2() * 6;
          g.beginPath();
          g.moveTo(sx - sp, sy); g.lineTo(sx + sp, sy);
          g.moveTo(sx, sy - sp); g.lineTo(sx, sy + sp);
          g.stroke();
        }
      }
      this.solarBgCanvas = bg;
    }
  }
}

export function extractColorsFromImage(imgUrl) {
  return new Promise((resolve) => {
    const fallback = ['#6c5ce7', '#0ea5e9', '#ec4899'];
    if (!imgUrl) return resolve(fallback);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 24;
        canvas.height = 24;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, 24, 24);
        const data = ctx.getImageData(0, 0, 24, 24).data;

        const regions = [
          [0, 0, 12, 12],
          [12, 12, 24, 24],
          [12, 0, 24, 12],
        ];
        const colors = regions.map(([x0, y0, x1, y1]) => {
          let r = 0, g = 0, b = 0, count = 0;
          for (let y = y0; y < y1; y++) {
            for (let x = x0; x < x1; x++) {
              const i = (y * 24 + x) * 4;
              const pr = data[i], pg = data[i + 1], pb = data[i + 2];
              // Avoid pure white/black washout
              const lum = 0.299 * pr + 0.587 * pg + 0.114 * pb;
              if (lum > 18 && lum < 235) {
                r += pr; g += pg; b += pb; count++;
              }
            }
          }
          if (!count) return '#6c5ce7';
          r = Math.min(220, Math.max(35, Math.round(r / count)));
          g = Math.min(220, Math.max(35, Math.round(g / count)));
          b = Math.min(230, Math.max(45, Math.round(b / count)));
          return `rgb(${r}, ${g}, ${b})`;
        });
        resolve(colors);
      } catch (_) {
        resolve(fallback);
      }
    };
    img.onerror = () => resolve(fallback);
    img.src = imgUrl;
  });
}
