/* DESIGN 03 — SNOW
 * 黒い空間に雪が静かに降り続け、時間とともに増え、やがて白い霧のような空間に包まれていく。
 * 激しい吹雪ではなく、静けさ・奥行き・包まれる感覚を大切にした、モノクロームの抽象映像。
 *
 * 軽さを最優先（iPhone Safari）
 *   ・Canvas 2Dのみ。粒子は最大約1000粒。配列（型付き配列）を使い回し、毎フレームの生成はしない
 *   ・粒子は小さなスプライト画像（起動時に1回だけ作成）かfillRectで描く。ctx.filterやshadowBlurは使わない
 *   ・霧は、小さな画像（80x140px）を拡大して重ねるだけ。重い画像処理はしない
 *
 * 雪のしくみ
 *   ・降雪量 S（0..1）が1本の連続した値で、粒子数・落下・横の揺れ・霧のきっかけを決める
 *     FLURRY(〜0.3) → SNOWFALL(〜0.6) → HEAVY SNOW(〜0.85) → WHITEOUT(それ以上) は、Sを自然に通り抜けるだけで、切り替えはない
 *   ・奥行きは3層：遠景（小さく薄く遅い）／中景（標準）／近景（大きく柔らかく速い）
 *
 * 音との対応（共通のframe.levelを使用）
 *   energy : 降雪量Sの目標と、霧の濃さ。どちらも長い時間をかけて追従（瞬間の音量では増減しない）
 *   low    : 落下速度のゆったりした揺らぎ
 *   mid    : 横揺れの速さ・横風のうねり（軌道の変化）
 *   high   : 遠景・中景の細かな震え
 *   vol    : 全体の動きの強さ（ほんの少し）
 *   無音でも、少量の雪（FLURRY）が降り続ける。音楽が静まると、時間をかけて霧が晴れ、雪が減る。
 *
 * 設定（共通設定のキーを流用） Movement=movement / Density=complexity / Wind=wind / Grain=grain
 *
 * 動作確認用：URLの末尾に ?snowspeed=6 を付けると、時間変化が6倍の速さになる（通常は1）。
 */
RV.registerDesign({
  id: 'snow',
  name: 'SNOW',
  order: 3,
  desc: '黒い空間に降り続ける雪。音楽とともに少しずつ増え、やがて白い霧に包まれ、また静かに晴れていく。',
  supports: ['movement', 'complexity', 'wind', 'grain'],
  settingLabels: { complexity: 'DENSITY' },   // 設定画面での表示名（キーは共通のまま）

  create(env) {
    const { clamp, follow } = RV.util;
    const BG = '#050505';
    const TAU = Math.PI * 2;

    /* ================= 調整パラメータ ================= */
    const P = {
      // --- 時間変化（秒）。大きいほどゆっくり ---
      SNOW_BASE: 0.10,                   // 無音のときの降雪量（FLURRY）
      SNOW_UP: 16, SNOW_DOWN: 28,        // 降雪量が増える／減る時定数
      EN_AVG_UP: 24, EN_AVG_DOWN: 36,    // 霧のための、長時間平均energyの時定数
      FOG_UP: 14, FOG_DOWN: 24,          // 霧が濃くなる／晴れる時定数
      EN_SNOW: [0.10, 0.60],             // energyがこの範囲で、降雪量の目標が最小→最大
      EN_FOG: [0.25, 0.60],              // 長時間平均energyがこの範囲で、霧が薄→濃
      // --- 粒子数 ---
      COUNT_MIN: 28, COUNT_MAX: 900,     // 降雪量0〜1での粒子数（Density=1のとき）
      POOL: [500, 380, 120],             // 遠景・中景・近景の最大数（合計1000）
      SHARE: [0.50, 0.38, 0.12],         // 粒子数の配分
      // --- 霧 ---
      FOG_GRAY: 208,                     // 霧の明るさ（真っ白にはしない）
      FOG_ALPHA: 0.85,                   // 霧の濃さの上限
      HAZE_MAX: 0.22,                    // HEAVY SNOWで黒がじわじわ減るための薄い霧
      GRAIN_ALPHA: 0.05
    };
    const TS = clamp(parseFloat(new URLSearchParams(window.location.search).get('snowspeed')) || 1, 0.25, 30);

    const rand = (a, b) => a + (b - a) * Math.random();
    const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

    /* ---------- 画面サイズに応じた基準 ---------- */
    let W = env.W, H = env.H;
    let u = clamp(Math.min(W, H) / 390, 0.8, 1.6);   // 粒子の大きさの基準
    let vs = clamp(H / 800, 0.7, 1.4);               // 落下速度の基準

    /* ---------- スプライト（起動時に1回だけ作る） ---------- */
    function makeSprite(size, gray, stops) {
      const c = document.createElement('canvas');
      c.width = c.height = size;
      const x = c.getContext('2d');
      const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      stops.forEach(([p, a]) => g.addColorStop(p, `rgba(${gray},${gray},${gray},${a})`));
      x.fillStyle = g;
      x.fillRect(0, 0, size, size);
      return c;
    }
    const sprMid = makeSprite(32, 238, [[0, 1], [0.45, 0.9], [1, 0]]);          // 中景：芯のある小さな粒
    const sprNear = makeSprite(64, 248, [[0, 0.95], [0.35, 0.5], [1, 0]]);      // 近景：ぼけた大きな粒

    // 霧の画像（小さく作って拡大する）。柔らかな濃淡のむら付き
    function makeFogTex() {
      const w = 80, h = 140;
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const x = c.getContext('2d');
      const g0 = P.FOG_GRAY;
      x.fillStyle = `rgba(${g0},${g0},${g0 + 2},0.38)`;
      x.fillRect(0, 0, w, h);
      for (let k = 0; k < 16; k++) {
        const px = rand(0, w), py = rand(0, h), r = rand(22, 60);
        const g = x.createRadialGradient(px, py, 0, px, py, r);
        g.addColorStop(0, `rgba(${g0 + 14},${g0 + 14},${g0 + 16},0.55)`);
        g.addColorStop(1, `rgba(${g0 + 14},${g0 + 14},${g0 + 16},0)`);
        x.fillStyle = g;
        x.fillRect(0, 0, w, h);
      }
      return c;
    }
    const fogA = makeFogTex(), fogB = makeFogTex();

    // 周辺をわずかに暗くして奥行きを出す
    const vig = (() => {
      const w = 64, h = 112;
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const x = c.getContext('2d');
      const g = x.createRadialGradient(w / 2, h / 2, h * 0.18, w / 2, h / 2, h * 0.62);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,0.6)');
      x.fillStyle = g;
      x.fillRect(0, 0, w, h);
      return c;
    })();

    const grain = RV.util.makeGrain(env.ctx);

    /* ---------- 粒子（3層、型付き配列） ---------- */
    // kind 0=遠景 1=中景 2=近景
    function makeLayer(kind) {
      const n = P.POOL[kind];
      return {
        kind, n, share: P.SHARE[kind],
        on: new Uint8Array(n),
        x: new Float32Array(n), y: new Float32Array(n),
        vy: new Float32Array(n), sz: new Float32Array(n), al: new Float32Array(n),
        fq: new Float32Array(n), amp: new Float32Array(n), ph: new Float32Array(n), sw: new Float32Array(n),
        wind: kind === 0 ? 0.5 : kind === 1 ? 1 : 1.6   // 横風の効き方（近いほど大きく流れる）
      };
    }
    const layers = [makeLayer(0), makeLayer(1), makeLayer(2)];

    // 粒子ごとの性格（大きさ・濃さ・速さ・揺れ）。起動時に1回だけ決める
    function seed(L, i) {
      if (L.kind === 0) {            // 遠景：非常に小さく、薄く、ゆっくり
        L.sz[i] = rand(1.0, 1.9); L.al[i] = rand(0.18, 0.50);
        L.vy[i] = rand(12, 26); L.amp[i] = rand(2, 8);
      } else if (L.kind === 1) {     // 中景：標準
        L.sz[i] = rand(2.2, 4.4); L.al[i] = rand(0.30, 0.80);
        L.vy[i] = rand(32, 62); L.amp[i] = rand(6, 18);
      } else {                       // 近景：大きく柔らかく、大きいほど薄い。速く通り過ぎる
        const s = rand(8, 20);
        L.sz[i] = s; L.al[i] = clamp(0.46 - (s - 8) / 12 * 0.28 + rand(-0.05, 0.05), 0.08, 0.5);
        L.vy[i] = rand(100, 180); L.amp[i] = rand(10, 26);
      }
      L.fq[i] = rand(0.4, 1.3);
      L.ph[i] = rand(0, TAU);
      L.sw[i] = rand(0, TAU);
    }
    // mode 0: 画面のどこか / 1: 画面の上の外（高さ半分ぶんに散らす） / 2: 上端のすぐ外（落ちきった粒の再利用）
    function place(L, i, mode) {
      L.x[i] = rand(0, W);
      const m = L.sz[i] * u * 0.5 + 4;
      L.y[i] = mode === 0 ? rand(0, H) : mode === 1 ? -m - rand(0, H * 0.5) : -m - rand(0, 24);
      L.on[i] = 1;
    }
    layers.forEach((L) => { for (let i = 0; i < L.n; i++) seed(L, i); });

    /* ---------- 状態 ---------- */
    let S = 0.05;                  // 降雪量 0..1（ゆっくり追従）
    let eLong = 0;                 // 長時間平均のenergy
    let F = 0;                     // 霧 0..1（ゆっくり濃く／薄く）
    let volS = 0, lowS = 0, midS = 0, highS = 0;
    let tt = 0;

    function countFor(st, k) {
      const c = st.complexity === undefined ? 1 : st.complexity;
      const dens = c <= 1 ? 0.2 + 0.8 * c : 1 + 0.11 * (c - 1);
      const N = (P.COUNT_MIN + (P.COUNT_MAX - P.COUNT_MIN) * Math.pow(S, 1.5)) * dens;
      return Math.min(layers[k].n, Math.round(N * layers[k].share));
    }

    // 最初の降雪量に合わせて、あらかじめ画面に雪を散らしておく
    (function prefill() {
      const st = { complexity: 1 };
      layers.forEach((L, k) => { const c = countFor(st, k); for (let i = 0; i < c; i++) place(L, i, 0); });
    })();

    function update(dt, frame, st) {
      const lv = frame.level;
      tt += dt;
      volS = follow(volS, lv.vol, dt, 0.25, 0.6);
      lowS = follow(lowS, lv.low, dt, 0.5, 0.9);
      midS = follow(midS, lv.mid, dt, 0.3, 0.8);
      highS = follow(highS, lv.high, dt, 0.12, 0.35);

      // 降雪量・霧：どちらも長い時間をかけて追従する（瞬間の音量では動かない）
      const sTarget = P.SNOW_BASE + (1 - P.SNOW_BASE) * smooth(P.EN_SNOW[0], P.EN_SNOW[1], lv.energy);
      S = follow(S, sTarget, dt, P.SNOW_UP / TS, P.SNOW_DOWN / TS);
      eLong = follow(eLong, lv.energy, dt, P.EN_AVG_UP / TS, P.EN_AVG_DOWN / TS);
      const fTarget = smooth(P.EN_FOG[0], P.EN_FOG[1], eLong) * smooth(0.5, 0.85, S);
      F = follow(F, fTarget, dt, P.FOG_UP / TS, P.FOG_DOWN / TS);

      // 設定
      const mv = st.movement === undefined ? 1 : st.movement;
      const wk = st.wind === undefined ? 1 : st.wind;

      // 降雪量による変化：HEAVYでは横の動きを控えめに
      const windStage = 1 - 0.65 * smooth(0.45, 0.85, S);
      const swayStage = 1 - 0.5 * smooth(0.35, 0.85, S);
      const motion = 0.4 + 0.6 * mv;
      // 落下：全体の動き（vol）と降雪量でわずかに速くなり、lowがゆったり揺らす
      const fall = motion * (0.85 + 0.3 * volS) * (0.8 + 0.35 * S);
      const lowUnd = 1 + lowS * (0.22 * Math.sin(tt * 0.55) + 0.12);
      // 横風：ゆっくりうねる。midで少し変化
      const gust = (Math.sin(tt * 0.071) + 0.6 * Math.sin(tt * 0.173 + 1.3) +
                    0.3 * Math.sin(tt * 0.41) * (0.3 + midS)) * 16 * wk * windStage * motion;
      const swayK = wk * swayStage * motion * (0.8 + 0.4 * volS) * (1 + 0.4 * midS);
      const fm = (1 + 0.7 * midS) * (0.5 + 0.5 * mv);      // 揺れの速さ（midで軌道が変わる）

      for (let k = 0; k < 3; k++) {
        const L = layers[k];
        const cnt = countFor(st, k);
        const on = L.on, x = L.x, y = L.y, vy = L.vy, amp = L.amp, fq = L.fq, sw = L.sw, sz = L.sz;
        const lw = L.wind * dt;
        for (let i = 0; i < L.n; i++) {
          if (!on[i]) {
            if (i >= cnt) continue;
            place(L, i, 1);                                  // 増えた分は、上から降りてくる
          }
          sw[i] += dt * fq[i] * fm;
          x[i] += Math.sin(sw[i]) * amp[i] * swayK * dt + gust * lw;
          y[i] += vy[i] * vs * fall * lowUnd * dt;
          const m = sz[i] * u * 0.5 + 4;
          if (x[i] < -m) x[i] += W + m * 2; else if (x[i] > W + m) x[i] -= W + m * 2;
          if (y[i] > H + m) {
            if (i < cnt) place(L, i, 2);                    // 上へ戻して再利用
            else on[i] = 0;                                  // 減る分は、画面の外へ落ちたら消える
          }
        }
      }
    }

    function drawFog(ctx, tex, a, scale, ox, oy) {
      if (a < 0.004) return;
      const w = W * scale, h = H * scale;
      ctx.globalAlpha = a;
      ctx.drawImage(tex, (W - w) / 2 + ox * W, (H - h) / 2 + oy * H, w, h);
    }

    function draw(ctx, e, frame, st) {
      const gr = st.grain === undefined ? 1 : st.grain;
      const mv = st.movement === undefined ? 1 : st.movement;
      ctx.globalAlpha = 1;
      ctx.fillStyle = BG;
      ctx.fillRect(0, 0, W, H);

      // 霧の濃さ：HEAVYでじわじわ黒が減る薄い霧 + 長時間のenergyによる霧
      const f = clamp(P.HAZE_MAX * smooth(0.55, 0.95, S) + F, 0, 1) * P.FOG_ALPHA;
      // 粒子の質感（Grain）：ちらつきと粗さ
      const tw = 0.10 * gr + 0.22 * highS * (0.5 + 0.5 * gr);
      const jHigh = (0.15 + 0.9 * highS) * (0.5 + 0.5 * mv);

      // ---- 遠景 ----
      {
        const L = layers[0];
        ctx.fillStyle = 'rgb(176,176,180)';
        for (let i = 0; i < L.n; i++) {
          if (!L.on[i]) continue;
          const a = L.al[i] * (1 + tw * Math.sin(L.sw[i] * 2.3 + L.ph[i]));
          ctx.globalAlpha = a > 1 ? 1 : a;
          const s = L.sz[i] * u * 0.75;
          ctx.fillRect(L.x[i] + Math.sin(tt * 13 + L.ph[i] * 7) * jHigh, L.y[i], s, s);
        }
      }
      // ---- 奥の霧 ----
      drawFog(ctx, fogA, f * 0.85, 1.4, Math.sin(tt * 0.043) * 0.12, Math.cos(tt * 0.037) * 0.08);

      // ---- 中景 ----
      {
        const L = layers[1];
        for (let i = 0; i < L.n; i++) {
          if (!L.on[i]) continue;
          const a = L.al[i] * (1 + tw * Math.sin(L.sw[i] * 2.3 + L.ph[i]));
          ctx.globalAlpha = a > 1 ? 1 : a;
          const d = L.sz[i] * u;
          ctx.drawImage(sprMid, L.x[i] - d / 2 + Math.sin(tt * 11 + L.ph[i] * 5) * jHigh * 0.5, L.y[i] - d / 2, d, d);
        }
      }
      // ---- 手前の霧と、周辺の暗がり ----
      drawFog(ctx, fogB, f * 0.7, 1.8, Math.cos(tt * 0.031 + 1) * 0.18, Math.sin(tt * 0.027) * 0.12);
      if (f > 0.02) {
        ctx.globalAlpha = 0.5 * (1 - 0.65 * f);
        ctx.drawImage(vig, 0, 0, W, H);
      }

      // ---- 近景 ----
      {
        const L = layers[2];
        for (let i = 0; i < L.n; i++) {
          if (!L.on[i]) continue;
          ctx.globalAlpha = L.al[i];
          const d = L.sz[i] * u;
          ctx.drawImage(sprNear, L.x[i] - d / 2, L.y[i] - d / 2, d, d);
        }
      }

      // ---- 全体にうっすら白いもや（真っ白にはしない） ----
      const veil = 0.10 * smooth(0.6, 1, f / P.FOG_ALPHA);
      if (veil > 0.004) {
        ctx.globalAlpha = veil;
        ctx.fillStyle = 'rgb(200,200,204)';
        ctx.fillRect(0, 0, W, H);
      }
      ctx.globalAlpha = 1;
      grain.draw(frame.t, W, H, P.GRAIN_ALPHA * gr);
    }

    function resize(e) {
      const ow = W, oh = H;
      W = e.W; H = e.H;
      u = clamp(Math.min(W, H) / 390, 0.8, 1.6);
      vs = clamp(H / 800, 0.7, 1.4);
      if (!ow || !oh) return;
      const kx = W / ow, ky = H / oh;
      layers.forEach((L) => { for (let i = 0; i < L.n; i++) { L.x[i] *= kx; L.y[i] *= ky; } });
    }

    function dispose() {
      [sprMid, sprNear, fogA, fogB, vig].forEach((c) => { c.width = c.height = 0; });
    }

    return { update, draw, resize, dispose };
  }
});
