/* DESIGN 02 — OSCILLOSCOPE（雲）
 * 「雲のように見える、抽象的な不定形のアニメーション」
 * 平面的でローファイな白〜グレーのシルエット。陰影・発光・3D表現は使わない。
 *
 * 形：楕円（本体7個＋Complexityで増える小さな出っ張り）を1つのパスにまとめて塗りつぶし、
 *     外側に暗い縁を重ねる。楕円の形・数・配置は最初のバージョンのまま。
 *
 * 雲は 左(L)・右(R)・中央(M) の3つの「塊」に分かれうる。各楕円は最初の配置から
 * どの塊に属するか（side/mid）が決まっていて、塊ごとに次の3つを別々に制御する。
 *   ① 大きさ  … 塊全体を、その塊の中心を基準に拡大縮小（楕円の形・配置は保つ）
 *   ② 距離    … 塊同士の離れ具合（ばね+ゆらぎで漂う）
 *   ③ 個性    … 塊ごとに違うばね・揺らぎ・成長率
 *
 * 音との対応
 *   vol/energy : 雲全体の膨張収縮／分裂の進み具合
 *   low        : 大きくゆっくりした揺れ、重心の移動
 *   mid        : 輪郭のうねり
 *   high, wave : 輪郭の細かな振動
 *   立ち上がり : 波形と音量の変化量から検出。塊が一瞬弾かれて伸び、分離が少し進む
 *
 * 分裂の考え方
 *   sep(2つに分かれる度合い)・tri(3つ目)は、音量が上がると素早く上がるが、
 *   下がってもすぐには戻らない。戻るのは「静かな時間の経過」「ランダムな融合の波」で、
 *   音が鳴っている間は戻りにくい。無音でも完全には止まらず、ゆっくり漂い続ける。
 *
 * 画面：塊が画面からはみ出してよい（縮小して収めることはしない）。
 */
RV.registerDesign({
  id: 'oscilloscope',
  name: 'OSCILLOSCOPE',
  order: 2,
  desc: '雲のようにも見える白とグレーの不定形。音楽に合わせて膨らみ、塊に分かれ、漂う。',
  supports: ['movement', 'complexity', 'grain', 'afterimage'],

  create(env) {
    const { clamp, follow, hash, jit } = RV.util;
    const BG = '#050505';
    const TAU = Math.PI * 2;
    const GRAIN_ALPHA = 0.06;
    const BUF_SCALE = 0.45;            // バッファの解像度（小さいほど粗く・軽い）

    /* ================= 調整パラメータ ================= */
    const P = {
      // --- 雲全体の大きさ（R = min(BW*0.34, H*0.2) に対する倍率）---
      SIZE_BASE: 0.90,        // 静かなときの基準サイズ
      SIZE_MAX: 1.20,         // 大きな音のときの全体サイズ
      CURVE: 0.6,             // 音量カーブ（1未満ほど小さな音量変化が大きく見える）
      EXPAND_TAU: 0.25,       // 膨張の速さ（秒。小さいほど素早い）
      SHRINK_TAU: 1.5,        // 縮小の速さ（秒）。音量の戻り(約0.7秒)と合わせて、9割戻るまで約4秒
      // --- 塊の大きさ（距離とは独立）---
      LOBE_GROW2: 0.70,       // 2つに分かれたとき、各塊が大きくなる割合（0.7 → 1.7倍）
      LOBE_GROW3: 0.90,       // 3つに分かれたとき（0.9 → 1.9倍）
      LOBE_VOL_MIX: 0.35,     // 塊の大きさのうち、現在の音量に追従する割合（残りは分裂の深さ）
      // --- 塊同士の距離（大きさとは独立。Rに対する比）---
      LOBE_DIST: 1.00,        // 左右の塊の離れる距離
      DIST3_MID: 1.00,        // 3つ目の塊が下へ出る距離
      DIST3_SIDE: 0.50,       // そのとき左右の塊が上がる量
      LAT_CAP: 0.40,          // 塊の中心が画面中心から離れてよい限度（画面幅比。0.5=画面の端。端で切れるのを許す）
      CENTER_LIMIT: 0.46,     // 塊の中心が画面中心から離れる最大量（画面幅比。0.5=画面の端）
      PINCH: 1.0,             // 分かれるとき中央の楕円が縮む割合（くびれの深さ）
      // --- 分裂のきっかけ ---
      SPLIT2: [0.22, 0.70],   // 音量が何割で2つに分かれ始め/完了するか
      SPLIT3: [0.66, 0.97],   // 3つ目が現れる範囲
      SEP_RISE_TAU: 1.0,      // 分裂が進む速さ（秒）
      TRI_RISE_TAU: 1.5,
      ONSET_KICK_SEP: 0.08,   // 立ち上がり1回で分裂が進む量
      ONSET_KICK_TRI: 0.06,
      KICK_CAP_SEP: 0.25,     // 立ち上がりで、音量から決まる分裂度をどれだけ超えられるか
      KICK_CAP_TRI: 0.15,
      KICK_PUSH: 0.40,        // 立ち上がりで塊が弾かれる強さ（R/秒）
      KICK_RANGE: 0.30,       // 弾かれ・ゆらぎで、塊が目標位置から離れてよい最大量（R単位）
      // --- 融合（音量が下がっただけでは戻らない）---
      SEP_DECAY: 0.012,       // ふだんの戻り(/秒)。約80秒で完全に戻る速さ
      LULL_DECAY: 0.05,       // 静かな時間が続いたあとの追加の戻り
      LULL_START: [3, 10],    // 静かな状態が何秒続くと「静かな時間」とみなすか
      WINDOW_DECAY: 0.06,     // ランダムに訪れる「融合の波」での戻り
      WINDOW_EVERY: [18, 40], // 融合の波が来る間隔（秒）
      WINDOW_LEN: 7,          // 融合の波の長さ（秒）
      TRI_DECAY_MUL: 2.5,     // 3つ目の塊は2つ目より戻りやすい
      // --- 自律的な動き ---
      ACT_FLOOR: 0.25,        // 無音でも残る動きの量（0で完全静止）
      WANDER: 0.07,           // 塊のゆらぎの大きさ（Rに対する比）
      MARGIN_FIT: false       // true にすると、以前のように画面内に収める
    };

    const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
    const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) * 2;
    const rand = (a, b) => a + (b - a) * Math.random();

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
      b.x0 = b.y0 = b.rxd = b.ryd = 0;
      b.wv = 0;                                        // 波形から得る細かな揺れ
      const px = Math.cos(b.a) * b.r * 1.25;           // 最初の配置の横位置 → どの塊に属するか
      b.side = Math.sign(px) * smooth(0.12, 0.26, Math.abs(px));
      b.mid = 1 - Math.abs(b.side);
      b.wL = Math.max(0, -b.side); b.wR = Math.max(0, b.side); b.wM = b.mid;
    });

    /* ---------- 3つの塊（それぞれ個性を持つ） ---------- */
    // x,y: 離れている量(R単位)  vx,vy: 速度  wx,wy: ゆらぎ  lam: 大きさ倍率
    const lobes = [
      { x: 0, y: 0, vx: 0, vy: 0, wx: 0, wy: 0, lam: 1, k: 2.0, zeta: 0.85, tau: 8,  std: 1.00, grow: 1.00, ph: 0.3, dx: -1, dy: 0.0 },
      { x: 0, y: 0, vx: 0, vy: 0, wx: 0, wy: 0, lam: 1, k: 2.6, zeta: 0.80, tau: 10, std: 1.15, grow: 0.94, ph: 2.1, dx: 1,  dy: 0.0 },
      { x: 0, y: 0, vx: 0, vy: 0, wx: 0, wy: 0, lam: 1, k: 1.7, zeta: 0.90, tau: 12, std: 0.90, grow: 0.55, ph: 4.0, dx: 0,  dy: 1.0 }
    ];

    /* ---------- 状態 ---------- */
    let sizeLvl = 0;                   // 音量 → 全体サイズ（膨張は速く・縮小はゆっくり）
    let sep = 0, tri = 0;              // 分裂の度合い（音量に対して非対称・戻りは時間経過）
    let enSlow = 0, actS = 0, act = P.ACT_FLOOR;
    let volSlow = 0, rmsSlow = 0, kickEnv = 0, kickIn = 0, lastKick = -9, tt = 0;
    let lowS = 0, midS = 0, highS = 0;
    const tgtS = [[0, 0], [0, 0], [0, 0]];   // 塊の目標位置（なめらかにして、立ち上がりで目標が飛んでも塊が飛ばないようにする）
    let pinchS = 0, emergeS = 0;        // くびれ・第3の塊の育ち具合（滑らかにして、中央の楕円が急に伸縮しないようにする）
    let sepTv = 0, triTv = 0;           // 音量から決まる分裂度（立ち上がりで超えられる上限の基準）
    let quietT = 0, mw = 0, windowT = 0, nextWindow = rand(P.WINDOW_EVERY[0], P.WINDOW_EVERY[1]);
    const com = { x: 0, y: 0 };        // 雲全体の重心のゆらぎ
    let clk = 0;
    let latCapR = 1;                   // 画面幅から決まる左右の距離の上限(R単位)。drawで更新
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

    /* ---------- 立ち上がり（音の変化）への反応 ---------- */
    function kick(o, mv) {
      kickIn = Math.max(kickIn, o);
      if (enSlow > 0.12) {
        // 立ち上がりでも、音量から決まる分裂度を少ししか超えない（リズムだけで3つに分かれ続けない）
        sep = Math.max(sep, Math.min(sepTv + P.KICK_CAP_SEP, sep + P.ONSET_KICK_SEP * o));
        if (sep > 0.5) tri = Math.max(tri, Math.min(sep, triTv + P.KICK_CAP_TRI, tri + P.ONSET_KICK_TRI * o));
      }
      const f = P.KICK_PUSH * Math.pow(o, 1.3) * mv;
      for (let i = 0; i < 3; i++) {
        const L = lobes[i];
        const gain = i < 2 ? 0.4 + 0.6 * sep : 0.2 + 0.8 * tri;   // まだ存在しない塊はあまり弾かない
        const j = rand(0.6, 1.2) * gain;
        L.vx += (L.dx * j + gauss() * 0.15 * gain) * f;
        L.vy += (L.dy * j + gauss() * 0.15 * gain) * f;
      }
    }

    /* ---------- update ---------- */
    function update(dt, frame, st) {
      const lv = frame.level;
      const run = frame.running;       // マイク停止中（選択画面）は無音として扱う
      const mv = st.movement;
      tt += dt;

      const vol = run ? lv.vol : 0;
      const vIn = run ? 0.7 * lv.vol + 0.3 * lv.energy : 0;          // 分裂用（ゆっくりめ）
      const vSize = run ? 0.85 * lv.vol + 0.15 * lv.energy : 0;      // サイズ用（音に素早く追従）
      const en = run ? lv.energy : 0;

      lowS = follow(lowS, run ? lv.low : 0, dt, 1.2, 2.8);
      midS = follow(midS, run ? lv.mid : 0, dt, 0.8, 2.0);
      highS = follow(highS, run ? lv.high : 0, dt, 0.8, 2.0);

      // 活動量：音が止まっても数秒〜十数秒かけて落ち着く。完全にはゼロにしない
      enSlow = follow(enSlow, en, dt, 1.5, 4.0);
      actS = follow(actS, en, dt, 0.8, 6.0);
      act = P.ACT_FLOOR + (1 - P.ACT_FLOOR) * clamp(actS * 1.3, 0, 1);
      const drive = clamp((enSlow - 0.30) / 0.5, 0, 1);

      // 雲全体のサイズ：膨張は素早く、縮小は数秒かけて（途中で音が上がれば即座に膨張へ）
      const drv = Math.pow(clamp(vSize, 0, 1), P.CURVE);
      sizeLvl = follow(sizeLvl, drv, dt, P.EXPAND_TAU, P.SHRINK_TAU);

      // 立ち上がりの検出：音量の急な増加 と 波形エネルギーの急な増加
      volSlow = follow(volSlow, vol, dt, 0.5, 0.9);
      let o = 0;
      if (run) {
        o = clamp((vol - volSlow - 0.03) / 0.18, 0, 1);
        const w = frame.wave;
        if (w) {
          let s = 0, n = 0;
          for (let i = 0; i < w.length; i += 4) { const x = (w[i] - 128) / 128; s += x * x; n++; }
          const rms = Math.sqrt(s / n);
          const ratio = (rms - rmsSlow) / (rmsSlow + 0.02);
          rmsSlow = follow(rmsSlow, rms, dt, 0.25, 0.6);
          if (rms > 0.02) o = Math.max(o, clamp((ratio - 0.25) / 0.9, 0, 1) * 0.9);
          // 波形の標本を輪郭の細かな揺れに使う（ローパスして滑らかに）
          for (let i = 0; i < blobs.length; i++) {
            const raw = (w[(i * 53 + 7) % w.length] - 128) / 128;
            blobs[i].wv = follow(blobs[i].wv, raw, dt, 0.05, 0.05);
          }
        }
      }
      if (o > 0.15 && tt - lastKick > 0.28) { lastKick = tt; kick(o, mv); }   // 過敏にならないよう間隔を空ける
      kickIn *= Math.exp(-dt / 0.2);
      kickEnv = follow(kickEnv, kickIn, dt, 0.08, 0.6);   // 立ち上がりの伸びも、なめらかに立ち上がってゆっくり戻る

      // 分裂：音量で素早く進む。下がってもすぐには戻らず、時間経過・静けさ・融合の波で戻る
      const triEnable = smooth(0.3, 0.9, st.complexity);
      const sepT = smooth(P.SPLIT2[0], P.SPLIT2[1], vIn);
      const triT = smooth(P.SPLIT3[0], P.SPLIT3[1], vIn) * triEnable;
      sepTv = sepT; triTv = triT;
      if (sepT > sep) sep += (sepT - sep) * (1 - Math.exp(-dt / P.SEP_RISE_TAU));
      if (triT > tri) tri += (triT - tri) * (1 - Math.exp(-dt / P.TRI_RISE_TAU));

      if (enSlow < 0.12) quietT += dt; else quietT = Math.max(0, quietT - dt * 2);
      const lull = smooth(P.LULL_START[0], P.LULL_START[1], quietT);
      nextWindow -= dt;
      if (nextWindow <= 0) { windowT = P.WINDOW_LEN * rand(0.7, 1.3); nextWindow = rand(P.WINDOW_EVERY[0], P.WINDOW_EVERY[1]); }
      if (windowT > 0) windowT -= dt;
      mw = follow(mw, windowT > 0 ? 1 : 0, dt, 1.5, 2.0);

      const decay = (P.SEP_DECAY + P.LULL_DECAY * lull + P.WINDOW_DECAY * mw) * (1 - 0.75 * drive);
      sep = Math.max(sepT, sep - decay * dt);
      tri = Math.max(triT, tri - decay * P.TRI_DECAY_MUL * dt);
      tri = Math.min(tri, sep);
      sep = clamp(sep, 0, 1); tri = clamp(tri, 0, 1);

      clk += dt * (0.5 + 0.5 * mv) * (0.25 + 0.75 * act);

      // 塊ごとの大きさ：分裂が深いほど大きい。膨張は素早く・縮小は数秒かけて
      const struct = P.LOBE_GROW2 * sep + (P.LOBE_GROW3 - P.LOBE_GROW2) * tri;
      const volMix = (1 - P.LOBE_VOL_MIX) + P.LOBE_VOL_MIX * sizeLvl;
      for (const L of lobes) {
        const tgt = 1 + struct * L.grow * volMix * (1 + 0.06 * Math.sin(clk * 0.11 + L.ph) * act);
        L.lam = follow(L.lam, tgt, dt, P.EXPAND_TAU, P.SHRINK_TAU);
      }

      // 塊の位置：ばね（目標へ向かう）+ ゆらぎ（それぞれ違う速さで漂う）+ 弾き
      const lat = Math.min(P.LOBE_DIST, latCapR) * sep * (1 - 0.3 * tri);
      const targets = [
        [-lat, -P.DIST3_SIDE * tri],
        [lat, -P.DIST3_SIDE * tri],
        [0, P.DIST3_MID * tri]
      ];
      const h = Math.min(dt, 0.05);
      for (let i = 0; i < 3; i++) {
        tgtS[i][0] = follow(tgtS[i][0], targets[i][0], dt, 0.35, 0.35);
        tgtS[i][1] = follow(tgtS[i][1], targets[i][1], dt, 0.35, 0.35);
      }
      const wStd = (P.WANDER + 0.10 * sep) * act * mv;
      for (let i = 0; i < 3; i++) {
        const L = lobes[i];
        const gain = i < 2 ? 1 : 0.2 + 0.8 * tri;
        const sd = wStd * L.std * gain * Math.sqrt(2 / L.tau);   // OU過程：予測しにくいが滑らかな漂い
        L.wx += (-L.wx / L.tau) * h + sd * Math.sqrt(h) * gauss();
        L.wy += (-L.wy / L.tau) * h + sd * Math.sqrt(h) * gauss();
        const c = 2 * L.zeta * Math.sqrt(L.k);
        L.vx += (L.k * (tgtS[i][0] + L.wx - L.x) - c * L.vx) * h;
        L.vy += (L.k * (tgtS[i][1] + L.wy - L.y) - c * L.vy) * h;
        const sp = Math.hypot(L.vx, L.vy);
        if (sp > 1.4) { L.vx *= 1.4 / sp; L.vy *= 1.4 / sp; }     // 急な移動を防ぐ速度上限
        L.x += L.vx * h; L.y += L.vy * h;
        // 弾かれが重なっても、目標位置から離れすぎない（塊が画面外へ飛んでいかないように）
        const ex = clamp(L.x - tgtS[i][0], -P.KICK_RANGE, P.KICK_RANGE);
        const ey = clamp(L.y - tgtS[i][1], -P.KICK_RANGE, P.KICK_RANGE);
        if (ex !== L.x - tgtS[i][0]) L.vx *= 0.5;
        if (ey !== L.y - tgtS[i][1]) L.vy *= 0.5;
        L.x = tgtS[i][0] + ex; L.y = tgtS[i][1] + ey;
      }
      // 雲全体の重心：低音でゆっくり大きく、静かなときも少しだけ漂う
      const cs = 0.06 * (0.3 + lowS) * act * mv * Math.sqrt(2 / 14);
      com.x += (-com.x / 14) * h + cs * Math.sqrt(h) * gauss();
      com.y += (-com.y / 14) * h + cs * Math.sqrt(h) * gauss();

      const cp = clamp(st.complexity / 1.5, 0, 1);
      const nBump = Math.round(BUMPS * cp);
      for (const b of blobs) {
        // 分かれている間は公転をほぼ止め、塊の中身が入れ替わらないようにする
        b.ang += dt * b.w * mv * (0.02 + 0.9 * lowS + 0.25 * sizeLvl) * (1 - 0.85 * sep);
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
    const halfX = (rx, ry, c, s) => Math.sqrt(rx * rx * c * c + ry * ry * s * s);
    const halfY = (rx, ry, c, s) => Math.sqrt(rx * rx * s * s + ry * ry * c * c);

    function draw(ctx, e, frame, st) {
      const { W, H, BW } = e;
      const mv = st.movement;
      const tex = (midS + highS) * 0.5;
      const R0 = Math.min(BW * 0.34, H * 0.2);

      // 雲全体の大きさ
      const S = P.SIZE_BASE + (P.SIZE_MAX - P.SIZE_BASE) * sizeLvl + 0.02 * act * Math.sin(clk * 0.8);
      const R = R0 * S;
      latCapR = Math.max(0.15, (P.LAT_CAP * W - 0.45 * R) / R);   // 塊の中心が画面から大きく外れない範囲

      const cx = W / 2 + (R * 0.10 * lowS * Math.sin(clk * 0.37) + R * 0.03 * act * Math.sin(clk * 0.11) + com.x * R) * mv;
      const cyy = H * 0.42 + (R * 0.07 * lowS * Math.cos(clk * 0.29) + R * 0.02 * act * Math.cos(clk * 0.09) + com.y * R) * mv;

      /* 1) ひとつの雲としての位置・大きさ（輪郭のうねり=mid、細かな揺れ=high/wave） */
      for (const b of blobs) {
        let r = b.r, sz = b.s;
        if (b.kind === 0) {
          r *= 1 + 0.25 * lowS * Math.sin(clk * 0.4 + b.ph) * mv;
          sz *= 1 + (0.12 * Math.sin(clk * b.f * 3 + b.ph) * (0.15 * act + lowS)
                   + 0.08 * midS * Math.sin(clk * 0.8 + b.ph * 1.7)) * mv;
        } else {
          r *= 1 + 0.12 * Math.sin(clk * 1.1 + b.ph) * tex * mv;
          sz *= 1 + 0.5 * tex + 0.1 * Math.sin(clk * 0.9 + b.ph) * act;
        }
        const j = jit(b.ph, clk, 0.6 * mv * act * (0.3 + tex)) + b.wv * highS * 3 * mv;
        b.x0 = cx + Math.cos(b.ang) * r * R * 1.25 + j;
        b.y0 = cyy + Math.sin(b.ang) * r * R * 0.85 + j * 0.6;
        b.rx = Math.max(1, sz * R * b.asp);
        b.ry = Math.max(1, sz * R * 0.9);
        b.rot = b.rot0 + Math.sin(clk * 0.2 + b.ph) * 0.4 * mv * act;
      }

      /* 2) くびれ：塊が実際に離れた分だけ、中央の楕円が縮む。近づけば元に戻る */
      const LD = Math.max(0.2, P.LOBE_DIST);
      const dLR = (lobes[1].x - lobes[0].x) / (2 * LD);
      pinchS = follow(pinchS, smooth(0.05, 0.5, dLR), frame.dt, 0.3, 0.3);
      const pinch = pinchS;
      // 第3の塊は、実際に離れてから育つ（ゆらぎで少し動いただけでは現れない）
      emergeS = follow(emergeS, smooth(0.25, 0.8, Math.min(lobes[2].y / P.DIST3_MID, tri)), frame.dt, 0.4, 0.4);
      const emerge = emergeS;
      const kStretch = 1 + 0.10 * kickEnv * mv;                      // 立ち上がりで一瞬伸びる
      const kSquash = 1 - 0.04 * kickEnv * mv;

      let sw0 = 0, sx0 = 0, sy0 = 0, sw1 = 0, sx1 = 0, sy1 = 0, sw2 = 0, sx2 = 0, sy2 = 0;
      for (const b of blobs) {
        const pf = 1 - P.PINCH * pinch * b.mid * (1 - emerge);
        b.pf = pf;
        // 塊の中心は、くびれ前の位置と元の大きさで決める（縮みの途中で中心がぶれないように）
        const a = b.rx * b.ry * b.vis;
        sw0 += b.wL * a; sx0 += b.wL * a * b.x0; sy0 += b.wL * a * b.y0;
        sw1 += b.wR * a; sx1 += b.wR * a * b.x0; sy1 += b.wR * a * b.y0;
        sw2 += b.wM * a; sx2 += b.wM * a * b.x0; sy2 += b.wM * a * b.y0;
        // 縮む楕円は中心へも寄せる（バラバラの点にならず、くびれとして消える）
        b.x0 = cx + (b.x0 - cx) * pf;
        b.y0 = cyy + (b.y0 - cyy) * pf;
      }
      const cL = sw0 > 1e-3 ? [sx0 / sw0, sy0 / sw0] : [cx, cyy];
      const cR = sw1 > 1e-3 ? [sx1 / sw1, sy1 / sw1] : [cx, cyy];
      const cM = sw2 > 1e-3 ? [sx2 / sw2, sy2 / sw2] : [cx, cyy];

      /* 3) 各塊を「その塊の中心を基準に拡大」し、距離ぶん動かす（楕円の形・配置は保つ） */
      const [LL, LR, LM] = lobes;
      // 塊の中心は画面の外へ出きらない範囲に保つ（端で切れるのは許すが、塊が見えなくなるのは避ける）
      const loX = W / 2 - P.CENTER_LIMIT * W, hiX = W / 2 + P.CENTER_LIMIT * W;
      const loY = H * 0.06, hiY = H * 0.84;
      const uX = [clamp(cL[0] + LL.x * R, loX, hiX) - cL[0], clamp(cR[0] + LR.x * R, loX, hiX) - cR[0], clamp(cM[0] + LM.x * R, loX, hiX) - cM[0]];
      const uY = [clamp(cL[1] + LL.y * R, loY, hiY) - cL[1], clamp(cR[1] + LR.y * R, loY, hiY) - cR[1], clamp(cM[1] + LM.y * R, loY, hiY) - cM[1]];
      for (const b of blobs) {
        const lam = b.wL * LL.lam + b.wR * LR.lam + b.wM * LM.lam;
        const dx = b.wL * ((LL.lam - 1) * (b.x0 - cL[0]) + uX[0])
                 + b.wR * ((LR.lam - 1) * (b.x0 - cR[0]) + uX[1])
                 + b.wM * ((LM.lam - 1) * (b.x0 - cM[0]) + uX[2]);
        const dy = b.wL * ((LL.lam - 1) * (b.y0 - cL[1]) + uY[0])
                 + b.wR * ((LR.lam - 1) * (b.y0 - cR[1]) + uY[1])
                 + b.wM * ((LM.lam - 1) * (b.y0 - cM[1]) + uY[2]);
        b.x = b.x0 + dx;
        b.y = b.y0 + dy;
        b.rx = b.rx * b.pf * lam * kStretch;
        b.ry = b.ry * b.pf * lam * kSquash;
      }

      /* 4) （任意）画面内に収める。既定ではオフ：はみ出してよい */
      if (P.MARGIN_FIT) {
        const mx = Math.max(10, W * 0.03), A = W / 2 - mx;
        let ext = 0, up = 0, dn = 0;
        for (const b of blobs) {
          if (b.vis < 0.02) continue;
          const rx = b.rx * b.vis * 1.13, ry = b.ry * b.vis * 1.13, c = Math.cos(b.rot), s = Math.sin(b.rot);
          ext = Math.max(ext, Math.abs(b.x - W / 2) + halfX(rx, ry, c, s));
          up = Math.max(up, cyy - (b.y - halfY(rx, ry, c, s)));
          dn = Math.max(dn, (b.y + halfY(rx, ry, c, s)) - cyy);
        }
        let lim = 1;
        if (ext > 0) lim = Math.min(lim, A / ext);
        if (up > 0) lim = Math.min(lim, (cyy - mx) / up);
        if (dn > 0) lim = Math.min(lim, (H - mx - cyy) / dn);
        if (lim < 1) for (const b of blobs) {
          b.x = W / 2 + (b.x - W / 2) * lim; b.y = cyy + (b.y - cyy) * lim; b.rx *= lim; b.ry *= lim;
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
