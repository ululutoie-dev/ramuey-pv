/* RamUey Visual PV 1.2 — デザインエンジン
 * キャンバス・サイズ・描画ループ・デザイン切り替えだけを担当する。
 *
 * デザインの形（RV.registerDesign）:
 *   { id, name, order,
 *     create(env, settings) -> { update(dt, frame, settings), draw(ctx, env, frame, settings),
 *                                resize?(env), dispose?() } }
 *
 * env = { ctx, canvas, dpr, W, H, BW, BX }  BW/BXは縦長ステージの幅と左端
 * 各デザインは自分で背景を塗り、状態はcreate内に閉じ込める（デザイン同士は独立）。
 */
RV.Engine = class Engine {
  constructor(canvas, audio) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.audio = audio;
    this.env = { ctx: this.ctx, canvas, dpr: 1, W: 0, H: 0, BW: 0, BX: 0 };
    // STEP 4（EDIT MODE）で使う共通設定。今は既定値のまま各デザインへ渡すだけ
    this.settings = { sensitivity: 1, movement: 1, complexity: 1, grain: 1, afterimage: 1 };
    this.design = null;
    this.inst = null;
    this.onDesignChange = null;
    this.clock = 0;
    this.last = performance.now();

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
    // 縦長ステージ。横画面やプロジェクターでも構図が崩れないよう中央に置く
    e.BW = Math.min(e.W, e.H * 0.62);
    e.BX = (e.W - e.BW) / 2;
    if (this.inst && this.inst.resize) this.inst.resize(e);
  }

  setDesign(id) {
    const def = RV.designs.find((d) => d.id === id) || RV.designs[0];
    if (!def || def === this.design) return;
    if (this.inst && this.inst.dispose) this.inst.dispose();
    this.design = def;
    this.inst = def.create(this.env, this.settings);
    if (this.onDesignChange) this.onDesignChange(def);
  }

  stepDesign(dir) {
    const list = RV.designs;
    if (list.length < 2) return;
    const i = list.indexOf(this.design);
    this.setDesign(list[(i + dir + list.length) % list.length].id);
  }

  run() {
    const loop = (now) => {
      const dt = Math.min((now - this.last) / 1000, 0.1);
      this.last = now;
      this.clock += dt;
      const frame = this.audio.read(dt, this.clock);
      if (this.inst) {
        this.inst.update(dt, frame, this.settings);
        this.inst.draw(this.ctx, this.env, frame, this.settings);
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
};
