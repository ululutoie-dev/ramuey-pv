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
