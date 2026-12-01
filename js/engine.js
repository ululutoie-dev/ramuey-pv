/* RamUey Visual PV 1.2 — デザインエンジン
 * キャンバス・サイズ・描画ループ・デザイン切り替え・共通設定を担当する。
 *
 * デザインの形（RV.registerDesign）:
 *   { id, name, order, desc,
 *     supports?: ['movement','complexity','wind','grain','afterimage'],  // 対応する共通設定
 *     settingLabels?: { complexity: 'DENSITY' },                  // 設定画面の表示名を変えたいとき（任意）
 *     soon?: true,                                                // 未実装（選択不可）
 *     create(env, settings) -> { update(dt, frame, settings), draw(ctx, env, frame, settings),
 *                                resize?(env), dispose?() } }
 *
 * env = { ctx, canvas, dpr, W, H, BW, BX }  BW/BXは縦長ステージの幅と左端
 * 各デザインは自分で背景を塗り、状態はcreate内に閉じ込める（デザイン同士は独立）。
 * 設定は端末のlocalStorageにだけ保存する（他の端末には影響しない）。
 */
RV.SETTING_DEFAULTS = { sensitivity: 1, movement: 1, complexity: 1, wind: 1, grain: 1, afterimage: 1 };

RV.Engine = class Engine {
  constructor(canvas, audio) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.audio = audio;
    this.env = { ctx: this.ctx, canvas, dpr: 1, W: 0, H: 0, BW: 0, BX: 0 };
    this.settings = Object.assign({}, RV.SETTING_DEFAULTS);
    this.design = null;
    this.inst = null;
    this.onDesignChange = null;
    this.clock = 0;
    this.last = performance.now();
    this._f2 = null;
    this._lv2 = {};

    window.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 200));
    this.resize();
  }

  resize() {
    const e = this.env;
    e.dpr = Math.min(window.devicePixelRatio || 1, 2);
    e.W = window.innerWidth;
    e.H = window.innerHeight;
    this.canvas.width = Math.round(e.W * e.dpr);
    this.canvas.height = Math.round(e.H * e.dpr);
    this.ctx.setTransform(e.dpr, 0, 0, e.dpr, 0, 0);
    e.BW = Math.min(e.W, e.H * 0.62);
    e.BX = (e.W - e.BW) / 2;
    if (this.inst && this.inst.resize) this.inst.resize(e);
  }

  // 選択できる（実装済みの）デザイン
  available() { return RV.designs.filter((d) => d.create); }

  setDesign(id) {
    const def = this.available().find((d) => d.id === id) || this.available()[0];
    if (!def || def === this.design) return;
    if (this.inst && this.inst.dispose) this.inst.dispose();
    this.design = def;
    this._loadSettings(def.id);
    this.inst = def.create(this.env, this.settings);
    if (this.onDesignChange) this.onDesignChange(def);
  }

  /* ---------- 共通設定（端末ごとにlocalStorage） ---------- */
  isSupported(key) {
    // Sensitivityはエンジンが音声データに掛けるので全デザイン共通で有効
    return key === 'sensitivity' || !!(this.design && (this.design.supports || []).includes(key));
  }
  _loadSettings(id) {
    const all = RV.store.get('rv.settings', {});
    Object.assign(this.settings, RV.SETTING_DEFAULTS, all[id] || {});
  }
  saveSettings() {
    if (!this.design) return;
    const all = RV.store.get('rv.settings', {});
    all[this.design.id] = Object.assign({}, this.settings);
    RV.store.set('rv.settings', all);
  }
  resetSettings() {
    Object.assign(this.settings, RV.SETTING_DEFAULTS);
    this.saveSettings();
  }

  // 感度。1のときは元のframeをそのまま渡す（ARCHITECTUREの反応は変わらない）
  _applySensitivity(frame) {
    const s = this.settings.sensitivity;
    if (s === 1) return frame;
    const f = this._f2 || (this._f2 = {});
    Object.assign(f, frame);
    const lv = this._lv2, src = frame.level, clamp = RV.util.clamp;
    for (const k of ['vol', 'low', 'mid', 'high', 'energy']) lv[k] = clamp(src[k] * s, 0, 1);
    f.level = lv;
    return f;
  }

  run() {
    const loop = (now) => {
      const dt = Math.min((now - this.last) / 1000, 0.1);
      this.last = now;
      this.clock += dt;
      const frame = this._applySensitivity(this.audio.read(dt, this.clock));
      if (this.inst) {
        this.inst.update(dt, frame, this.settings);
        this.inst.draw(this.ctx, this.env, frame, this.settings);
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
};
