/* DESIGN 05 — COSMOS
 * 黒い空間の星の間を、最初から静かに前進し続ける。音楽に応じて加速し、大きく盛り上がるとWARPへ移る。
 * 無音でも止まらない（CRUISE）。星は画面全体に分布し、中央の一点に集まり続けることはない。
 *
 * しくみ（疑似3D・軽量）
 *   ・星は 位置(x,y: 画面全体に一様) と 奥行き z(1=遠い〜0=手前) だけで管理。配列を使い回し、毎フレームの生成はしない
 *   ・zが小さくなる（手前に来る）ほど、大きく・明るくなる。画面の外へ向かうズレも、星ごとの向きに少しだけ出す
 *     向きは「中心から外向き」5〜6割と「ランダム」4〜5割で混ぜるので、全体が中心へ収束して見えない
 *   ・速いときだけ、その星の移動方向に短い線を描く（線は3段階の濃さにまとめて描画）
 *   ・手前を通り過ぎた星は、奥（z=1）の別の場所に戻る。星の数は変わらず、速度だけが上がる
 *
 * 状態は連続値で、段階の切り替えはない
 *   Q  （0..1）: CRUISE(0付近・無音でもゆっくり前進) → ACCELERATION(中間) → 加速の頂点(1付近)。長い時間のenergyにゆっくり追従（上がる約6秒／戻る約10秒）
 *   Wp （0..1）: WARP。加速が続き、さらにenergyが十分高い状態が続いたときだけ、ゆっくり立ち上がる
 *     Wpが上がると、星ごとの「中心からの距離の係数 rr」が小さくなり、星が周囲から中心へ流れ込む
 *     線は、RUSHの向き（外向きに伸びる）から、WARPの向き（中心へ向かう流れ）へ、連続的にブレンドされる
 *     音が静まるとWpが下がり、rrが1に戻って、通常の星空に戻る（星の位置が突然切り替わることはない）
 *
 * 音との対応（共通のframe.levelを使用）
 *   energy : Q（全体の移動速度）
 *   low    : 加速の強さ（移動速度に乗る）
 *   mid    : 星の動きの変化（横方向のゆらぎ）
 *   high   : 星の明るさ・小さな瞬き
 *   vol    : 動きの強さ（少しだけ）
 *   無音でも、CRUISEの速度で星は後方へ流れ続ける（前進感）。音楽が静まると、ゆっくりCRUISEへ戻る。
 *
 * 設定 Movement=movement / Density=complexity / Sensitivity=（エンジン共通） / Grain=grain
 * 動作確認用：URLに ?cosmosspeed=6 を付けると、時間変化が6倍の速さになる（通常は1）。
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
      WARP_EN: [0.50, 0.85],        // 平均energyがこの範囲で、WARPが0→1（加速より高いエネルギーが必要）
      WARP_AVG_UP: 8, WARP_AVG_DOWN: 6,  // WARP用の平均energyの時定数（秒）
      WARP_UP: 5, WARP_DOWN: 8,     // WARPが強まる／弱まる時定数（秒）
      WARP_PULL: 2.2,               // WARP全開のときの、中心へ流れ込む速さ（1/秒）
      WARP_TAIL: 0.11,              // WARPの線の長さ（流れ込む速さ×この値）
      WARP_TAIL_MAX: 170,           // WARPの線の長さの上限（px）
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
    const rr = new Float32Array(POOL), tx = new Float32Array(POOL), ty = new Float32Array(POOL);   // rr: 中心からの距離の係数(1=通常) / 線の尾のベクトル
    const len = new Float32Array(POOL), size = new Float32Array(POOL), al = new Float32Array(POOL);

    function respawn(i, anyDepth) {
      bx[i] = Math.random(); by[i] = Math.random();
      z[i] = anyDepth ? rand(0.05, 1) : 1;
      rr[i] = 1;
      // 向き：中心から外向き5〜6割・ランダム4〜5割で混ぜる（中心に収束して見えないように）
      const rx = bx[i] - 0.5, ry = by[i] - 0.5, rl = Math.hypot(rx, ry) || 1;
      const a = rand(0, TAU);
      let vx = 0.55 * rx / rl + 0.45 * Math.cos(a), vy = 0.55 * ry / rl + 0.45 * Math.sin(a);
      const vl = Math.hypot(vx, vy) || 1;
      dx[i] = vx / vl; dy[i] = vy / vl;
    }
    for (let i = 0; i < POOL; i++) {
      respawn(i, true);
      sp[i] = rand(0.6, 1.4);
      s0[i] = Math.pow(Math.random(), 2.2) * 1.1 + 0.5;   // 小さい星が中心
      br[i] = rand(0.45, 1);
      ph[i] = rand(0, TAU);
    }

    /* ---------- 状態 ---------- */
    let cntNow = 0;
    let Wp = 0, eW = 0;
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

      // WARP：加速が続き、さらにenergyが十分高いときだけ。ゆっくり立ち上がり、ゆっくり戻る
      eW = follow(eW, lv.energy, dt, P.WARP_AVG_UP / TS, P.WARP_AVG_DOWN / TS);
      Wp = follow(Wp, smooth(P.WARP_EN[0], P.WARP_EN[1], eW) * smooth(0.7, 0.95, Q), dt, P.WARP_UP / TS, P.WARP_DOWN / TS);
      const mv = st.movement === undefined ? 1 : st.movement;
      const gr = st.grain === undefined ? 1 : st.grain;
      const cnt = Math.min(POOL, countFor(st));
      // 速さ：CRUISE → ACCELERATION → 加速の頂点（lowが加速を、volが動きの強さを少し足す）
      const zv = mv * (P.Z_CRUISE + P.Z_MOVE * Q + P.Z_RUSH * Q * Q * Q) * (0.85 + 0.3 * volS) * (1 + 0.25 * lowS + 0.5 * lowS * Q);
      const sway = (2.5 + 7 * midS * (0.3 + Q)) * u;          // 横のゆらぎ（midで増える）
      const tw = 0.12 + 0.5 * highS;                            // 瞬き（highで増える）
      const grainK = 0.6 + 0.5 * gr;
      const kIn = P.WARP_PULL * Wp * Wp * (0.6 + 0.4 * mv);                       // 中心へ流れ込む速さ（Wpが小さいうちは極めて弱い）
      const recov = 1 - Math.exp(-0.6 * (1 - smooth(0, 0.5, Wp)) * dt);           // 収束が弱まると、rrが1へゆっくり戻る
      const cx = W / 2, cy = H / 2;

      for (let i = 0; i < cnt; i++) {
        z[i] -= zv * sp[i] * dt;
        if (z[i] < 0.03) respawn(i, false);
        let r = rr[i];
        if (kIn > 0.002) r *= Math.exp(-kIn * sp[i] * dt);
        r += (1 - r) * recov;
        if (r < 0.04) { respawn(i, false); r = 1; }       // 中心に着いた星は、奥の別の場所へ戻る（暗い星として現れる）
        rr[i] = r;
        const n = 1 - z[i];                                     // 手前度合い 0..1
        const off = n * n * P.SPREAD * R;                       // 手前ほど、外へずれる
        const wob = Math.sin(tt * 0.4 + ph[i]) * sway * (0.3 + n);
        sx[i] = bx[i] * W + dx[i] * off - dy[i] * wob;
        sy[i] = by[i] * H + dy[i] * off + dx[i] * wob;
        // WARP：位置を中心へ寄せる
        let ux = 0, uy = 0, dist = 0;
        if (r < 0.999) {
          sx[i] = cx + (sx[i] - cx) * r; sy[i] = cy + (sy[i] - cy) * r;
          ux = sx[i] - cx; uy = sy[i] - cy;
          dist = Math.sqrt(ux * ux + uy * uy) || 1;
          ux /= dist; uy /= dist;
        }
        // 線の尾：加速時（外向きに伸びる）→ WARP（周囲から中心へ流れ込む。尾は外側へ）を連続的にブレンド
        const lr = zv * sp[i] * P.STREAK * R * (0.4 + 1.2 * n);   // 手前の星ほど速く見える
        let lw = dist * kIn * sp[i] * P.WARP_TAIL;
        if (lw > P.WARP_TAIL_MAX) lw = P.WARP_TAIL_MAX;
        tx[i] = -(1 - Wp) * dx[i] * lr + Wp * ux * lw;
        ty[i] = -(1 - Wp) * dy[i] * lr + Wp * uy * lw;
        len[i] = Math.sqrt(tx[i] * tx[i] + ty[i] * ty[i]);
        size[i] = s0[i] * (0.5 + 2.2 * Math.pow(n, 1.5)) * u * grainK;
        const twk = 1 + tw * Math.sin(tt * 7 + ph[i] * 3);
        let a = br[i] * (0.15 + 0.85 * n) * twk * (0.5 + 0.5 * n + 0.3 * highS);
        // 中心に近づくほど薄れる（中心に光が溜まらないように）。WARP中は全体を少し明るく
        a *= (1 + 0.35 * Wp) * (0.2 + 0.8 * smooth(0.04, 0.3, r));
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
