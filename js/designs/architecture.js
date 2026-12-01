/* DESIGN 01 — ARCHITECTURE
 * PV 1.1の描画をそのまま移植。図形・動き・質感の数値は変更していない。
 * （EDIT MODEの共通設定 settings は STEP 4 で接続する）
 *
 * [追加] 太陽とビルの影 / 全体の下方向への移動
 *   ・中央の四角形群を「太陽」とみなし、各ビルの足元から斜め下（画面下部の余白）へ、細い線の影を伸ばす
 *   ・影の長さ・濃さは、太陽（四角形）とビルの大きさ・音の強さに連動（すべて遅れて追従するので滑らか）
 *   ・元のファイル：backup/architecture.original.js（これに差し替えれば追加前に戻る）
 */
RV.registerDesign({
  id: 'architecture',
  name: 'ARCHITECTURE',
  order: 1,
  desc: '建物と四角形が重なり合う、静かで少し不完全な幾何学建築。',
  supports: [],   // 共通設定のうち、このデザイン固有に対応するもの（Sensitivityはエンジン側で対応）

  create(env) {
    const { clamp, follow, hash, jit } = RV.util;
    const g = RV.util.gray;
    const ctx = env.ctx;
    const GROUND = 0.74, GRAIN_ALPHA = 0.06, BG = '#050505';
    const SHIFT_Y = 0.035;   // 構成全体を下へずらす量（画面の高さに対する比）

    /* ---------- 図形定義 ---------- */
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
      sv: 0, sk: 0.8 + 0.4 * ((i * 0.618) % 1),   // 影用：遅れて追従する大きさ／ビルごとの影の長さの差
      ox: 3 + (i % 3), oy: 3 + ((i + 1) % 2) * 1.5
    }));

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

    const HLINES = [
      { y: 0.36, x1: 0.12, x2: 0.46, tau: 0.30, shade: 190, v: 0 },
      { y: 0.55, x1: 0.50, x2: 0.95, tau: 0.50, shade: 170, v: 0 },
      { y: 0.64, x1: 0.05, x2: 0.30, tau: 0.22, shade: 150, v: 0 }
    ];
    const VHANG = [0.12, 0.34, 0.61, 0.90].map((x, i) => ({ x, tau: 0.2 + i * 0.15, shade: 190 - i * 10, v: 0 }));
    const VSTAND = [0.245, 0.44, 0.865].map((x, i) => ({ x, tau: 0.25 + i * 0.2, shade: 175, v: 0 }));

    const TINY = [
      { x: 0.10, y: 0.22, t: 'sq',  s: 0.018, ph: 0.4 },
      { x: 0.90, y: 0.16, t: 'x',   s: 0.016, ph: 1.7 },
      { x: 0.14, y: 0.46, t: 'tri', s: 0.020, ph: 2.9 },
      { x: 0.86, y: 0.40, t: 'sq',  s: 0.014, ph: 4.1 },
      { x: 0.70, y: 0.07, t: 'x',   s: 0.014, ph: 5.2 },
      { x: 0.33, y: 0.08, t: 'tri', s: 0.016, ph: 3.3 }
    ].map((o) => Object.assign(o, { v: 0 }));

    let sunV = 0;   // 太陽（中央の四角形群）の大きさの強さ。ゆっくり追従

    /* ---------- グレイン ---------- */
    const GR = 128;
    const grainTile = document.createElement('canvas');
    grainTile.width = grainTile.height = GR;
    (() => {
      const gctx = grainTile.getContext('2d');
      const img = gctx.createImageData(GR, GR);
      for (let i = 0; i < GR * GR; i++) {
        const v = Math.pow(Math.random(), 3) * 255;
        img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
        img.data[i * 4 + 3] = 255;
      }
      gctx.putImageData(img, 0, 0);
    })();
    const grainPattern = ctx.createPattern(grainTile, 'repeat');
    let grainX = 0, grainY = 0, grainT = 0;

    function drawGrain(t, W, H) {
      if (t - grainT > 0.12) {
        grainT = t;
        grainX = Math.floor(Math.random() * GR);
        grainY = Math.floor(Math.random() * GR);
      }
      ctx.save();
      ctx.globalAlpha = GRAIN_ALPHA;
      ctx.translate(grainX, grainY);
      ctx.fillStyle = grainPattern;
      ctx.fillRect(-GR, -GR, W + GR, H + GR);
      ctx.restore();
    }

    /* ---------- update ---------- */
    function update(dt, frame) {
      const level = frame.level;
      const lv = (o, band, kUp, kDown) => { o.v = follow(o.v, level[band], dt, o.tau * kUp, o.tau * kDown); };
      BUILDINGS.forEach((o) => lv(o, 'low', 0.5, 2.2));
      SQUARES.forEach((o) => { lv(o, 'mid', 0.5, 2.2); o.gv = follow(o.gv, o.v, dt, 0.9, 1.6); });
      TRIANGLES.forEach((o) => { lv(o, 'high', 0.5, 2.2); o.gv = follow(o.gv, o.v, dt, 0.9, 1.6); });
      HLINES.forEach((o) => lv(o, 'high', 0.5, 2.2));
      VHANG.forEach((o) => lv(o, 'high', 0.5, 2.2));
      VSTAND.forEach((o) => lv(o, 'high', 0.5, 2.2));
      TINY.forEach((o) => { o.v = follow(o.v, level.high, dt, 0.2, 1.2); });
      // 影：ビルの大きさ・太陽の大きさに、さらに遅れて追従（余韻）
      BUILDINGS.forEach((o) => { o.sv = follow(o.sv, o.v, dt, 0.5, 1.8); });
      sunV = follow(sunV, SQUARES[0].v * 0.5 + SQUARES[1].v * 0.3 + SQUARES[2].v * 0.2, dt, 0.5, 1.6);
    }

    /* ---------- draw ---------- */
    function draw(ctx, env, frame) {
      const { W, H, BW, BX } = env;
      const t = frame.t;
      const e = frame.level.energy;
      const drift = 0.2 + e * 3;
      const amp = 0.25 + e * 2.5;
      const cxRaw = clamp((e - 0.12) / 0.5, 0, 1);
      const cx = cxRaw * cxRaw * (3 - 2 * cxRaw);
      const sc = BW / 390;
      const gy = H * GROUND;

      ctx.fillStyle = BG;
      ctx.fillRect(0, 0, W, H);
      ctx.lineWidth = 1;
      const shiftY = Math.round(H * SHIFT_Y);   // 整数にして、細い線のにじみを防ぐ
      ctx.save();
      ctx.translate(0, shiftY);
      const sunX = BX + BW / 2 + SQUARES[0].ox * BW;   // 太陽（中央の四角形）の横位置

      // 地平線
      ctx.strokeStyle = g(230, 0.5);
      ctx.beginPath();
      ctx.moveTo(0, gy + jit(50, t, amp * 0.4) + 0.5);
      ctx.lineTo(W, gy + jit(51, t, amp * 0.4) + 0.5);
      ctx.stroke();

      // 上から垂れる細い線
      ctx.beginPath();
      ctx.strokeStyle = g(190, 0.28);
      for (const l of VHANG) {
        const x = BX + l.x * BW + jit(l.x * 40, t, amp * 0.5);
        ctx.moveTo(x, -shiftY);   // 下へずらしても、画面上端から垂れる
        ctx.lineTo(x, H * (0.05 + 0.13 * l.v));
      }
      ctx.stroke();

      // 建物
      for (const b of BUILDINGS) {
        const v = b.v;
        const w = b.w * BW * (1 + 0.12 * v);
        const x = BX + b.x * BW - w / 2 + Math.sin(t * 0.25 + b.ph) * 0.01 * BW * drift + jit(b.ph, t, amp);
        const base = gy + b.gOff * H + jit(b.ph + 9, t, amp * 0.5);
        const h = H * (b.h0 + b.amp * v);
        const top = base - h;
        const off = (1 + 0.9 * v) * sc;
        const dx1 = b.ox * off, dy1 = b.oy * off;

        // 影：足元から、太陽と反対側の斜め下へ。ビルの輪郭を引き延ばしたような線（本体より薄く）
        {
          const L = H * (b.h0 + b.amp * b.sv) * (0.20 + 0.30 * sunV) * b.sk;   // 長さ（ビルの高さ・太陽の強さ・ビルごとの差）
          let dir = ((x + w / 2) - sunX) / BW * 1.3 + Math.sin(t * 0.11 + b.ph) * 0.05;   // 太陽から離れる向き
          if (Math.abs(dir) < 0.22) dir = dir < 0 ? -0.22 : 0.22;                       // 必ず斜めに
          const Lx = L * dir * 0.9, Ly = L * 0.55;
          const A = 0.08 + 0.10 * sunV + 0.07 * e;                                      // 音が強いほど少し濃く
          const y0 = base + 0.5;
          ctx.fillStyle = g(255, 0.01 + 0.025 * sunV);
          ctx.beginPath();
          ctx.moveTo(x, y0); ctx.lineTo(x + Lx, y0 + Ly); ctx.lineTo(x + w + Lx, y0 + Ly); ctx.lineTo(x + w, y0);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = g(b.shade, A);
          ctx.beginPath();
          ctx.moveTo(x, y0); ctx.lineTo(x + Lx, y0 + Ly); ctx.lineTo(x + w + Lx, y0 + Ly); ctx.lineTo(x + w, y0);
          ctx.stroke();
          ctx.strokeStyle = g(b.shade, A * 0.4);
          ctx.beginPath();
          const nh = clamp(Math.round(w / (8 * sc)), 1, 6);
          for (let k = 1; k <= nh; k++) {
            const hx = x + w * k / (nh + 1);
            ctx.moveTo(hx, y0);
            ctx.lineTo(hx + Lx, y0 + Ly);
          }
          ctx.stroke();
        }

        ctx.fillStyle = b.i % 3 === 0 ? g(200, 0.09 + 0.14 * v) : g(255, 0.02 + 0.05 * v);
        ctx.fillRect(x, top, w, h);

        ctx.strokeStyle = g(b.shade, 0.09 + 0.08 * v);
        ctx.beginPath();
        const step = H * (b.i % 2 === 0 ? 0.024 : 0.037);
        for (let y = base - step, n = 0; y > top + 2 && n < 30; y -= step, n++) {
          const yy = Math.round(y) + 0.5;
          ctx.moveTo(x, yy);
          ctx.lineTo(x + w, yy);
        }
        ctx.stroke();

        if (cx > 0.02) {
          ctx.strokeStyle = g(b.shade, 0.14 * cx);
          ctx.strokeRect(x + dx1 * 2, top - dy1 * 2, w, h);
        }
        ctx.strokeStyle = g(b.shade, 0.28);
        ctx.strokeRect(x + dx1, top - dy1, w, h);

        ctx.beginPath();
        ctx.moveTo(x + w, top);
        ctx.lineTo(x + w + dx1, top - dy1);
        ctx.stroke();

        ctx.strokeStyle = g(b.shade, 0.5 + 0.4 * v);
        ctx.strokeRect(x + 0.5, top + 0.5, w, h);

        ctx.strokeStyle = g(b.shade, 0.09);
        ctx.strokeRect(x + 0.5, base + 2.5, w, h * 0.3);
      }

      // 水平線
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

      // 入れ子の四角形
      const cxs = BX + BW / 2;
      const cys = H * 0.2;
      for (const s of SQUARES) {
        const drawSq = (v, alpha, boost) => {
          const size = s.size * BW * (1 + 0.5 * v) * (1 + 0.03 * Math.sin(t * s.spd + s.ph) * drift);
          const ang = (s.rot + Math.sin(t * s.spd + s.ph) * s.ramp * 0.3 * drift + v * s.ramp * boost) * Math.PI / 180;
          ctx.save();
          ctx.translate(cxs + s.ox * BW + jit(s.ph, t, amp * 0.6), cys + s.oy * H + jit(s.ph + 4, t, amp * 0.6));
          ctx.rotate(ang);
          ctx.strokeStyle = g(s.shade, alpha);
          ctx.strokeRect(-size / 2, -size / 2, size, size);
          ctx.restore();
        };
        if (s.ghost && cx > 0.02) drawSq(s.gv, 0.16 * cx, 1);
        drawSq(s.v, s.a * (0.7 + 0.3 * s.v), 1);
      }

      // 三角形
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

      // 地面から立つ線
      ctx.beginPath();
      ctx.strokeStyle = g(175, 0.12 + 0.2 * cx);
      for (const l of VSTAND) {
        const x = BX + l.x * BW + jit(l.x * 40 + 7, t, amp * 0.5);
        ctx.moveTo(x, gy);
        ctx.lineTo(x, gy - H * (0.04 + 0.10 * l.v));
      }
      ctx.stroke();

      // 小さな図形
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

      ctx.restore();
      drawGrain(t, W, H);
    }

    return { update, draw };
  }
});
