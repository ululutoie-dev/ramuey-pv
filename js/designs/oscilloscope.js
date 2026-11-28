/* DESIGN 02 — OSCILLOSCOPE（第2次調整）
 * 「雲のように見える、抽象的な不定形のアニメーション」
 * 平面的でローファイな白〜グレーのシルエットがひとつ。陰影・発光・3D表現は使わない。
 *
 * 形：複数の楕円が作る「場」(メタボール) をしきい値で塗り分ける。
 *     円同士のつなぎ目がなめらかに一体化し、ひとつの不規則なシルエットになる。
 *     しきい値は2段（外側の暗い縁／本体）だけで、グラデーションや陰影は使わない。
 *     低解像度で計算して引き伸ばすので、輪郭は少し粗く曖昧になり、描画も軽い。
 *
 * 音との対応（共通のframe.levelを使用）
 *   vol/energy : 雲全体の大きさ。最優先。上に凸のカーブで小さな変化も見えるようにし、
 *                上がりは少し遅れて、下がりはゆっくり追従する
 *   low        : ゆっくりした大きな揺れ・変形
 *   mid/high   : 輪郭の小さな出っ張りの細かな変化（控えめ）
 * 無音：基準サイズへゆっくり戻り、自律的な動きはごく小さくなる（ほぼ静止）
 */
RV.registerDesign({
  id: 'oscilloscope',
  name: 'OSCILLOSCOPE',
  order: 2,
  desc: '雲のようにも見える、白とグレーの平面的な不定形。音量で膨らみ、静けさで縮む。',
  supports: ['movement', 'complexity', 'grain', 'afterimage'],

  create(env) {
    const { clamp, follow, hash, jit } = RV.util;
    const BG = '#050505';
    const TAU = Math.PI * 2;
    const GRAIN_ALPHA = 0.06;
    const BUF_MAX_PX = 90000;          // バッファの最大画素数（小さいほど粗く・軽い）

    // 大きさの設計値
    const SIZE_BASE = 0.80;            // 無音時の基準サイズ（Rに対する倍率）
    const SIZE_RANGE = 0.58;           // 音量で増える分（最大で約1.38倍）
    const CURVE = 0.6;                 // 音量カーブ（1未満ほど小さな音量変化が大きく見える）

    // 場のしきい値
    const INF = 1.5;                   // 影響半径 / 見かけの大きさ
    const T_EDGE = 0.22;               // 外側の暗い縁
    const T_CORE = 0.40;               // 本体
    const SOFT = 0.04;                 // 輪郭のにじみ幅

    /* ---------- 形の定義 ---------- */
    // 本体：常に表示。a=角度 r=中心からの距離 s=大きさ asp=横長さ（すべてRに対する比）
    const MAIN = [
      { a: 0.0, r: 0.00, s: 0.50, asp: 1.15 },
      { a: 3.5, r: 0.38, s: 0.36, asp: 1.00 },
      { a: 0.4, r: 0.46, s: 0.33, asp: 1.20 },
      { a: 1.9, r: 0.34, s: 0.30, asp: 0.90 },
      { a: 4.9, r: 0.42, s: 0.28, asp: 1.10 },
      { a: 2.8, r: 0.50, s: 0.24, asp: 1.00 },
      { a: 5.8, r: 0.30, s: 0.26, asp: 0.95 }
    ];
    // 輪郭の小さな出っ張り：Complexityに応じて増える
    const BUMPS = 8;
    const blobs = [];
    MAIN.forEach((m, i) => blobs.push(Object.assign({ kind: 0, idx: i, vis: 1 }, m)));
    for (let i = 0; i < BUMPS; i++) {
      blobs.push({
        kind: 1, idx: i, vis: 0,
        a: (i / BUMPS) * TAU + (hash(i * 3.7) - 0.5) * 0.7,
        r: 0.62 + 0.16 * hash(i * 5.3),
        s: 0.10 + 0.07 * hash(i * 8.1),
        asp: 0.9 + 0.4 * hash(i * 2.9)
      });
    }
    blobs.forEach((b, i) => {
      b.ang = b.a;
      b.ph = i * 1.37;
      b.w = (hash(i * 6.1) - 0.5) * 0.5 + (b.kind ? 0.12 : 0.05);
      b.rot0 = (hash(i * 9.7) - 0.5) * 1.2;
      b.f = 0.18 + 0.22 * hash(i * 4.4);
      b.x = b.y = b.rx = b.ry = b.rot = 0;
    });

    /* ---------- 状態（反応を遅らせるための平滑値） ---------- */
    let sizeLvl = 0;           // 音量 → 大きさ（0..1）
    let actS = 0;              // 音の有無 → 自律的な動きの量（0..1）
    let lowS = 0, midS = 0, highS = 0;
    let clk = 0;
    let needClear = true;

    /* ---------- 低解像度バッファ ---------- */
    const buf = document.createElement('canvas');   // 残像を溜める
    const bctx = buf.getContext('2d');
    const cur = document.createElement('canvas');   // 現フレームのシルエット（透過あり）
    const cctx = cur.getContext('2d');
    let bs = 0.45, bw = 2, bh = 2, field = null, cimg = null;

    function allocate(e) {
      bs = Math.min(0.45, Math.sqrt(BUF_MAX_PX / (e.W * e.H)));
      bw = Math.max(2, Math.ceil(e.W * bs));
      bh = Math.max(2, Math.ceil(e.H * bs));
      buf.width = cur.width = bw;
      buf.height = cur.height = bh;
      field = new Float32Array(bw * bh);
      cimg = cctx.createImageData(bw, bh);
      needClear = true;
    }
    allocate(env);

    const grain = RV.util.makeGrain(env.ctx);
    const fadeAlpha = (ap) => 1 / (1 + 5.25 * Math.pow(clamp(ap, 0, 2), 1.3));

    /* ---------- update ---------- */
    function update(dt, frame, st) {
      const lv = frame.level;
      const run = frame.running;       // マイク停止中（選択画面）は無音として扱う

      // 音量：vol(速い)と energy(遅い)を混ぜ、上に凸のカーブで持ち上げる
      const vIn = run ? 0.7 * lv.vol + 0.3 * lv.energy : 0;
      const drive = Math.pow(clamp(vIn, 0, 1), CURVE);
      sizeLvl = follow(sizeLvl, drive, dt, 0.30, 1.5);   // 上がりは少し遅れて、下がりはゆっくり
      actS = follow(actS, drive, dt, 0.5, 2.5);

      lowS = follow(lowS, run ? lv.low : 0, dt, 1.2, 2.8);
      midS = follow(midS, run ? lv.mid : 0, dt, 0.8, 2.0);
      highS = follow(highS, run ? lv.high : 0, dt, 0.8, 2.0);

      const mv = st.movement;
      const k = 0.1 + 0.9 * actS;      // 自律的な動きの量：無音ではほぼ静止
      clk += dt * (0.5 + 0.5 * mv) * (0.25 + 0.75 * k);

      const cp = clamp(st.complexity / 1.5, 0, 1);
      const nBump = Math.round(BUMPS * cp);
      for (const b of blobs) {
        b.ang += dt * b.w * mv * (0.02 + 0.9 * lowS + 0.25 * sizeLvl);
        const target = b.kind === 0 || b.idx < nBump ? 1 : 0;
        b.vis = follow(b.vis, target, dt, 0.7, 0.9);
      }
    }

    /* ---------- 場の計算としきい値 ---------- */
    function buildField() {
      field.fill(0);
      let minX = bw, minY = bh, maxX = -1, maxY = -1;
      for (const b of blobs) {
        if (b.vis < 0.02) continue;
        const rx = b.rx * b.vis * INF * bs, ry = b.ry * b.vis * INF * bs;
        const cxp = b.x * bs, cyp = b.y * bs;
        const m = Math.max(rx, ry);
        const x0 = Math.max(0, Math.floor(cxp - m)), x1 = Math.min(bw - 1, Math.ceil(cxp + m));
        const y0 = Math.max(0, Math.floor(cyp - m)), y1 = Math.min(bh - 1, Math.ceil(cyp + m));
        if (x1 < x0 || y1 < y0) continue;
        const c = Math.cos(b.rot), s = Math.sin(b.rot), irx = 1 / rx, iry = 1 / ry;
        for (let y = y0; y <= y1; y++) {
          const dy = y + 0.5 - cyp, row = y * bw;
          for (let x = x0; x <= x1; x++) {
            const dx = x + 0.5 - cxp;
            const u = (dx * c + dy * s) * irx, v = (-dx * s + dy * c) * iry;
            const q = u * u + v * v;
            if (q < 1) { const w = 1 - q; field[row + x] += w * w; }
          }
        }
        if (x0 < minX) minX = x0; if (y0 < minY) minY = y0;
        if (x1 > maxX) maxX = x1; if (y1 > maxY) maxY = y1;
      }
      return [minX, minY, maxX, maxY];
    }

    function renderSilhouette() {
      const [x0, y0, x1, y1] = buildField();
      const d = cimg.data;
      d.fill(0);
      const lo1 = T_EDGE - SOFT, lo2 = T_CORE - SOFT, inv = 1 / (2 * SOFT);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const i = y * bw + x, f = field[i];
          if (f < lo1) continue;
          let t1 = (f - lo1) * inv; t1 = t1 > 1 ? 1 : t1; t1 = t1 * t1 * (3 - 2 * t1);
          let t2 = (f - lo2) * inv; t2 = t2 < 0 ? 0 : t2 > 1 ? 1 : t2; t2 = t2 * t2 * (3 - 2 * t2);
          const g = 92 + 130 * t2;       // 暗い縁(92) → 本体(222)。平らな2段
          const o = i * 4;
          d[o] = d[o + 1] = d[o + 2] = g;
          d[o + 3] = t1 * 255;
        }
      }
      cctx.putImageData(cimg, 0, 0);
    }

    /* ---------- draw ---------- */
    function draw(ctx, e, frame, st) {
      const { W, H, BW } = e;
      const mv = st.movement;
      const tex = (midS + highS) * 0.5;
      const k = 0.1 + 0.9 * actS;

      // 全体の大きさ：基準サイズ + 音量分。無音ではごく小さな呼吸だけ
      const R = Math.min(BW * 0.30, H * 0.18) *
        (SIZE_BASE + SIZE_RANGE * sizeLvl + 0.03 * k * Math.sin(clk * 0.8));
      const cx = W / 2 + (Math.sin(clk * 0.37) * R * 0.14 * lowS + Math.sin(clk * 0.11) * R * 0.03 * k) * mv;
      const cy = H * 0.42 + (Math.cos(clk * 0.29) * R * 0.09 * lowS + Math.cos(clk * 0.09) * R * 0.02 * k) * mv;

      for (const b of blobs) {
        let r = b.r, sz = b.s;
        if (b.kind === 0) {
          // 低音：大きなゆったりした変形（無音では lowS=0 なのでほぼ動かない）
          r *= 1 + 0.25 * lowS * Math.sin(clk * 0.4 + b.ph) * mv;
          sz *= 1 + 0.12 * Math.sin(clk * b.f * 3 + b.ph) * (0.15 * k + lowS) * mv;
        } else {
          // 中高音：輪郭の出っ張りだけが控えめに変化
          r *= 1 + 0.12 * Math.sin(clk * 1.1 + b.ph) * tex * mv;
          sz *= 1 + 0.5 * tex + 0.1 * Math.sin(clk * 0.9 + b.ph) * k;
        }
        const j = jit(b.ph, clk, 0.6 * mv * k * (0.3 + tex));  // コマ送り風の微小な揺らぎ
        b.x = cx + Math.cos(b.ang) * r * R * 1.25 + j;
        b.y = cy + Math.sin(b.ang) * r * R * 0.85 + j * 0.6;
        b.rx = Math.max(1, sz * R * b.asp);
        b.ry = Math.max(1, sz * R * 0.9);
        b.rot = b.rot0 + Math.sin(clk * 0.2 + b.ph) * 0.4 * mv * k;
      }

      renderSilhouette();

      // 残像：前フレームを薄く塗りつぶし、現フレームのシルエットを重ねる
      bctx.setTransform(1, 0, 0, 1, 0, 0);
      bctx.globalAlpha = needClear ? 1 : fadeAlpha(st.afterimage);
      bctx.fillStyle = BG;
      bctx.fillRect(0, 0, bw, bh);
      bctx.globalAlpha = 1;
      needClear = false;
      bctx.drawImage(cur, 0, 0);

      // 本画面：低解像度のバッファを引き伸ばす
      ctx.fillStyle = BG;
      ctx.fillRect(0, 0, W, H);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(buf, 0, 0, W, H);
      grain.draw(frame.t, W, H, GRAIN_ALPHA * st.grain);
    }

    return {
      update, draw,
      resize(e) { allocate(e); },
      dispose() { buf.width = buf.height = cur.width = cur.height = 0; field = null; cimg = null; }
    };
  }
});
