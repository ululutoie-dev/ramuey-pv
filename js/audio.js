/* RamUey Visual PV 1.2 — 音声解析エンジン
 * 解析ロジックはPV 1.1と同一。描画には一切触れず、毎フレーム共通形式の frame を返す。
 *
 * frame = {
 *   t, dt, running, sampleRate,
 *   level: { vol, low, mid, high, energy },   // すべて0..1（平滑化済み）
 *   wave: Uint8Array | null,                   // 波形（OSCILLOSCOPE用・128が中心）
 *   spectrum: Uint8Array | null                // スペクトル 0..255
 * }
 */
RV.AudioInput = class AudioInput {
  constructor() {
    this.cfg = {
      fftSize: 1024, minDecibels: -90, maxDecibels: -25,
      attack: 0.09, release: 0.7, peakHalfLife: 20,
      volFloor: 0.01, volMinPeak: 0.06, bandFloor: 0.1, bandMinPeak: 0.35
    };
    this.running = false;
    this.onended = null;
    this.ctx = null; this.analyser = null; this.source = null; this.mute = null; this.stream = null;
    this.timeBuf = null; this.freqBuf = null;
    this.peaks = {};
    this.frame = {
      t: 0, dt: 0, running: false, sampleRate: 44100,
      level: { vol: 0, low: 0, mid: 0, high: 0, energy: 0 },
      wave: null, spectrum: null
    };
  }

  // タップのイベント内で呼ぶこと（iOS SafariのAudioContext対策）
  // opts.deviceId を渡すと外部マイク / オーディオインターフェースを指定できる
  async start(opts = {}) {
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();                 // await より前に作成
    const resumed = this.ctx.resume();
    try {
      const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
      if (opts.deviceId) audio.deviceId = { exact: opts.deviceId };
      this.stream = await navigator.mediaDevices.getUserMedia({ audio });
      await resumed.catch(() => {});
      if (this.ctx.state !== 'running') await this.ctx.resume();

      const c = this.cfg;
      this.source = this.ctx.createMediaStreamSource(this.stream);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = c.fftSize;
      this.analyser.minDecibels = c.minDecibels;
      this.analyser.maxDecibels = c.maxDecibels;
      this.analyser.smoothingTimeConstant = 0.6;
      this.mute = this.ctx.createGain();  // Safari対策：無音Gain経由でdestinationへ
      this.mute.gain.value = 0;
      this.source.connect(this.analyser);
      this.analyser.connect(this.mute);
      this.mute.connect(this.ctx.destination);

      this.timeBuf = new Uint8Array(this.analyser.fftSize);
      this.freqBuf = new Uint8Array(this.analyser.frequencyBinCount);
      this.stream.getTracks().forEach((tr) => tr.addEventListener('ended', () => {
        this.stop();
        if (this.onended) this.onended();
      }));
      this.running = true;
    } catch (err) {
      this.stop();
      throw err;
    }
  }

  stop() {
    this.running = false;
    if (this.stream) { this.stream.getTracks().forEach((tr) => tr.stop()); this.stream = null; }
    ['source', 'analyser', 'mute'].forEach((k) => {
      if (this[k]) { try { this[k].disconnect(); } catch (_) {} this[k] = null; }
    });
    if (this.ctx) { this.ctx.close().catch(() => {}); this.ctx = null; }
  }

  resume() {
    if (this.running && this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }

  _gate(key, v, floor, minPeak, dt) {
    const decayed = (this.peaks[key] || minPeak) * Math.pow(0.5, dt / this.cfg.peakHalfLife);
    const p = (this.peaks[key] = Math.max(v, decayed, minPeak));
    return RV.util.clamp((v - floor) / (p - floor), 0, 1);
  }

  _bandAvg(hzFrom, hzTo) {
    const binHz = this.ctx.sampleRate / this.cfg.fftSize;
    const a = Math.max(1, Math.floor(hzFrom / binHz));
    const b = Math.min(this.freqBuf.length - 1, Math.ceil(hzTo / binHz));
    let s = 0;
    for (let i = a; i <= b; i++) s += this.freqBuf[i];
    return s / ((b - a + 1) * 255);
  }

  read(dt, t) {
    const c = this.cfg, f = this.frame, lv = f.level, follow = RV.util.follow;
    let tv, tl, tm, th;
    if (this.running && this.analyser) {
      this.analyser.getByteTimeDomainData(this.timeBuf);
      let s = 0;
      for (let i = 0; i < this.timeBuf.length; i++) {
        const x = (this.timeBuf[i] - 128) / 128;
        s += x * x;
      }
      const rms = Math.sqrt(s / this.timeBuf.length);
      this.analyser.getByteFrequencyData(this.freqBuf);
      tv = this._gate('vol', rms, c.volFloor, c.volMinPeak, dt);
      tl = this._gate('low', this._bandAvg(40, 250), c.bandFloor, c.bandMinPeak, dt);
      tm = this._gate('mid', this._bandAvg(250, 2000), c.bandFloor, c.bandMinPeak, dt);
      th = this._gate('high', this._bandAvg(2000, 8000), c.bandFloor, c.bandMinPeak, dt);
      f.wave = this.timeBuf;
      f.spectrum = this.freqBuf;
      f.sampleRate = this.ctx.sampleRate;
    } else {
      tv = tl = tm = th = 0.05 + 0.035 * Math.sin(t * 0.5); // 待機中のごく静かな呼吸
      f.wave = null;
      f.spectrum = null;
    }
    lv.vol = follow(lv.vol, tv, dt, c.attack, c.release);
    lv.low = follow(lv.low, tl, dt, c.attack, c.release);
    lv.mid = follow(lv.mid, tm, dt, c.attack, c.release);
    lv.high = follow(lv.high, th, dt, c.attack, c.release);
    lv.energy = follow(lv.energy, tv, dt, 0.6, 1.6);
    f.t = t; f.dt = dt; f.running = this.running;
    return f;
  }
};
