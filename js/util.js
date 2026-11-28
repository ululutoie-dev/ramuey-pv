/* RamUey Visual PV 1.2 — 共通ユーティリティと、デザイン登録の仕組み */
window.RV = window.RV || { designs: [] };

// デザインの登録。各デザインファイルが読み込み時に呼ぶ
RV.registerDesign = (def) => {
  RV.designs.push(def);
  RV.designs.sort((a, b) => (a.order || 0) - (b.order || 0));
};

RV.util = {
  clamp: (v, a, b) => Math.min(b, Math.max(a, v)),
  // 上がるときと下がるときで時定数を変えるなめらかな追従
  follow: (cur, target, dt, up, down) =>
    cur + (target - cur) * (1 - Math.exp(-dt / (target > cur ? up : down))),
  hash: (a) => { const s = Math.sin(a * 12.9898) * 43758.5453; return s - Math.floor(s); },
  // グレーのみ（カラーは使わない）
  gray: (v, a) => `rgba(${v},${v},${v},${a})`,
  // 線の揺らぎ(px)：なめらかな揺れ + コマ送り的な微小なずれ
  jit(seed, t, amp) {
    const step = Math.floor(t * 7);
    const smooth = Math.sin(t * 0.8 + seed * 3.1) * 0.5 + Math.sin(t * 1.7 + seed * 1.3) * 0.25;
    const stepped = (RV.util.hash(seed * 17.3 + step) - 0.5) * 0.8;
    return (smooth + stepped) * amp;
  }
};

// 端末内だけに保存する（localStorage）。失敗しても動作は止めない
RV.store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch (_) { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
  }
};

// ローファイなグレイン。小さなタイルを1枚だけ作り、ずらしながら敷き詰める（軽量）
// 使う側がdraw(t, W, H, alpha)を毎フレーム呼ぶ。ARCHITECTUREは自前の実装のまま
RV.util.makeGrain = (ctx) => {
  const GR = 128;
  const tile = document.createElement('canvas');
  tile.width = tile.height = GR;
  const tctx = tile.getContext('2d');
  const img = tctx.createImageData(GR, GR);
  for (let i = 0; i < GR * GR; i++) {
    const v = Math.pow(Math.random(), 3) * 255;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  tctx.putImageData(img, 0, 0);
  const pattern = ctx.createPattern(tile, 'repeat');
  let gx = 0, gy = 0, gt = 0;
  return {
    draw(t, W, H, alpha) {
      if (alpha <= 0) return;
      if (t - gt > 0.12) {            // 約8fpsでずらす
        gt = t;
        gx = Math.floor(Math.random() * GR);
        gy = Math.floor(Math.random() * GR);
      }
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(gx, gy);
      ctx.fillStyle = pattern;
      ctx.fillRect(-GR, -GR, W + GR, H + GR);
      ctx.restore();
    }
  };
};
