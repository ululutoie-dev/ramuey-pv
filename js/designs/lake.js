/* DESIGN 05 — LAKE
 * 真上から見た湖面を抽象的に表現する。主役は水面に広がる波紋。山や風景は描かない。
 * 黒背景に、白〜グレーの細い線。リアルな水ではなく、幾何学的で静かな表現。
 *
 * 波紋のしくみ
 *   ・音がなくても、時間差をつけて複数の場所から波紋が生まれ、広がり、薄くなって消える
 *   ・先に生まれた波紋が広がっている間に次が生まれるので、重なって模様ができる
 *   ・線は加算合成なので、重なった所は自然に明るくなる。さらに、2つの波紋の輪が
 *     交わる点に小さな印を付けて、干渉を見せる
 *   ・完全な円ではなく、わずかに歪んだ輪（歪みは広がるほど少し大きくなる）
 *   ・1つの波紋は、基本5本の同心円。輪の間隔は少しずつ不揃いで、外側ほど細く薄い。
 *     中心から広がるにつれて、輪が1本ずつ現れる
 *
 * 音との対応（共通のframe.level / frame.wave を使用）
 *   音の立ち上がり : 新しい波紋が生まれる（強い立ち上がりは、少し遅れてもう1つ）
 *   low            : 新しい波紋が大きく、ゆっくり広がる
 *   mid            : 波紋の輪の間隔・本数・歪み方が変わる
 *   high           : 小さく細かな波紋が生まれる（小さな揺らぎ）
 *   energy         : 波紋が生まれる頻度と、同時に存在できる数
 *   音量そのものは、波紋の濃さ・太さに少し効くだけ（大きくなるだけの反応にはしない）
 * 音が小さくなっても、生まれた波紋は一斉には消えず、寿命まで広がり続けて静かな水面へ戻る。
 */
RV.registerDesign({
  id: 'lake',
  name: 'LAKE',
  order: 5,
  desc: '真上から見た湖面。音の立ち上がりで生まれた波紋が広がり、重なり、静かに消える。',
  supports: ['movement', 'complexity', 'grain', 'afterimage'],

  create(env) {
    const { clamp, follow } = RV.util;
    const BG = '#050505';
    const TAU = Math.PI * 2;
    const GRAIN_ALPHA = 0.06;

    /* ================= 調整パラメータ ================= */
    const P = {
      // --- 波紋の生まれ方 ---
      IDLE_EVERY: [2.0, 4.2],     // 無音のときに波紋が生まれる間隔（秒）
      ENERGY_RATE: 1.2,           // energyが高いとき、間隔が短くなる倍率の上限（1+この値）
      MAX_RIPPLES: 12,            // 同時に存在できる波紋の最大数（Complexityで増減）
      ONSET_COOLDOWN: 0.30,       // 立ち上がりでの波紋の最短間隔（秒）。速いリズムでも詰まりすぎない
      ONSET_THR: 0.15,            // 立ち上がりとみなす強さ
      ECHO_DELAY: 0.28,           // 強い立ち上がりで、2つ目の波紋が少し遅れて生まれる時間（秒）
      HIGH_SMALL_MAX: 6,          // 小さな波紋の同時最大数
      // --- 波紋の広がり（Rに相当する画面の基準は min(BW, 0.62*H)）---
      SIZE_MIN: 0.30,             // 最大半径（基準に対する比）。lowが強いほど大きい
      SIZE_MAX: 0.80,
      LIFE_MIN: 6, LIFE_MAX: 14,  // 寿命（秒）。大きい波紋ほど長い
      LIFE_BUSY: 0.30,            // 音が賑やかなとき、寿命を最大でこの割合だけ短くして、画面が詰まらないようにする
      EASE: 2.2,                  // 広がり方（大きいほど、最初に速く広がり、あとは緩やかに）
      // --- 見た目 ---
      LINE_MIN: 0.7, LINE_MAX: 1.8,  // 線の太さ（px）
      RINGS: 5,                   // 1つの波紋を構成する輪の基本の本数
      RING_GAP_VAR: [0.80, 1.25], // 輪の間隔のばらつき（1が平均）
      CROWD: [0.55, 0.80],        // 同時の波紋が上限のこの割合を超えると、輪を1本／2本減らす
      RING_FADE: 0.35,            // 外側の輪ほど薄くなる割合（半径が最大のとき 1-この値）
      RING_TAPER: 0.30,           // 外側の輪ほど細くなる割合
      // 線の明るさ（見やすさ）。以前の約1.5〜2倍。柔らかさは、寿命に沿った薄れ方と後ろの輪の薄さで残す
      ALPHA_MAX: 1.00,            // 線の濃さの上限
      ALPHA_MAIN: 0.88,           // 通常の波紋の濃さ（最初の版は 0.55×0.85）
      ALPHA_SMALL: 0.72,          // 小さな波紋の濃さ（最初の版は 0.45×0.85）
      GRAY_MAIN: [238, 255],      // 通常の波紋の線の明るさ（0〜255。以前 215〜245）
      GRAY_SMALL: 232,            // 小さな波紋（以前 205）
      MARK_ALPHA: 0.72,           // 輪が交わる点の印の濃さ
      MARK_GRAY: 255,             // その印の明るさ
      DISTORT: 0.025,             // 輪のゆがみ（半径に対する比）
      MARK_MAX: 40,               // 干渉の印の最大数
      SPAWN_AREA: [0.12, 0.88, 0.18, 0.80]  // 波紋が生まれる範囲（ステージ幅の左右/画面高さの上下の比）
    };

    const rand = (a, b) => a + (b - a) * Math.random();
    const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

    /* ---------- 波紋 ---------- */
    const ripples = [];
    const pending = [];                // 少し遅れて生まれる波紋（エコー）

    /* ---------- 状態 ---------- */
    let lowS = 0, midS = 0, highS = 0, enSlow = 0, volS = 0;
    let volSlow = 0, rmsSlow = 0, lastOnset = -9, tt = 0, clk = 0;
    let nextIdle = rand(0.4, 1.2);     // 起動直後にすぐ最初の波紋が出る
    let nextSmall = 0;
    let needClear = true;

    /* ---------- バッファ：現フレーム(cur)と残像(trail) ---------- */
    const cur = document.createElement('canvas');
    const cctx = cur.getContext('2d');
    const trail = document.createElement('canvas');
    const tctx = trail.getContext('2d');
    let qs = 1;
    function allocate(e) {
      qs = Math.min(e.dpr, 1.5);
      cur.width = trail.width = Math.max(2, Math.ceil(e.W * qs));
      cur.height = trail.height = Math.max(2, Math.ceil(e.H * qs));
      needClear = true;
    }
    allocate(env);

    const grain = RV.util.makeGrain(env.ctx);
    const fadeAlpha = (ap) => 1 / (1 + 5.25 * Math.pow(clamp(ap, 0, 2), 1.3));

    // 画面の基準の大きさ（縦長ステージ基準）
    const unit = (e) => Math.min(e.BW, e.H * 0.62);

    /* ---------- 波紋の生成 ---------- */
    function pickPosition(e) {
      // 3つ候補を作り、既存の波紋の中心から最も離れた場所を選ぶ（偏らず、時間差で別の場所から出る）
      const [x0, x1, y0, y1] = P.SPAWN_AREA;
      let best = null, bestD = -1;
      for (let k = 0; k < 3; k++) {
        const x = e.BX + e.BW * rand(x0, x1);
        const y = e.H * rand(y0, y1);
        let d = 1e9;
        for (const r of ripples) { if (r.fade < 0.2) continue; d = Math.min(d, Math.hypot(x - r.x, y - r.y)); }
        if (d > bestD) { bestD = d; best = [x, y]; }
      }
      return best;
    }

    function spawn(e, st, o) {
      // o: {strength 0..1, small:boolean, x?, y?}
      const cp = clamp(st.complexity / 1.5, 0, 1);
      const cap = Math.round(5 + (P.MAX_RIPPLES - 5) * cp) + (enSlow > 0.5 ? 2 : 0);
      let alive = 0, aliveBig = 0;
      for (const r of ripples) if (!r.dying) { alive++; if (!r.small) aliveBig++; }
      if (alive >= cap) {                          // 満杯なら、いちばん古い波紋をゆっくり消して場所を空ける
        if (!o.force) return;
        const old = ripples.find((r) => !r.dying && !r.small);
        if (old) old.dying = true;
      }
      const U = unit(e);
      const pos = o.x !== undefined ? [o.x, o.y] : pickPosition(e);
      const small = !!o.small;
      const s = clamp(o.strength === undefined ? 0.4 : o.strength, 0.1, 1);
      // low が強いほど大きく・ゆっくり。小さな波紋は小さく少し速く
      const sizeT = clamp(0.25 + 0.9 * lowS + rand(-0.12, 0.12), 0, 1);
      const maxR = small ? U * rand(0.07, 0.15) : U * (P.SIZE_MIN + (P.SIZE_MAX - P.SIZE_MIN) * sizeT);
      const life = small ? rand(2.2, 3.6) : (P.LIFE_MIN + (P.LIFE_MAX - P.LIFE_MIN) * sizeT) * rand(0.9, 1.1) * (1 + 0.3 * lowS) * (1 - P.LIFE_BUSY * clamp(enSlow, 0, 1));   // lowが強いほど、ゆっくり広がる
      // mid が強いほど輪の間隔が広く、輪の本数も増える
      const lam = U * (small ? 0.025 : 0.045 + 0.05 * midS + rand(0, 0.015));
      // 基本5本。Complexityが低いと少なく、midが強いと1本増えることがあり、たまに1本減る
      let rings = 1;
      if (!small) {
        rings = cp < 0.4 ? 3 + Math.round(cp / 0.4) : P.RINGS;
        if (cp >= 0.4) rings += midS > 0.5 ? (Math.random() < 0.5 ? 1 : 0) : (Math.random() < 0.2 ? -1 : 0);
        // 波紋が増えて賑やかなときは、輪の本数を減らして画面が詰まらないようにする
        const crowd = aliveBig / Math.max(1, cap);
        if (crowd > P.CROWD[1]) rings -= 2; else if (crowd > P.CROWD[0]) rings -= 1;
        rings = clamp(rings, 3, P.RINGS + 1);
      }
      const gaps = [];                                  // 輪の間隔を少しだけ不揃いにする
      for (let g = 0; g < rings - 1; g++) gaps.push(rand(P.RING_GAP_VAR[0], P.RING_GAP_VAR[1]));
      ripples.push({
        x: pos[0], y: pos[1], age: 0, life, maxR, lam, rings, gaps, small,
        a0: (small ? P.ALPHA_SMALL : P.ALPHA_MAIN) * (0.6 + 0.4 * s) * P.ALPHA_MAX,
        w0: P.LINE_MIN + (P.LINE_MAX - P.LINE_MIN) * s * (small ? 0.6 : 1),
        gray: small ? P.GRAY_SMALL : Math.round(rand(P.GRAY_MAIN[0], P.GRAY_MAIN[1])),
        e1: P.DISTORT * rand(0.5, 1.4) * (0.6 + 0.8 * midS), p1: rand(0, TAU),
        e2: P.DISTORT * rand(0.2, 0.8) * (0.4 + 1.2 * midS), p2: rand(0, TAU),
        spin: rand(-0.12, 0.12), fade: 1, dying: false, r: 0, alpha: 0
      });
    }

    /* ---------- update ---------- */
    function update(dt, frame, st) {
      const lv = frame.level;
      const run = frame.running;
      const mv = st.movement;
      const e = env;
      tt += dt;

      lowS = follow(lowS, run ? lv.low : 0, dt, 1.0, 2.5);
      midS = follow(midS, run ? lv.mid : 0, dt, 0.6, 1.8);
      highS = follow(highS, run ? lv.high : 0, dt, 0.25, 0.9);
      enSlow = follow(enSlow, run ? lv.energy : 0, dt, 1.2, 3.5);
      volS = follow(volS, run ? lv.vol : 0, dt, 0.3, 1.5);

      const tm = 0.25 + 0.75 * mv;                    // Movement：広がる速さ・ゆらぎの速さ
      clk += dt * tm;
      const cp = clamp(st.complexity / 1.5, 0, 1);

      /* 立ち上がりの検出：音量の急な増加 と 波形エネルギーの急な増加 */
      volSlow = follow(volSlow, run ? lv.vol : 0, dt, 0.5, 0.9);
      let o = 0;
      if (run) {
        o = clamp(((lv.vol - volSlow) - 0.03) / 0.18, 0, 1);
        const w = frame.wave;
        if (w) {
          let s = 0, n = 0;
          for (let i = 0; i < w.length; i += 4) { const x = (w[i] - 128) / 128; s += x * x; n++; }
          const rms = Math.sqrt(s / n);
          const ratio = (rms - rmsSlow) / (rmsSlow + 0.02);
          rmsSlow = follow(rmsSlow, rms, dt, 0.25, 0.6);
          if (rms > 0.02) o = Math.max(o, clamp((ratio - 0.25) / 0.9, 0, 1) * 0.9);
        }
      }
      if (o > P.ONSET_THR && tt - lastOnset > P.ONSET_COOLDOWN) {
        lastOnset = tt;
        const strength = clamp(0.3 + 0.5 * o + 0.2 * volS, 0, 1);
        spawn(e, st, { strength, force: o > 0.6 });
        if (o > 0.6) {                                 // 強い立ち上がりは、少し遅れてもう1つ
          pending.push({ t: tt + P.ECHO_DELAY, strength: strength * 0.7 });
        }
      }
      for (let i = pending.length - 1; i >= 0; i--) {
        if (tt >= pending[i].t) { spawn(e, st, { strength: pending[i].strength }); pending.splice(i, 1); }
      }

      /* 音がなくても生まれる波紋：間隔は energy が高いほど短く、ばらつきを持たせる */
      nextIdle -= dt * (0.6 + 0.5 * mv) * (1 + P.ENERGY_RATE * clamp(enSlow * 1.4, 0, 1)) * (0.7 + 0.6 * cp);
      if (nextIdle <= 0) {
        nextIdle = rand(P.IDLE_EVERY[0], P.IDLE_EVERY[1]);
        spawn(e, st, { strength: rand(0.25, 0.5) + 0.2 * volS });
      }

      /* high：小さく細かな波紋 */
      if (highS > 0.18) {
        nextSmall -= dt * (0.4 + 3.5 * highS);
        if (nextSmall <= 0) {
          nextSmall = rand(0.5, 1.2);
          let nSmall = 0;
          for (const r of ripples) if (r.small && !r.dying) nSmall++;
          if (nSmall < P.HIGH_SMALL_MAX) spawn(e, st, { small: true, strength: 0.3 + 0.5 * highS });
        }
      }

      /* 波紋の成長。音が止まっても寿命まで広がり続ける（一斉には消えない） */
      for (let i = ripples.length - 1; i >= 0; i--) {
        const r = ripples[i];
        r.age += dt * tm;
        const u = r.age / r.life;
        if (r.dying) r.fade = Math.max(0, r.fade - dt / 2.5);   // ゆっくり消す
        if (u >= 1 || r.fade <= 0.01) { ripples.splice(i, 1); continue; }
        r.r = r.maxR * (1 - Math.pow(1 - u, P.EASE));
        const fadeIn = smooth(0, 0.08, u);                       // 生まれるときはふわっと現れる
        r.alpha = r.a0 * fadeIn * Math.pow(1 - u, 1.5) * r.fade;
      }
    }

    /* ---------- draw ---------- */
    function ringPath(c, r, rad, k, u) {
      // わずかに歪んだ輪。広がるほど歪みが少し増える
      const grow = 0.6 + 0.8 * u;
      const e1 = r.e1 * grow, e2 = r.e2 * grow;
      const seg = clamp(Math.round(rad / 6), 24, 80);
      const rot = r.p1 + r.spin * clk;
      c.beginPath();
      for (let i = 0; i <= seg; i++) {
        const th = (i / seg) * TAU;
        const rr = rad * (1 + e1 * Math.cos(2 * th + rot) + e2 * Math.cos(3 * th + r.p2 - r.spin * clk * 0.7 + k));
        const x = r.x + Math.cos(th) * rr, y = r.y + Math.sin(th) * rr;
        if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
      }
    }

    function draw(ctx, e, frame, st) {
      const { W, H } = e;
      const cp = clamp(st.complexity / 1.5, 0, 1);

      /* 現フレーム：黒地に、波紋の線を加算合成で重ねる（重なった所は明るくなる） */
      cctx.setTransform(qs, 0, 0, qs, 0, 0);
      cctx.globalCompositeOperation = 'source-over';
      cctx.fillStyle = BG;
      cctx.fillRect(0, 0, W, H);
      cctx.globalCompositeOperation = 'lighter';
      cctx.lineJoin = 'round';

      for (const r of ripples) {
        if (r.alpha < 0.005) continue;
        const u = r.age / r.life;
        const wBase = r.w0 * (1 - 0.45 * u);
        const sp = r.lam * (0.7 + 0.3 * (1 - u));             // 輪の間隔の基準
        let off = 0;
        for (let k = 0; k < r.rings; k++) {
          if (k > 0) off += sp * r.gaps[k - 1];
          const rad = r.r - off;                              // 先頭の輪(k=0)から内側へ
          if (rad < 2) break;                                 // まだ生まれていない輪は描かない
          const fr = clamp(rad / r.maxR, 0, 1);
          const a = r.alpha * (1 - P.RING_FADE * fr);         // 外側ほど薄く
          if (a < 0.004) break;
          ringPath(cctx, r, rad, k, u);
          cctx.strokeStyle = `rgba(${r.gray},${r.gray},${r.gray},${a.toFixed(3)})`;
          cctx.lineWidth = Math.max(0.5, wBase * (1 - P.RING_TAPER * fr));   // 外側ほど細く
          cctx.stroke();
        }
      }

      /* 干渉：2つの波紋の先頭の輪が交わる点に、小さな印を付ける */
      if (cp > 0.25) {
        let marks = 0;
        cctx.lineWidth = 1;
        for (let i = 0; i < ripples.length && marks < P.MARK_MAX; i++) {
          const A = ripples[i];
          if (A.alpha < 0.05 || A.small) continue;
          for (let j = i + 1; j < ripples.length && marks < P.MARK_MAX; j++) {
            const B = ripples[j];
            if (B.alpha < 0.05 || B.small) continue;
            const dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy);
            if (d < 1 || d >= A.r + B.r || d <= Math.abs(A.r - B.r)) continue;
            const a = (A.r * A.r - B.r * B.r + d * d) / (2 * d);
            const h2 = A.r * A.r - a * a;
            if (h2 <= 0) continue;
            const h = Math.sqrt(h2);
            const mx = A.x + dx * a / d, my = A.y + dy * a / d;
            const al = Math.min(1, P.MARK_ALPHA * Math.min(A.alpha, B.alpha) / P.ALPHA_MAX);
            if (al < 0.03) continue;
            cctx.strokeStyle = `rgba(${P.MARK_GRAY},${P.MARK_GRAY},${P.MARK_GRAY},${al.toFixed(3)})`;
            for (let s = -1; s <= 1; s += 2) {
              const px = mx + s * (-dy / d) * h, py = my + s * (dx / d) * h;
              cctx.beginPath();
              cctx.arc(px, py, 2.2, 0, TAU);
              cctx.stroke();
              marks++;
            }
          }
        }
      }
      cctx.globalCompositeOperation = 'source-over';

      /* 残像：前フレームの像と混ぜる（Afterimage 0 で即時、2 で長く残る） */
      tctx.setTransform(1, 0, 0, 1, 0, 0);
      tctx.globalAlpha = needClear ? 1 : fadeAlpha(st.afterimage);
      tctx.drawImage(cur, 0, 0);
      tctx.globalAlpha = 1;
      needClear = false;

      ctx.fillStyle = BG;
      ctx.fillRect(0, 0, W, H);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(trail, 0, 0, W, H);
      grain.draw(frame.t, W, H, GRAIN_ALPHA * st.grain);
    }

    return {
      update, draw,
      resize(e) { allocate(e); },
      dispose() { cur.width = cur.height = trail.width = trail.height = 0; ripples.length = 0; pending.length = 0; }
    };
  }
});
