/* DESIGN 02 — OSCILLOSCOPE（第3次調整）
 * 「雲のように見える、抽象的な不定形のアニメーション」
 * 平面的でローファイな白〜グレーのシルエットがひとつ。陰影・発光・3D表現は使わない。
 *
 * 形：最初のバージョンと同じ。楕円（本体7個＋Complexityで増える小さな出っ張り）を
 *     1つのパスにまとめて塗りつぶし、外側に暗い縁を重ねる。形・数・配置は変えていない。
 *     低解像度のバッファに描いて引き伸ばすので、輪郭は少し粗く曖昧になる。
 *
 * 大きさ：楕円ひとつひとつは変えず、雲全体を拡大縮小する（全員の位置と大きさに同じ倍率を掛ける）。
 *     無音 = 最初の雲の大きさ（SIZE_BASE）。音量が上がるほど SIZE_MAX に向けて大きくなる。
 *     画面からはみ出す場合は、はみ出さない最大サイズまで自動で上限を下げ、
 *     その範囲の中で「無音〜最大音量」の差を使い切る。
 *
 * 音との対応（共通のframe.levelを使用）
 *   vol/energy : 雲全体の大きさ（最優先）
 *   low        : ゆっくりした大きな揺れ・変形
 *   mid/high   : 輪郭の小さな出っ張りの細かな変化（控えめ）
 * 無音：最初の雲の大きさへゆっくり戻り、自律的な動きはごく小さくなる（ほぼ静止）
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
    const BUF_SCALE = 0.45;            // バッファの解像度（小さいほど粗く・軽い）

    // 雲全体の大きさ（R = min(BW*0.34, H*0.2) に対する倍率。最初のバージョンのRと同じ）
    const SIZE_BASE = 0.90;            // 無音：最初の雲の大きさ
    const SIZE_MAX = 0.90 * 1.6;       // 最大音量：基準の1.6倍（目安1.5〜1.7）
    const CURVE = 0.6;                 // 音量カーブ（1未満ほど小さな音量変化が大きく見える）
    const MARGIN = 0.03;               // 画面端に残す余白（画面幅に対する比）

    /* ---------- 形の定義（最初のバージョンのまま） ---------- */
    const MAIN = [
      { a: 0.0, r: 0.00, s: 0.50, asp: 1.15 },
      { a: 3.5, r: 0.38, s: 0.36, asp: 1.00 },
      { a: 0.4, r: 0.46, s: 0.33, asp: 1.20 },
      { a: 1.9, r: 0.34, s: 0.30, asp: 0.90 },
      { a: 4.9, r: 0.42, s: 0.28, asp: 1.10 },
      { a: 2.8, r: 0.50, s: 0.24, asp: 1.00 },
      { a: 5.8, r: 0.30, s: 0.26, asp: 0.95 }
    ];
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
    let smax = SIZE_MAX;       // 画面に収まる最大サイズ（自動）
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
    const fadeAlpha = (ap) => 1 / (1 + 5.25 * Math.pow(clamp(ap, 0, 2), 1.3));

    /* ---------- update ---------- */
    function update(dt, frame, st) {
      const lv = frame.level;
      const run = frame.running;       // マイク停止中（選択画面）は無音として扱う

      // 音量：vol(速い)とenergy(遅い)を混ぜ、上に凸のカーブで小さな変化も見えるようにする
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
      const k = 0.1 + 0.9 * actS;
      const R0 = Math.min(BW * 0.34, H * 0.2);
      const cy = H * 0.42;

      // 雲全体の倍率：無音=SIZE_BASE、音量が上がるほど「画面に収まる最大サイズ」へ
      const top = Math.max(SIZE_BASE, Math.min(SIZE_MAX, smax));
      const S = SIZE_BASE + (top - SIZE_BASE) * sizeLvl + 0.03 * k * Math.sin(clk * 0.8);
      const R = R0 * S;
      const cx = W / 2 + (Math.sin(clk * 0.37) * R * 0.14 * lowS + Math.sin(clk * 0.11) * R * 0.03 * k) * mv;
      const cyy = cy + (Math.cos(clk * 0.29) * R * 0.09 * lowS + Math.cos(clk * 0.09) * R * 0.02 * k) * mv;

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
        b.y = cyy + Math.sin(b.ang) * r * R * 0.85 + j * 0.6;
        b.rx = Math.max(1, sz * R * b.asp);
        b.ry = Math.max(1, sz * R * 0.9);
        b.rot = b.rot0 + Math.sin(clk * 0.2 + b.ph) * 0.4 * mv * k;
      }

      // 画面からはみ出さないか確認する（外側の縁1.13倍を含めて計測）
      const mx = Math.max(10, W * MARGIN);
      let ext = 0, up = 0, dn = 0;
      for (const b of blobs) {
        if (b.vis < 0.02) continue;
        const rx = b.rx * b.vis * 1.13, ry = b.ry * b.vis * 1.13;
        const c = Math.cos(b.rot), s = Math.sin(b.rot);
        const hx = Math.sqrt(rx * rx * c * c + ry * ry * s * s);
        const hy = Math.sqrt(rx * rx * s * s + ry * ry * c * c);
        ext = Math.max(ext, Math.abs(b.x - W / 2) + hx);
        up = Math.max(up, cyy - (b.y - hy));
        dn = Math.max(dn, (b.y + hy) - cyy);
      }
      // 今のサイズSで収まる限界の倍率（形は相似なのでSに比例する）
      let lim = Infinity;
      if (ext > 0) lim = Math.min(lim, (W / 2 - mx) / ext);
      if (up > 0) lim = Math.min(lim, (cyy - mx) / up);
      if (dn > 0) lim = Math.min(lim, (H - mx - cyy) / dn);
      const fitMax = S * lim;
      smax = fitMax < smax ? fitMax : follow(smax, fitMax, frame.dt, 0.6, 0.6);
      // 念のため：それでも超える場合は、雲全体を同じ倍率で縮めて収める
      if (lim < 1) {
        for (const b of blobs) {
          b.x = W / 2 + (b.x - W / 2) * lim;
          b.y = cyy + (b.y - cyy) * lim;
          b.rx *= lim; b.ry *= lim;
        }
      }

      // 残像：前フレームを薄く塗りつぶし、シルエットを重ねる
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
