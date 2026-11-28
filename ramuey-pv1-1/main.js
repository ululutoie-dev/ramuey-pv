(() => {
  'use strict';

  /* ---------- 調整用パラメータ ---------- */
  const CONFIG = {
    fftSize: 1024,
    minDecibels: -90,
    maxDecibels: -25,
    attack: 0.09,        // 音が大きくなるときの追従時間(秒)
    release: 0.7,        // 音が小さくなるときの戻り時間(秒)
    peakHalfLife: 20,    // 自動ゲイン基準値の減衰半減期(秒)
    volFloor: 0.01,
    volMinPeak: 0.06,    // 小さいほど敏感
    bandFloor: 0.1,
    bandMinPeak: 0.35,
    ground: 0.74,        // 地平線の高さ(画面高さに対する比率)
    grainAlpha: 0.06,    // グレインの濃さ（0で無効）
    bg: '#050505'
  };

  const canvas = document.getElementById('stage');
  const ctx = canvas.getContext('2d');
  const startBtn = document.getElementById('start');
  const stopBtn = document.getElementById('stop');
  const msgEl = document.getElementById('msg');

  /* ---------- 画面サイズ ---------- */
  let W = 0, H = 0, BW = 0, BX = 0;
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // 縦長のステージ幅。横画面・タブレットでも構図が崩れないよう中央に寄せる
    BW = Math.min(W, H * 0.62);
    BX = (W - BW) / 2;
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 200));
  resize();

  /* ---------- 音声解析（PV 1と同じ） ---------- */
  let audioCtx = null, analyser = null, source = null, mute = null, stream = null;
  let running = false;
  let timeBuf = null, freqBuf = null;
  const peaks = {};

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const follow = (cur, target, dt, tauUp, tauDown) =>
    cur + (target - cur) * (1 - Math.exp(-dt / (target > cur ? tauUp : tauDown)));

  function gate(key, v, floor, minPeak, dt) {
    const decayed = (peaks[key] || minPeak) * Math.pow(0.5, dt / CONFIG.peakHalfLife);
    const p = (peaks[key] = Math.max(v, decayed, minPeak));
    return clamp((v - floor) / (p - floor), 0, 1);
  }

  function bandAvg(hzFrom, hzTo) {
    const binHz = audioCtx.sampleRate / CONFIG.fftSize;
    const a = Math.max(1, Math.floor(hzFrom / binHz));
    const b = Math.min(freqBuf.length - 1, Math.ceil(hzTo / binHz));
    let s = 0;
    for (let i = a; i <= b; i++) s += freqBuf[i];
    return s / ((b - a + 1) * 255);
  }

  const level = { vol: 0, low: 0, mid: 0, high: 0, energy: 0 };

  function readAudio(dt, t) {
    let tv = 0, tl = 0, tm = 0, th = 0;
    if (running && analyser) {
      analyser.getByteTimeDomainData(timeBuf);
      let s = 0;
      for (let i = 0; i < timeBuf.length; i++) {
        const x = (timeBuf[i] - 128) / 128;
        s += x * x;
      }
      const rms = Math.sqrt(s / timeBuf.length);
      analyser.getByteFrequencyData(freqBuf);
      tv = gate('vol', rms, CONFIG.volFloor, CONFIG.volMinPeak, dt);
      tl = gate('low', bandAvg(40, 250), CONFIG.bandFloor, CONFIG.bandMinPeak, dt);
      tm = gate('mid', bandAvg(250, 2000), CONFIG.bandFloor, CONFIG.bandMinPeak, dt);
      th = gate('high', bandAvg(2000, 8000), CONFIG.bandFloor, CONFIG.bandMinPeak, dt);
    } else {
      const b = 0.05 + 0.035 * Math.sin(t * 0.5); // 待機中のごく静かな呼吸
      tv = tl = tm = th = b;
    }
    const a = CONFIG.attack, r = CONFIG.release;
    level.vol = follow(level.vol, tv, dt, a, r);
    level.low = follow(level.low, tl, dt, a, r);
    level.mid = follow(level.mid, tm, dt, a, r);
    level.high = follow(level.high, th, dt, a, r);
    level.energy = follow(level.energy, tv, dt, 0.6, 1.6); // 全体の動き用（ゆっくり）
  }

  /* ---------- 図形定義 ---------- */
  const g = (v, a) => `rgba(${v},${v},${v},${a})`; // グレーのみ使用

  // 建物: [中心x, 幅, 基本高さ, 伸びしろ, 接地オフセット]  すべてステージ幅/画面高さ比
  // 間隔・高さ・接地位置をわざとそろえず、整いすぎない配置にする
  const SHADES = [235, 200, 170, 220, 150, 210, 180, 230, 160];
  const BUILDINGS = [
    [0.07, 0.08, 0.11, 0.12, 0.000],
    [0.17, 0.06, 0.19, 0.16, 0.006],
    [0.29, 0.10, 0.09, 0.09, -0.004],
    [0.38, 0.05, 0.24, 0.20, 0.010],
    [0.52, 0.09, 0.13, 0.14, 0.000],
    [0.60, 0.07, 0.17, 0.15, -0.006],
    [0.71, 0.11, 0.08, 0.08, 0.004],
    [0.82, 0.06, 0.21, 0.18, 0.000],
    [0.93, 0.07, 0.12, 0.10, 0.008]
  ].map((d, i) => ({
    x: d[0], w: d[1], h0: d[2], amp: d[3], gOff: d[4],
    tau: 0.12 + ((i * 0.37) % 0.7),
    ph: i * 1.7, v: 0, i, shade: SHADES[i],
    ox: 3 + (i % 3), oy: 3 + ((i + 1) % 2) * 1.5   // 奥行き輪郭のずらし量(px)
  }));

  // 入れ子の四角形: 個体差あり（サイズ・回転・位置・速度・残像）
  const SQUARES = [
    { size: 0.15, rot: 3,  ox: 0.000, oy: 0.000, tau: 0.18, spd: 0.31, ramp: 6,  a: 0.90, ghost: false },
    { size: 0.26, rot: -4, ox: 0.010, oy: -0.004, tau: 0.32, spd: 0.23, ramp: 9,  a: 0.65, ghost: true },
    { size: 0.38, rot: 6,  ox: -0.012, oy: 0.006, tau: 0.55, spd: 0.17, ramp: 7,  a: 0.42, ghost: false },
    { size: 0.21, rot: -9, ox: 0.035, oy: 0.020, tau: 0.75, spd: 0.27, ramp: 12, a: 0.50, ghost: true },
    { size: 0.31, rot: 11, ox: -0.040, oy: -0.015, tau: 0.42, spd: 0.13, ramp: 8,  a: 0.30, ghost: false }
  ].map((s, i) => Object.assign(s, { ph: i * 1.9, v: 0, gv: 0, shade: [235, 215, 175, 200, 150][i] }));

  const TRIANGLES = [
    { x: 0.18, y: 0.12, size: 0.12, tau: 0.25, ph: 0.8, ghost: true,  v: 0, gv: 0, shade: 210 },
    { x: 0.84, y: 0.27, size: 0.09, tau: 0.50, ph: 2.6, ghost: false, v: 0, gv: 0, shade: 170 }
  ];

  // 細い線（高音）。横線は建物の間を横切り、縦線は上から垂れる／地面から立つ
  const HLINES = [
    { y: 0.36, x1: 0.12, x2: 0.46, tau: 0.30, shade: 190, v: 0 },
    { y: 0.55, x1: 0.50, x2: 0.95, tau: 0.50, shade: 170, v: 0 },
    { y: 0.64, x1: 0.05, x2: 0.30, tau: 0.22, shade: 150, v: 0 }
  ];
  const VHANG = [0.12, 0.34, 0.61, 0.90].map((x, i) => ({ x, tau: 0.2 + i * 0.15, shade: 190 - i * 10, v: 0 }));
  const VSTAND = [0.245, 0.44, 0.865].map((x, i) => ({ x, tau: 0.25 + i * 0.2, shade: 175, v: 0 }));

  // 小さな図形（高音・音が大きいときだけ現れる）
  const TINY = [
    { x: 0.10, y: 0.22, t: 'sq',  s: 0.018, ph: 0.4 },
    { x: 0.90, y: 0.16, t: 'x',   s: 0.016, ph: 1.7 },
    { x: 0.14, y: 0.46, t: 'tri', s: 0.020, ph: 2.9 },
    { x: 0.86, y: 0.40, t: 'sq',  s: 0.014, ph: 4.1 },
    { x: 0.70, y: 0.07, t: 'x',   s: 0.014, ph: 5.2 },
    { x: 0.33, y: 0.08, t: 'tri', s: 0.016, ph: 3.3 }
  ].map((o) => Object.assign(o, { v: 0 }));

  function update(dt) {
    const lv = (o, band, kUp, kDown) => { o.v = follow(o.v, level[band], dt, o.tau * kUp, o.tau * kDown); };
    BUILDINGS.forEach((o) => lv(o, 'low', 0.5, 2.2));
    SQUARES.forEach((o) => { lv(o, 'mid', 0.5, 2.2); o.gv = follow(o.gv, o.v, dt, 0.9, 1.6); });
    TRIANGLES.forEach((o) => { lv(o, 'high', 0.5, 2.2); o.gv = follow(o.gv, o.v, dt, 0.9, 1.6); });
    HLINES.forEach((o) => lv(o, 'high', 0.5, 2.2));
    VHANG.forEach((o) => lv(o, 'high', 0.5, 2.2));
    VSTAND.forEach((o) => lv(o, 'high', 0.5, 2.2));
    TINY.forEach((o) => { o.v = follow(o.v, level.high, dt, 0.2, 1.2); });
  }

  /* ---------- ローファイ質感 ---------- */
  const hash = (a) => { const s = Math.sin(a * 12.9898) * 43758.5453; return s - Math.floor(s); };
  // 線の揺らぎ(px)：なめらかな揺れ + 低フレームレート的なコマ送りの微小なずれ
  function jit(seed, t, amp) {
    const step = Math.floor(t * 7);
    const smooth = Math.sin(t * 0.8 + seed * 3.1) * 0.5 + Math.sin(t * 1.7 + seed * 1.3) * 0.25;
    const stepped = (hash(seed * 17.3 + step) - 0.5) * 0.8;
    return (smooth + stepped) * amp;
  }

  // グレインは小さなタイルを1枚だけ作り、ずらしながら敷き詰める（軽量）
  const GR = 128;
  const grainTile = document.createElement('canvas');
  grainTile.width = grainTile.height = GR;
  (() => {
    const gctx = grainTile.getContext('2d');
    const img = gctx.createImageData(GR, GR);
    for (let i = 0; i < GR * GR; i++) {
      const v = Math.pow(Math.random(), 3) * 255; // 暗めの粒が多く、まれに明るい粒
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
    gctx.putImageData(img, 0, 0);
  })();
  const grainPattern = ctx.createPattern(grainTile, 'repeat');
  let grainX = 0, grainY = 0, grainT = 0;

  function drawGrain(t) {
    if (CONFIG.grainAlpha <= 0) return;
    if (t - grainT > 0.12) { // 約8fpsでずらす
      grainT = t;
      grainX = Math.floor(Math.random() * GR);
      grainY = Math.floor(Math.random() * GR);
    }
    ctx.save();
    ctx.globalAlpha = CONFIG.grainAlpha;
    ctx.translate(grainX, grainY);
    ctx.fillStyle = grainPattern;
    ctx.fillRect(-GR, -GR, W + GR, H + GR);
    ctx.restore();
  }

  /* ---------- 描画 ---------- */
  function draw(t) {
    const e = level.energy;
    const drift = 0.2 + e * 3;                 // 静かなときはほぼ静止
    const amp = 0.25 + e * 2.5;                // 揺らぎ(px)
    const cxRaw = clamp((e - 0.12) / 0.5, 0, 1);
    const cx = cxRaw * cxRaw * (3 - 2 * cxRaw); // 複雑さ: 音が大きいときだけ増える
    const sc = BW / 390;
    const gy = H * CONFIG.ground;

    ctx.fillStyle = CONFIG.bg;
    ctx.fillRect(0, 0, W, H);
    ctx.lineWidth = 1;

    // 地平線
    ctx.strokeStyle = g(230, 0.5);
    ctx.beginPath();
    ctx.moveTo(0, gy + jit(50, t, amp * 0.4) + 0.5);
    ctx.lineTo(W, gy + jit(51, t, amp * 0.4) + 0.5);
    ctx.stroke();

    // 上から垂れる細い線（高音）
    ctx.beginPath();
    ctx.strokeStyle = g(190, 0.28);
    for (const l of VHANG) {
      const x = BX + l.x * BW + jit(l.x * 40, t, amp * 0.5);
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H * (0.05 + 0.13 * l.v));
    }
    ctx.stroke();

    // 建物（低音）: 二重・三重の輪郭で奥行きを出す
    for (const b of BUILDINGS) {
      const v = b.v;
      const w = b.w * BW * (1 + 0.12 * v);
      const x = BX + b.x * BW - w / 2 + Math.sin(t * 0.25 + b.ph) * 0.01 * BW * drift + jit(b.ph, t, amp);
      const base = gy + b.gOff * H + jit(b.ph + 9, t, amp * 0.5);
      const h = H * (b.h0 + b.amp * v);
      const top = base - h;
      const off = (1 + 0.9 * v) * sc;          // 低音で奥行きが広がる
      const dx1 = b.ox * off, dy1 = b.oy * off;

      // 面
      ctx.fillStyle = b.i % 3 === 0 ? g(200, 0.09 + 0.14 * v) : g(255, 0.02 + 0.05 * v);
      ctx.fillRect(x, top, w, h);

      // 階の線（建物ごとに密度を変える）
      ctx.strokeStyle = g(b.shade, 0.09 + 0.08 * v);
      ctx.beginPath();
      const step = H * (b.i % 2 === 0 ? 0.024 : 0.037);
      for (let y = base - step, n = 0; y > top + 2 && n < 30; y -= step, n++) {
        const yy = Math.round(y) + 0.5;
        ctx.moveTo(x, yy);
        ctx.lineTo(x + w, yy);
      }
      ctx.stroke();

      // 奥の輪郭（3本目は音が大きいときだけ）
      if (cx > 0.02) {
        ctx.strokeStyle = g(b.shade, 0.14 * cx);
        ctx.strokeRect(x + dx1 * 2, top - dy1 * 2, w, h);
      }
      ctx.strokeStyle = g(b.shade, 0.28);
      ctx.strokeRect(x + dx1, top - dy1, w, h);

      // 手前と奥をつなぐ斜線
      ctx.beginPath();
      ctx.moveTo(x + w, top);
      ctx.lineTo(x + w + dx1, top - dy1);
      ctx.stroke();

      // 手前の輪郭
      ctx.strokeStyle = g(b.shade, 0.5 + 0.4 * v);
      ctx.strokeRect(x + 0.5, top + 0.5, w, h);

      // 薄い反射（輪郭のみ）
      ctx.strokeStyle = g(b.shade, 0.09);
      ctx.strokeRect(x + 0.5, base + 2.5, w, h * 0.3);
    }

    // 建物の間を横切る水平線（高音で長さが変わる）
    ctx.beginPath();
    ctx.strokeStyle = g(180, 0.3);
    for (const l of HLINES) {
      const y = H * l.y + jit(l.y * 30, t, amp * 0.6);
      const x1 = BX + l.x1 * BW;
      const x2 = x1 + (l.x2 - l.x1) * BW * (0.45 + 0.55 * l.v);
      ctx.moveTo(x1, y);
      ctx.lineTo(x2, y);
    }
    ctx.stroke();

    // 入れ子の四角形（中音）
    const cxs = BX + BW / 2;
    const cys = H * 0.2;
    for (const s of SQUARES) {
      const drawSq = (v, alpha, drawRotBoost) => {
        const size = s.size * BW * (1 + 0.5 * v) * (1 + 0.03 * Math.sin(t * s.spd + s.ph) * drift);
        const ang = (s.rot + Math.sin(t * s.spd + s.ph) * s.ramp * 0.3 * drift + v * s.ramp * drawRotBoost) * Math.PI / 180;
        ctx.save();
        ctx.translate(cxs + s.ox * BW + jit(s.ph, t, amp * 0.6), cys + s.oy * H + jit(s.ph + 4, t, amp * 0.6));
        ctx.rotate(ang);
        ctx.strokeStyle = g(s.shade, alpha);
        ctx.strokeRect(-size / 2, -size / 2, size, size);
        ctx.restore();
      };
      if (s.ghost && cx > 0.02) drawSq(s.gv, 0.16 * cx, 1); // 薄い残像（遅れて追従）
      drawSq(s.v, s.a * (0.7 + 0.3 * s.v), 1);
    }

    // 三角形（高音）
    for (const tr of TRIANGLES) {
      const drawTri = (v, alpha) => {
        const s = tr.size * BW * (1 + 0.8 * v);
        const h = s * 0.87;
        const x = BX + tr.x * BW + Math.sin(t * 0.22 + tr.ph) * 0.02 * BW * drift + jit(tr.ph, t, amp * 0.6);
        const y = H * tr.y + jit(tr.ph + 3, t, amp * 0.6);
        ctx.strokeStyle = g(tr.shade, alpha);
        ctx.beginPath();
        ctx.moveTo(x, y - h / 2);
        ctx.lineTo(x + s / 2, y + h / 2);
        ctx.lineTo(x - s / 2, y + h / 2);
        ctx.closePath();
        ctx.stroke();
      };
      if (tr.ghost && cx > 0.02) drawTri(tr.gv, 0.14 * cx);
      drawTri(tr.v, 0.55);
    }

    // 地面から立つ線（音が大きいとき強まる）
    ctx.beginPath();
    ctx.strokeStyle = g(175, 0.12 + 0.2 * cx);
    for (const l of VSTAND) {
      const x = BX + l.x * BW + jit(l.x * 40 + 7, t, amp * 0.5);
      ctx.moveTo(x, gy);
      ctx.lineTo(x, gy - H * (0.04 + 0.10 * l.v));
    }
    ctx.stroke();

    // 小さな図形（高音・音が大きいときだけ）
    if (cx > 0.03) {
      ctx.strokeStyle = g(200, 0.5 * cx);
      for (const o of TINY) {
        const s = o.s * BW * (1 + 0.6 * o.v);
        const x = BX + o.x * BW + Math.sin(t * 0.3 + o.ph) * 0.012 * BW * drift + jit(o.ph, t, amp * 0.5);
        const y = H * o.y + Math.cos(t * 0.27 + o.ph) * 0.006 * H * drift;
        ctx.beginPath();
        if (o.t === 'sq') {
          ctx.rect(x - s / 2, y - s / 2, s, s);
        } else if (o.t === 'tri') {
          ctx.moveTo(x, y - s * 0.5);
          ctx.lineTo(x + s * 0.5, y + s * 0.4);
          ctx.lineTo(x - s * 0.5, y + s * 0.4);
          ctx.closePath();
        } else {
          ctx.moveTo(x - s / 2, y);
          ctx.lineTo(x + s / 2, y);
          ctx.moveTo(x, y - s / 2);
          ctx.lineTo(x, y + s / 2);
        }
        ctx.stroke();
      }
    }

    drawGrain(t);
  }

  /* ---------- ループ ---------- */
  let last = performance.now(), clock = 0;
  function frame(now) {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    clock += dt;
    readAudio(dt, clock);
    update(dt);
    draw(clock);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  /* ---------- UI / マイク制御（PV 1と同じ） ---------- */
  function showMsg(text) { msgEl.textContent = text; msgEl.hidden = false; }
  function clearMsg() { msgEl.hidden = true; msgEl.textContent = ''; }

  function errorText(err) {
    switch (err && err.name) {
      case 'NotAllowedError':
      case 'SecurityError':
        return 'マイクが許可されていません。ブラウザの設定でマイクを許可してから、もう一度STARTを押してください。';
      case 'NotFoundError':
        return 'マイクが見つかりません。';
      case 'NotReadableError':
        return 'マイクを使用できません。他のアプリが使用中の可能性があります。';
      default:
        return 'マイクを開始できませんでした。';
    }
  }

  async function start() {
    clearMsg();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showMsg(window.isSecureContext
        ? 'このブラウザはマイク入力に対応していません。'
        : 'マイクの使用にはHTTPS接続が必要です。');
      return;
    }
    startBtn.disabled = true;
    try {
      // iOS Safari: AudioContextはタップの中で、await より前に作成・resume する
      const AC = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AC();
      const resumed = audioCtx.resume();

      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      });
      await resumed.catch(() => {});
      if (audioCtx.state !== 'running') await audioCtx.resume();

      source = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = CONFIG.fftSize;
      analyser.minDecibels = CONFIG.minDecibels;
      analyser.maxDecibels = CONFIG.maxDecibels;
      analyser.smoothingTimeConstant = 0.6;
      mute = audioCtx.createGain();   // Safari対策：無音のGain経由でdestinationへ
      mute.gain.value = 0;
      source.connect(analyser);
      analyser.connect(mute);
      mute.connect(audioCtx.destination);

      timeBuf = new Uint8Array(analyser.fftSize);
      freqBuf = new Uint8Array(analyser.frequencyBinCount);
      stream.getTracks().forEach((tr) => tr.addEventListener('ended', () => stop()));

      running = true;
      startBtn.hidden = true;
      stopBtn.hidden = false;
    } catch (err) {
      console.error(err);
      stop();
      showMsg(errorText(err));
    } finally {
      startBtn.disabled = false;
    }
  }

  function stop() {
    running = false;
    if (stream) { stream.getTracks().forEach((tr) => tr.stop()); stream = null; }
    if (source) { try { source.disconnect(); } catch (_) {} source = null; }
    if (analyser) { try { analyser.disconnect(); } catch (_) {} analyser = null; }
    if (mute) { try { mute.disconnect(); } catch (_) {} mute = null; }
    if (audioCtx) { audioCtx.close().catch(() => {}); audioCtx = null; }
    stopBtn.hidden = true;
    startBtn.hidden = false;
  }

  startBtn.addEventListener('click', start);
  stopBtn.addEventListener('click', stop);

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && running && audioCtx && audioCtx.state !== 'running') {
      audioCtx.resume().catch(() => {});
    }
  });
})();
