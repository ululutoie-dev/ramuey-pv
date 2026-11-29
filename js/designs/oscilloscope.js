/* DESIGN 02 — OSCILLOSCOPE（第4次：分裂・融合）
 * 「雲のように見える、抽象的な不定形のアニメーション」
 * 平面的でローファイな白〜グレーのシルエット。陰影・発光・3D表現は使わない。
 *
 * 形：最初のバージョンと同じ楕円（本体7個＋Complexityで増える小さな出っ張り）を
 *     1つのパスにまとめて塗りつぶし、外側に暗い縁を重ねる。形・数・配置は変えていない。
 *
 * 音量との対応
 *   音量(vol/energy) → ① 雲全体の大きさ  ② 塊同士の距離（分離の度合い）
 *   小   ：ひとつの雲として中央にまとまる
 *   中   ：中央がくびれ、左右2つの塊に分かれ始める
 *   大   ：さらに中央から第3の塊が現れ、塊同士が離れる（最大3つ）
 *   下降 ：塊がゆっくり中央に戻り、くびれが戻って、ひとつの雲に融合する
 *
 * 分裂のしくみ（楕円を横に動かすだけにしない）
 *   各楕円は、最初の配置での位置から「左 / 中央 / 右」の度合い(side)を持つ。
 *   ① 中央にある楕円が縮む  → 雲の真ん中がくびれる
 *   ② 左右の楕円が外へ動く  → くびれた部分から塊が離れる
 *   ③ 中央の楕円が再び育ちながら下へ動く → 第3の塊が中央から現れる
 *   すべて平滑化した1つの値(sepLvl)から連続的に決まるので、瞬間移動は起きない。
 *   画面からはみ出す分は、塊の距離を自動で縮めて収める。
 */
RV.registerDesign({
  id: 'oscilloscope',
  name: 'OSCILLOSCOPE',
  order: 2,
  desc: '雲のようにも見える白とグレーの不定形。音量で膨らみ、塊に分かれ、また集まる。',
  supports: ['movement', 'complexity', 'grain', 'afterimage'],

  create(env) {
    const { clamp, follow, hash, jit } = RV.util;
    const BG = '#050505';
    const TAU = Math.PI * 2;
    const GRAIN_ALPHA = 0.06;
    const BUF_SCALE = 0.45;            // バッファの解像度（小さいほど粗く・軽い）

    // 雲全体の大きさ（R = min(BW*0.34, H*0.2) に対する倍率）
    const SIZE_BASE = 0.90;            // 無音：最初の雲の大きさ
    const SIZE_MAX = 0.90 * 1.3;       // 最大音量（画面に収まる範囲に自動で制限）
    const CURVE = 0.6;                 // 音量カーブ（1未満ほど小さな音量変化が大きく見える）
    const MARGIN = 0.03;               // 画面端に残す余白（画面幅に対する比）
    const RESERVE = 0.28;              // 塊が離れるために、横幅の何割を空けておくか

    // 分裂の設計値（sepLvl = 音量を遅れて追従させた値 0..1）
    const SPLIT2 = [0.22, 0.70];       // 2つに分かれる範囲（これ未満はひとつの雲）
    const SPLIT3 = [0.66, 0.97];       // 3つ目が現れる範囲
    const SEP_RATE = 0.25;             // sepLvlが動ける最大の速さ(/秒)。急な音量変化でも塊は一定以上の速さで動かない
    const DIST2 = 0.70;                // 左右の塊が離れる距離（Rに対する比）
    const DIST3_MID = 0.75;            // 第3の塊が下へ出る距離
    const DIST3_SIDE = 0.35;           // そのとき左右の塊が少し上がる量
    const PINCH = 1.0;                 // 中央の楕円が縮む最大割合（1で完全に消える）

    const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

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
      b.x0 = b.y0 = b.dx = b.dy = 0;
      // 最初の配置での横位置から、左(-1) / 中央(0) / 右(+1) の度合いを決める（以後は固定）
      const px = Math.cos(b.a) * b.r * 1.25;
      b.side = Math.sign(px) * smooth(0.12, 0.26, Math.abs(px));   // 境目を狭くして、どちらの塊にも属さない中途半端な楕円を作らない
      b.mid = 1 - Math.abs(b.side);
    });

    /* ---------- 状態（反応を遅らせるための平滑値） ---------- */
    let sizeLvl = 0;           // 音量 → 大きさ（0..1）
    let sepLvl = 0;            // 音量 → 分離（0..1）。上がりも下がりもゆっくり
    let actS = 0;              // 音の有無 → 自律的な動きの量（0..1）
    let lowS = 0, midS = 0, highS = 0;
    let clk = 0;
    let smax = SIZE_MAX;       // 画面に収まる最大サイズ（自動）
    let gS = 1;                // 画面に収めるための距離の係数（自動）
    let split2 = 0, split3 = 0;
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

      const vIn = run ? 0.7 * lv.vol + 0.3 * lv.energy : 0;
      const drive = Math.pow(clamp(vIn, 0, 1), CURVE);
      sizeLvl = follow(sizeLvl, drive, dt, 0.30, 1.5);   // 上がりは少し遅れて、下がりはゆっくり
      {
        const next = follow(sepLvl, vIn, dt, 0.7, 2.0);   // 分離はさらにゆっくり。戻りも約2秒
        const maxStep = SEP_RATE * dt;                    // さらに動く速さに上限を設ける
        sepLvl += clamp(next - sepLvl, -maxStep, maxStep);
      }
      actS = follow(actS, drive, dt, 0.5, 2.5);

      lowS = follow(lowS, run ? lv.low : 0, dt, 1.2, 2.8);
      midS = follow(midS, run ? lv.mid : 0, dt, 0.8, 2.0);
      highS = follow(highS, run ? lv.high : 0, dt, 0.8, 2.0);

      split2 = smooth(SPLIT2[0], SPLIT2[1], sepLvl);
      split3 = smooth(SPLIT3[0], SPLIT3[1], sepLvl);

      const mv = st.movement;
      const k = 0.1 + 0.9 * actS;      // 自律的な動きの量：無音ではほぼ静止
      clk += dt * (0.5 + 0.5 * mv) * (0.25 + 0.75 * k);

      const cp = clamp(st.complexity / 1.5, 0, 1);
      const nBump = Math.round(BUMPS * cp);
      for (const b of blobs) {
        // 分かれている間は公転をほぼ止め、塊の中身が入れ替わらないようにする
        b.ang += dt * b.w * mv * (0.02 + 0.9 * lowS + 0.25 * sizeLvl) * (1 - 0.85 * split2);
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
        if (rx < 0.6 || ry < 0.6) continue;       // 縮みきった楕円は描かない
        bctx.moveTo(b.x + rx * Math.cos(b.rot), b.y + rx * Math.sin(b.rot));
        bctx.ellipse(b.x, b.y, rx, ry, b.rot, 0, TAU);
      }
      bctx.fill();
    }

    // 楕円(中心x,y 半径rx,ry 回転rot)の画面上の半幅・半高
    const halfX = (rx, ry, c, s) => Math.sqrt(rx * rx * c * c + ry * ry * s * s);
    const halfY = (rx, ry, c, s) => Math.sqrt(rx * rx * s * s + ry * ry * c * c);

    function draw(ctx, e, frame, st) {
      const { W, H, BW } = e;
      const dt = frame.dt;
      const mv = st.movement;
      const tex = (midS + highS) * 0.5;
      const k = 0.1 + 0.9 * actS;
      const R0 = Math.min(BW * 0.34, H * 0.2);
      const cy = H * 0.42;
      const mx = Math.max(10, W * MARGIN);
      const A = W / 2 - mx;            // 中心から左右の許容幅

      // 雲全体の倍率：無音=SIZE_BASE、音量が上がるほど「画面に収まる最大サイズ」へ
      const top = Math.max(SIZE_BASE, Math.min(SIZE_MAX, smax));
      const S = SIZE_BASE + (top - SIZE_BASE) * sizeLvl + 0.03 * k * Math.sin(clk * 0.8);
      const R = R0 * S;
      const cx = W / 2 + (Math.sin(clk * 0.37) * R * 0.14 * lowS + Math.sin(clk * 0.11) * R * 0.03 * k) * mv;
      const cyy = cy + (Math.cos(clk * 0.29) * R * 0.09 * lowS + Math.cos(clk * 0.09) * R * 0.02 * k) * mv;

      /* 1) ひとつの雲としての位置・大きさ（最初のバージョンと同じ計算） */
      for (const b of blobs) {
        let r = b.r, sz = b.s;
        if (b.kind === 0) {
          r *= 1 + 0.25 * lowS * Math.sin(clk * 0.4 + b.ph) * mv;
          sz *= 1 + 0.12 * Math.sin(clk * b.f * 3 + b.ph) * (0.15 * k + lowS) * mv;
        } else {
          r *= 1 + 0.12 * Math.sin(clk * 1.1 + b.ph) * tex * mv;
          sz *= 1 + 0.5 * tex + 0.1 * Math.sin(clk * 0.9 + b.ph) * k;
        }
        const j = jit(b.ph, clk, 0.6 * mv * k * (0.3 + tex));
        b.x0 = cx + Math.cos(b.ang) * r * R * 1.25 + j;
        b.y0 = cyy + Math.sin(b.ang) * r * R * 0.85 + j * 0.6;
        b.rx = Math.max(1, sz * R * b.asp);
        b.ry = Math.max(1, sz * R * 0.9);
        b.rot = b.rot0 + Math.sin(clk * 0.2 + b.ph) * 0.4 * mv * k;
      }

      /* 2) ひとつの雲のままで画面に収まる最大サイズを測る（塊が離れる分の余白を残す） */
      {
        let ext = 0, up = 0, dn = 0;
        for (const b of blobs) {
          if (b.vis < 0.02) continue;
          const rx = b.rx * b.vis * 1.13, ry = b.ry * b.vis * 1.13;
          const c = Math.cos(b.rot), s = Math.sin(b.rot);
          const hx = halfX(rx, ry, c, s), hy = halfY(rx, ry, c, s);
          ext = Math.max(ext, Math.abs(b.x0 - W / 2) + hx);
          up = Math.max(up, cyy - (b.y0 - hy));
          dn = Math.max(dn, (b.y0 + hy) - cyy);
        }
        let lim = Infinity;
        if (ext > 0) lim = Math.min(lim, A * (1 - RESERVE) / ext);
        if (up > 0) lim = Math.min(lim, (cyy - mx) / up);
        if (dn > 0) lim = Math.min(lim, (H - mx - cyy) / dn);
        const fitMax = S * lim;
        smax = fitMax < smax ? fitMax : follow(smax, fitMax, dt, 0.6, 0.6);
      }

      /* 3) 分裂：くびれ → 離れる → 第3の塊。希望の変位と、中央の楕円の縮みを求める */
      const pinch = smooth(0.0, 0.55, split2) * (1 - smooth(0.4, 1.0, split3)); // 中央が縮む（先に起こる）。第3の塊は離れてから育つ
      const move2 = smooth(0.35, 1.0, split2);                       // 左右が離れる（少し遅れて始まる）
      const move3 = smooth(0.0, 0.65, split3);                       // 第3の塊が下へ出る（育つより先に動き出す）
      const th = 0.18 * Math.sin(clk * 0.13 + 0.7) * move2;          // 分裂の軸がわずかに傾く
      const cT = Math.cos(th), sT = Math.sin(th);
      const wL = 1 + 0.07 * Math.sin(clk * 0.8 + 4.1);               // 左右で少しずれる有機的な揺れ
      const wR = 1 + 0.07 * Math.sin(clk * 0.9 + 1.3);

      for (const b of blobs) {
        const side = b.side, aside = Math.abs(side);
        // 3つに分かれるときは、左右の距離を少し戻して縦方向に広げる（横幅の狭い画面でも収まる三角形の配置）
        let ox = side * move2 * DIST2 * (1 - 0.3 * move3) * (side > 0 ? wR : wL) * R;
        let oy = -aside * DIST3_SIDE * move3 * R + b.mid * DIST3_MID * move3 * R
               + 0.05 * R * move2 * Math.sin(clk * 0.6 + b.ph) * aside;
        b.dx = ox * cT - oy * sT;
        b.dy = ox * sT + oy * cT;
        // 大きさ：中央の楕円は縮み、左右の楕円は分かれ始めに少し横へ伸びる
        const pf = 1 - PINCH * pinch * b.mid;
        const stretch = 1 + 0.15 * split2 * aside;
        b.pf = pf;
        // 縮む楕円は中心へも寄せる（バラバラの小さな点に分かれず、くびれとして消える）
        b.x0 = cx + (b.x0 - cx) * pf;
        b.y0 = cyy + (b.y0 - cyy) * pf;
        b.rxd = b.rx * pf * stretch;
        b.ryd = b.ry * pf * (1 - 0.06 * split2 * aside);
      }

      /* 4) 画面からはみ出さない最大の距離係数gを求める（はみ出す分だけ距離を縮める） */
      let g = 1;
      for (const b of blobs) {
        if (b.vis < 0.02) continue;
        const rx = b.rxd * b.vis * 1.13, ry = b.ryd * b.vis * 1.13;
        const c = Math.cos(b.rot), s = Math.sin(b.rot);
        const hx = halfX(rx, ry, c, s), hy = halfY(rx, ry, c, s);
        const X0 = b.x0 - W / 2;
        if (b.dx > 1e-6) g = Math.min(g, (A - hx - X0) / b.dx);
        else if (b.dx < -1e-6) g = Math.min(g, (-A + hx - X0) / b.dx);
        if (b.dy > 1e-6) g = Math.min(g, (H - mx - hy - b.y0) / b.dy);
        else if (b.dy < -1e-6) g = Math.min(g, (mx + hy - b.y0) / b.dy);
      }
      g = clamp(g, 0, 1);
      gS = g < gS ? g : follow(gS, g, dt, 0.5, 0.5);   // 縮むときは即座に、戻るときはなめらかに

      for (const b of blobs) {
        b.x = b.x0 + b.dx * gS;
        b.y = b.y0 + b.dy * gS;
        b.rx = b.rxd;
        b.ry = b.ryd;
      }

      /* 5) 念のための最終確認：それでも超える場合は雲全体を同じ倍率で縮める */
      {
        let ext = 0, up = 0, dn = 0;
        for (const b of blobs) {
          if (b.vis < 0.02) continue;
          const rx = b.rx * b.vis * 1.13, ry = b.ry * b.vis * 1.13;
          const c = Math.cos(b.rot), s = Math.sin(b.rot);
          const hx = halfX(rx, ry, c, s), hy = halfY(rx, ry, c, s);
          ext = Math.max(ext, Math.abs(b.x - W / 2) + hx);
          up = Math.max(up, cyy - (b.y - hy));
          dn = Math.max(dn, (b.y + hy) - cyy);
        }
        let lim = 1;
        if (ext > 0) lim = Math.min(lim, A / ext);
        if (up > 0) lim = Math.min(lim, (cyy - mx) / up);
        if (dn > 0) lim = Math.min(lim, (H - mx - cyy) / dn);
        if (lim < 1) {
          for (const b of blobs) {
            b.x = W / 2 + (b.x - W / 2) * lim;
            b.y = cyy + (b.y - cyy) * lim;
            b.rx *= lim; b.ry *= lim;
          }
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
