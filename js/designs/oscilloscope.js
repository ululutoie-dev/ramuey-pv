/* DESIGN 02 — OSCILLOSCOPE
 * 「雲のように見える、抽象的な不定形のアニメーション」
 * 平面的でローファイな白〜グレーのシルエットがひとつ。陰影・発光・3D表現は使わない。
 * 重なった楕円を1つのパスにまとめて塗りつぶし（= 重なりの外形がそのままシルエット）、
 * 低解像度のバッファに描いて引き伸ばすことで、少し粗くて曖昧な輪郭にする。
 *
 * 音との対応（共通のframe.levelを使用。反応は意図的に遅らせている）
 *   vol/energy : 形全体の大きさ・膨らみ
 *   low        : ゆっくりした揺れ・大きな変形
 *   mid/high   : 輪郭の小さな出っ張りの細かな変化（控えめ）
 * 無音でも、時間だけで進むごくゆっくりした変形は続く。
 */
RV.registerDesign({
  id: 'oscilloscope',
  name: 'OSCILLOSCOPE',
  order: 2,
  desc: '雲のようにも見える、白とグレーの平面的な不定形。ゆっくり膨らみ、歪む。',
  supports: ['movement', 'complexity', 'grain', 'afterimage'],

  create(env) {
    const { clamp, follow, hash, jit } = RV.util;
    const BG = '#050505';
    const TAU = Math.PI * 2;
    const GRAIN_ALPHA = 0.06;
    const BUF_SCALE = 0.45;            // バッファの解像度（小さいほど粗く・軽い）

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
      b.w = (hash(i * 6.1) - 0.5) * 0.5 + (b.kind ? 0.12 : 0.05); // 公転のゆっくりした速さ
      b.rot0 = (hash(i * 9.7) - 0.5) * 1.2;
      b.f = 0.18 + 0.22 * hash(i * 4.4);                          // 伸縮の速さ
      b.x = b.y = b.rx = b.ry = b.rot = 0;
    });

    /* ---------- 状態（反応を遅らせるための平滑値） ---------- */
    let body = 0, lowS = 0, midS = 0, highS = 0;
    let clk = 0;               // 無音でも進む内部時計
    let needClear = true;

    /* ---------- 低解像度バッファ ---------- */
    const buf = document.createElement('canvas');
    const bctx = buf.getContext('2d');
    const bs = BUF_SCALE;
    function allocate(e) {
      buf.width = Math.max(2, Math.ceil(e.W * bs));
      buf.height = Math.max(2, Math.ceil(e.H * bs));
      needClear = true;
    }
    allocate(env);

    const grain = RV.util.makeGrain(env.ctx);

    // 残像：Afterimage 0 → 毎フレーム塗り直し、2 → 長く残る
    const fadeAlpha = (ap) => 1 / (1 + 5.25 * Math.pow(clamp(ap, 0, 2), 1.3));

    /* ---------- update ---------- */
    function update(dt, frame, st) {
      const lv = frame.level;
      body = follow(body, lv.vol, dt, 0.9, 2.4);
      lowS = follow(lowS, lv.low, dt, 1.2, 2.8);
      midS = follow(midS, lv.mid, dt, 0.8, 2.0);
      highS = follow(highS, lv.high, dt, 0.8, 2.0);

      const mv = st.movement;
      clk += dt * (0.5 + 0.5 * mv);
      const cp = clamp(st.complexity / 1.5, 0, 1);
      const nBump = Math.round(BUMPS * cp);

      for (const b of blobs) {
        // ゆっくり回りながら、低音のときに少しだけ動きが増える
        b.ang += dt * b.w * mv * (0.12 + 0.9 * lowS + 0.3 * body);
        const target = b.kind === 0 || b.idx < nBump ? 1 : 0;
        b.vis = follow(b.vis, target, dt, 0.7, 0.9);
      }
    }

    /* ---------- draw ---------- */
    function pass(scale, gray) {
      bctx.fillStyle = `rgb(${gray},${gray},${gray})`;
      bctx.beginPath();
      for (const b of blobs) {
        if (b.vis < 0.02) continue;
        const rx = b.rx * scale * b.vis, ry = b.ry * scale * b.vis;
        bctx.moveTo(b.x + rx * Math.cos(b.rot), b.y + rx * Math.sin(b.rot));
        bctx.ellipse(b.x, b.y, rx, ry, b.rot, 0, TAU);
      }
      bctx.fill();
    }

    function draw(ctx, e, frame, st) {
      const { W, H, BW } = e;
      const mv = st.movement;
      const tex = (midS + highS) * 0.5;

      // 全体の大きさ：音量でゆっくり膨らむ。無音でもごくゆっくり息をする
      const R = Math.min(BW * 0.34, H * 0.2) * (0.9 + 0.22 * body + 0.035 * Math.sin(clk * 0.8));
      const cx = W / 2 + (Math.sin(clk * 0.37) * R * 0.14 * lowS + Math.sin(clk * 0.11) * R * 0.03) * mv;
      const cy = H * 0.42 + (Math.cos(clk * 0.29) * R * 0.09 * lowS + Math.cos(clk * 0.09) * R * 0.02) * mv;

      for (const b of blobs) {
        let r = b.r, sz = b.s;
        if (b.kind === 0) {
          // 低音：大きなゆったりした変形
          r *= 1 + 0.25 * lowS * Math.sin(clk * 0.4 + b.ph) * mv;
          sz *= 1 + (0.12 * Math.sin(clk * b.f * 3 + b.ph)) * (0.3 + lowS) * mv + 0.12 * body;
        } else {
          // 中高音：輪郭の出っ張りだけが控えめに変化
          r *= 1 + 0.12 * Math.sin(clk * 1.1 + b.ph) * tex * mv;
          sz *= 1 + 0.5 * tex + 0.1 * Math.sin(clk * 0.9 + b.ph);
        }
        // ごく小さなコマ送り風の揺らぎ（ローファイ感）
        const j = jit(b.ph, clk, 0.6 * mv * (0.3 + tex));
        b.x = cx + Math.cos(b.ang) * r * R * 1.25 + j;
        b.y = cy + Math.sin(b.ang) * r * R * 0.85 + j * 0.6;
        b.rx = Math.max(1, sz * R * b.asp);
        b.ry = Math.max(1, sz * R * 0.9);
        b.rot = b.rot0 + Math.sin(clk * 0.2 + b.ph) * 0.4 * mv;
      }

      // バッファ：前フレームを薄く塗りつぶして残像にし、シルエットを重ねる
      bctx.setTransform(bs, 0, 0, bs, 0, 0);
      bctx.globalAlpha = needClear ? 1 : fadeAlpha(st.afterimage);
      bctx.fillStyle = BG;
      bctx.fillRect(0, 0, W, H);
      bctx.globalAlpha = 1;
      needClear = false;

      pass(1.13, 92);   // 外側の暗い縁：輪郭を少し曖昧にする（陰影ではなく平らな帯）
      pass(1.0, 222);   // シルエット本体：ベタ塗り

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
      dispose() { buf.width = buf.height = 0; }
    };
  }
});
