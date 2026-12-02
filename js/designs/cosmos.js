/* DESIGN 05 — COSMOS
 * 黒い空間の星の間を、最初から静かに前進し続ける。音楽に応じて加速し、強い音が続くとDEEP WARP（宇宙の奥へ飛ぶ）へ。
 * SNOWが「その場に包まれる世界」なら、COSMOSは「自分が奥へ進んでいく世界」。
 *
 * しくみ（疑似3D・軽量）
 *   ・星は 位置(bx,by: 画面全体に一様) と 奥行き z(1=遠い〜0=手前) だけで管理。配列を使い回し、毎フレームの生成はしない
 *   ・手前に来る（zが小さい）ほど、大きく・明るくなる
 *   ・位置は2つの式を Pf（0..1）でブレンドする
 *       Pf=0 : 従来の巡航の式（ゆっくり外へ流れる。向きに少しばらつきがある）…通常航行の雰囲気はこのまま
 *       Pf=1 : 遠近法の式。消失点から、画面全体の星が放射状に手前へ飛んでくる（位置 = 消失点 + 基準位置のずれ × 1/奥行き）
 *     加速が進むにつれてPfが上がり、星の向きは「消失点から放射状」にそろう（ランダムに散らばらない）
 *   ・線は、星の動いた軌跡（消失点の方向へ伸びる尾）。速さ（遠近法では手前ほど急に速くなる）に比例して長くなる
 *   ・画面の外へ出た星は、奥(z=1)の別の場所へ戻る。星の数は変わらない
 *
 * 状態は連続値で、段階の切り替えはない
 *   Q  （0..1）: CRUISE(0付近・無音でもゆっくり前進) → ACCELERATION → 加速の頂点。長い時間のenergyにゆっくり追従（上がる約6秒／戻る約10秒）
 *   Wp （0..1）: DEEP WARP。加速が続き、さらに強いenergyが持続したときだけゆっくり立ち上がる（上がる約5秒／戻る約8秒）
 *     一瞬の大きな音では入らない。静まると、急停止せず、時間をかけてCRUISEへ戻る
 *
 * 音との対応（共通のframe.levelを使用）
 *   energy : Q（全体の速度）とDEEP WARPへの移行
 *   low    : 前進速度・加速の強さ
 *   mid    : 星の動きの変化（横方向のゆらぎ）
 *   high   : 星の明るさ・小さな瞬き
 *   vol    : 動きの強さ（少しだけ）
 *   無音でも、CRUISEの速度で星は後方へ流れ続ける（前進感）。
 *
 * 設定 Movement=movement / Density=complexity / Sensitivity=（エンジン共通） / Grain=grain
 * 動作確認用：URLに ?cosmosspeed=6 を付けると、時間変化が6倍の速さになる（通常は1）。
 * 元のファイル：backup/cosmos.before-deep-warp.js（これに差し替えればDEEP WARP追加前に戻る）
 */
RV.registerDesign({
  id: 'cosmos',
  name: 'COSMOS',
  order: 6,
  desc: '星の間を進み続ける宇宙空間。音楽とともに加速し、盛り上がるとワープへ。',
  supports: ['movement', 'complexity', 'grain'],
  settingLabels: { complexity: 'DENSITY' },

  create(env) {
    const { clamp, follow } = RV.util;
    const BG = '#050505';
    const TAU = Math.PI * 2;
    const POOL = 500;

    /* ================= 調整パラメータ ================= */
    const P = {
      Q_UP: 6, Q_DOWN: 10,          // Qが上がる／下がる時定数（秒）
      EN_RANGE: [0.10, 0.65],       // energyがこの範囲で、Qが0→1
      Z_CRUISE: 0.065,              // CRUISE（無音でも止まらない）のz方向の速さ（1/秒）。大きいほど巡航が速い
      Z_MOVE: 0.08,                 // Qに比例する速さ（ACCELERATION）
      Z_RUSH: 0.5,                  // Qの3乗に比例する速さ（加速の頂点）
      SPREAD: 0.5,                  // 手前に来るほど外へずれる量（画面半径に対する比）
      STREAK: 0.055,                 // 線の長さの基準（速さ×画面半径×この値）
      WARP_EN: [0.50, 0.85],        // 平均energyがこの範囲で、DEEP WARPが0→1（加速より高いエネルギーが必要）
      WARP_AVG_UP: 8, WARP_AVG_DOWN: 6,  // DEEP WARP用の平均energyの時定数（秒）
      WARP_UP: 5, WARP_DOWN: 8,     // DEEP WARPが強まる／弱まる時定数（秒）
      Z_DEEP: 0.35,                 // DEEP WARPで足される前進速度
      PERSP_Q: [0.15, 0.75],        // Qがこの範囲で、遠近法の式へのブレンド(Pf)が0→1（加速で放射状にそろっていく）
      TAU: 0.045, TAU_DEEP: 0.05,   // 軌跡の長さ＝（画面上の速さ）×この秒数。DEEP WARPで長くなる
      TAIL_MAX: 220,                // 軌跡の長さの上限（px）
      VP_Y: 0.47,                   // 消失点の高さ（画面の高さに対する比。ほんの少し上）
      STREAK_MIN: 3,                // これ以上の長さのとき線で描く（px）
      GRAIN_ALPHA: 0.045
    };
    const TS = clamp(parseFloat(new URLSearchParams(window.location.search).get('cosmosspeed')) || 1, 0.25, 30);

    const rand = (a, b) => a + (b - a) * Math.random();
    const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

    let W = env.W, H = env.H;
    let u = clamp(Math.min(W, H) / 390, 0.8, 1.6);
    let R = Math.hypot(W, H) / 2;

    // 星の柔らかい点（大きい星用）。起動時に1回だけ作る
    const spr = (() => {
      const s = 32, c = document.createElement('canvas');
      c.width = c.height = s;
      const x = c.getContext('2d');
      const g = x.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.35, 'rgba(255,255,255,0.7)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.fillRect(0, 0, s, s);
      return c;
    })();
    const grain = RV.util.makeGrain(env.ctx);

    /* ---------- 星（配列） ---------- */
    const bx = new Float32Array(POOL), by = new Float32Array(POOL);    // 画面上の基準位置 0..1
    const z = new Float32Array(POOL);                                   // 奥行き 1(遠)〜0(手前)
    const dx = new Float32Array(POOL), dy = new Float32Array(POOL);     // 移動方向（単位ベクトル）
    const sp = new Float32Array(POOL);                                  // 星ごとの速さの係数
    const s0 = new Float32Array(POOL), br = new Float32Array(POOL), ph = new Float32Array(POOL);
    const sx = new Float32Array(POOL), sy = new Float32Array(POOL);     // 描画位置（update で計算）
    const tx = new Float32Array(POOL), ty = new Float32Array(POOL);   // 線の尾のベクトル
    const len = new Float32Array(POOL), size = new Float32Array(POOL), al = new Float32Array(POOL);

    function respawn(i, anyDepth) {
      // 基準位置：画面全体に一様（消失点のごく近くは避ける。奥から来る星が中央に溜まらないように）
      for (let k = 0; k < 4; k++) {
        bx[i] = Math.random(); by[i] = Math.random();
        if (Math.hypot((bx[i] - 0.5) * W, (by[i] - P.VP_Y) * H) > 0.03 * R) break;
      }
      z[i] = anyDepth ? rand(0.05, 1) : 1;
      // 巡航時の向き：中心から外向き5〜6割・ランダム4〜5割（加速するとPfで消失点からの放射状にそろう）
      const rx = bx[i] - 0.5, ry = by[i] - 0.5, rl = Math.hypot(rx, ry) || 1;
      const a = rand(0, TAU);
      let vx = 0.55 * rx / rl + 0.45 * Math.cos(a), vy = 0.55 * ry / rl + 0.45 * Math.sin(a);
      const vl = Math.hypot(vx, vy) || 1;
      dx[i] = vx / vl; dy[i] = vy / vl;
    }
    for (let i = 0; i < POOL; i++) {
      sx[i] = W / 2; sy[i] = H / 2;
      respawn(i, true);
      sp[i] = rand(0.6, 1.4);
      s0[i] = Math.pow(Math.random(), 2.2) * 1.1 + 0.5;   // 小さい星が中心
      br[i] = rand(0.45, 1);
      ph[i] = rand(0, TAU);
    }

    /* ---------- 状態 ---------- */
    let cntNow = 0;
    let Wp = 0, eW = 0, Pf = 0;
    let Q = 0, volS = 0, lowS = 0, midS = 0, highS = 0, tt = 0;

    function countFor(st) {
      const c = st.complexity === undefined ? 1 : st.complexity;
      return Math.round(c <= 1 ? 160 + 240 * c : 400 + 100 * (c - 1));   // 160〜500
    }

    function update(dt, frame, st) {
      const lv = frame.level;
      tt += dt;
      volS = follow(volS, lv.vol, dt, 0.25, 0.6);
      lowS = follow(lowS, lv.low, dt, 0.35, 0.8);
      midS = follow(midS, lv.mid, dt, 0.3, 0.8);
      highS = follow(highS, lv.high, dt, 0.08, 0.3);
      Q = follow(Q, smooth(P.EN_RANGE[0], P.EN_RANGE[1], lv.energy), dt, P.Q_UP / TS, P.Q_DOWN / TS);

      // DEEP WARP：加速が続き、さらに強いenergyが持続したときだけ。ゆっくり立ち上がり、ゆっくり戻る
      eW = follow(eW, lv.energy, dt, P.WARP_AVG_UP / TS, P.WARP_AVG_DOWN / TS);
      Wp = follow(Wp, smooth(P.WARP_EN[0], P.WARP_EN[1], eW) * smooth(0.7, 0.95, Q), dt, P.WARP_UP / TS, P.WARP_DOWN / TS);
      Pf = Math.max(smooth(P.PERSP_Q[0], P.PERSP_Q[1], Q), Wp);   // 遠近法（消失点からの放射状）の度合い
      const mv = st.movement === undefined ? 1 : st.movement;
      const gr = st.grain === undefined ? 1 : st.grain;
      const cnt = Math.min(POOL, countFor(st));
      // 速さ：CRUISE → ACCELERATION → 加速の頂点 → DEEP WARP（lowが加速を、volが動きの強さを少し足す）
      const zv = mv * (P.Z_CRUISE + P.Z_MOVE * Q + P.Z_RUSH * Q * Q * Q + P.Z_DEEP * Wp) * (0.85 + 0.3 * volS) * (1 + 0.25 * lowS + 0.5 * lowS * Q);
      const sway = (2.5 + 7 * midS * (0.3 + Q)) * u * (1 - 0.7 * Pf);   // 横のゆらぎ（midで増える。遠近法では控えめ）
      const tw = 0.12 + 0.5 * highS;                            // 瞬き（highで増える）
      const grainK = 0.6 + 0.5 * gr;
      // 消失点（ほんの少しだけゆっくり動く）
      const vx = W / 2 + Math.sin(tt * 0.07) * 0.02 * W, vy = H * P.VP_Y + Math.cos(tt * 0.05) * 0.015 * H;
      const tau = P.TAU + P.TAU_DEEP * Wp;
      const mg = 40 * u;                                          // 画面の外へ出た星を戻す余白

      for (let i = 0; i < cnt; i++) {
        z[i] -= zv * sp[i] * dt;
        if (z[i] < 0.03 || sx[i] < -mg || sx[i] > W + mg || sy[i] < -mg || sy[i] > H + mg) respawn(i, false);
        const n = 1 - z[i];                                     // 手前度合い 0..1
        // (A) 巡航の式：手前ほど、外へゆっくりずれる
        const off = n * n * P.SPREAD * R;
        const wob = Math.sin(tt * 0.4 + ph[i]) * sway * (0.3 + n);
        let px = bx[i] * W + dx[i] * off - dy[i] * wob;
        let py = by[i] * H + dy[i] * off + dx[i] * wob;
        let lr = zv * sp[i] * P.STREAK * R * (0.4 + 1.2 * n);   // 手前の星ほど速く見える
        let ex = dx[i], ey = dy[i];
        if (Pf > 0.001) {
          // (B) 遠近法の式：消失点 + 基準位置のずれ × 1/奥行き。手前ほど急に外へ飛び、速くなる
          const den = 0.15 + 0.85 * z[i];
          const g = 1 / den;
          const rx0 = bx[i] * W - vx, ry0 = by[i] * H - vy;
          px += (vx + rx0 * g - px) * Pf;
          py += (vy + ry0 * g - py) * Pf;
          // 軌跡の長さ：画面上の速さ（基準距離×dg/dz×前進速度）×tau
          const bd = Math.sqrt(rx0 * rx0 + ry0 * ry0);
          let lp = bd * 0.85 * zv * sp[i] / (den * den) * tau;
          if (lp > P.TAIL_MAX) lp = P.TAIL_MAX;
          lr += (lp - lr) * Pf;
          // 向き：巡航の向き → 消失点から放射状 へブレンド
          let ux = px - vx, uy = py - vy;
          const ud = Math.sqrt(ux * ux + uy * uy) || 1;
          ex += (ux / ud - ex) * Pf; ey += (uy / ud - ey) * Pf;
          const el = Math.sqrt(ex * ex + ey * ey) || 1;
          ex /= el; ey /= el;
        }
        sx[i] = px; sy[i] = py;
        tx[i] = -ex * lr; ty[i] = -ey * lr;
        len[i] = lr;
        size[i] = s0[i] * (0.5 + 2.2 * Math.pow(n, 1.5)) * u * grainK;
        const twk = 1 + tw * Math.sin(tt * 7 + ph[i] * 3);
        let a = br[i] * (0.15 + 0.85 * n) * twk * (0.5 + 0.5 * n + 0.3 * highS);
        a *= 1 + 0.25 * Wp;                                     // DEEP WARP中は全体を少しだけ明るく
        al[i] = a > 1 ? 1 : a < 0 ? 0 : a;
      }
      cntNow = cnt;
    }

    function draw(ctx, e, frame, st) {
      const gr = st.grain === undefined ? 1 : st.grain;
      const cnt = cntNow;
      ctx.globalAlpha = 1;
      ctx.fillStyle = BG;
      ctx.fillRect(0, 0, W, H);

      // ---- 点（速くなるほど、頭の点だけ残して線へ移る） ----
      ctx.fillStyle = 'rgb(236,236,240)';
      for (let i = 0; i < cnt; i++) {
        const s = size[i];
        const fade = 1 - 0.65 * smooth(2, 5, len[i]);
        ctx.globalAlpha = al[i] * fade;
        if (s < 2.4) {
          const q = s < 1 ? 1 : s;
          ctx.fillRect(sx[i] - q / 2, sy[i] - q / 2, q, q);
        } else {
          ctx.drawImage(spr, sx[i] - s, sy[i] - s, s * 2, s * 2);
        }
      }

      // ---- 線（速いときだけ。奥・中・手前の3段階の濃さにまとめて描く） ----
      if (Q > 0.04 || Wp > 0.01) {
        ctx.strokeStyle = 'rgb(240,240,244)';
        ctx.lineCap = 'round';
        const qa = 0.5 + 0.5 * Q;
        for (let b = 0; b < 3; b++) {
          const lo = b === 0 ? 0 : b === 1 ? 0.4 : 0.75, hi = b === 0 ? 0.4 : b === 1 ? 0.75 : 1.01;
          ctx.lineWidth = (0.6 + 0.35 * b) * u;
          ctx.globalAlpha = (0.2 + 0.25 * b) * qa;
          ctx.beginPath();
          let any = false;
          for (let i = 0; i < cnt; i++) {
            if (len[i] < P.STREAK_MIN) continue;
            const n = 1 - z[i];
            if (n < lo || n >= hi) continue;
            ctx.moveTo(sx[i], sy[i]);
            ctx.lineTo(sx[i] + tx[i], sy[i] + ty[i]);
            any = true;
          }
          if (any) ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      grain.draw(frame.t, W, H, P.GRAIN_ALPHA * gr);
    }

    function resize(e) {
      W = e.W; H = e.H;
      u = clamp(Math.min(W, H) / 390, 0.8, 1.6);
      R = Math.hypot(W, H) / 2;
    }
    function dispose() { spr.width = spr.height = 0; }

    return { update, draw, resize, dispose };
  }
});
