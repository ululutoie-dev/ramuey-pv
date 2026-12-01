/* RamUey Visual PV 1.2 — UIの配線
 * 選択画面（デザイン選択・設定）→ START → LIVE → STOP → 選択画面
 * すべてこの端末の中だけで完結する（他の端末とは通信しない）。
 */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const body = document.body;
  const startBtn = $('start'), stopBtn = $('stop'), fullBtn = $('full'), liveUI = $('liveui');
  const msgEl = $('msg'), listEl = $('designList'), settingsEl = $('settingsView');
  const rowsEl = $('rows'), settingsBtn = $('settingsBtn'), resetBtn = $('resetBtn');

  const audio = new RV.AudioInput();
  const engine = new RV.Engine($('stage'), audio);

  /* ---------- デザイン選択 ---------- */
  const pad = (n) => String(n).padStart(2, '0');
  const cards = [];

  RV.designs.forEach((d, i) => {
    const ready = !!d.create;
    const b = el('button', 'card');
    b.type = 'button';
    b.dataset.id = d.id;
    b.disabled = !ready;
    b.append(el('span', 'no', pad(i + 1)), el('span', 'name', d.name), el('span', 'tag', ready ? '' : 'COMING SOON'), el('span', 'desc', d.desc || ''));
    if (ready) b.addEventListener('click', () => engine.setDesign(d.id));
    listEl.appendChild(b);
    cards.push(b);
  });

  function markSelected() {
    cards.forEach((b) => {
      const on = !!engine.design && b.dataset.id === engine.design.id;
      b.classList.toggle('sel', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  /* ---------- 設定（Sensitivity / Movement / Complexity / Wind / Grain / Afterimage） ---------- */
  const SETTING_KEYS = [
    ['sensitivity', 'SENSITIVITY'], ['movement', 'MOVEMENT'], ['complexity', 'COMPLEXITY'],
    ['wind', 'WIND'], ['grain', 'GRAIN'], ['afterimage', 'AFTERIMAGE']
  ];
  const rows = SETTING_KEYS.map(([key, label]) => {
    const row = el('div', 'row');
    const input = document.createElement('input');
    input.type = 'range'; input.min = '0'; input.max = '2'; input.step = '0.05';
    input.setAttribute('aria-label', label);
    const val = el('span', 'val');
    input.addEventListener('input', () => {
      engine.settings[key] = parseFloat(input.value);
      val.textContent = engine.settings[key].toFixed(2);
      engine.saveSettings();
    });
    const lab = el('span', '', label);
    row.append(lab, input, val);
    rowsEl.appendChild(row);
    return { key, row, input, val, lab, label };
  });

  function syncSettings() {
    const labels = (engine.design && engine.design.settingLabels) || {};   // デザインごとの表示名（例：SNOWのDENSITY）
    rows.forEach(({ key, row, input, val, lab, label }) => {
      lab.textContent = labels[key] || label;
      const ok = engine.isSupported(key);
      row.classList.toggle('off', !ok);          // 未対応の設定は効果を付けず、操作も不可
      input.disabled = !ok;
      input.value = engine.settings[key];
      val.textContent = ok ? engine.settings[key].toFixed(2) : '—';
    });
  }

  settingsBtn.addEventListener('click', () => {
    const open = settingsEl.hidden;
    settingsEl.hidden = !open;
    listEl.hidden = open;
    settingsBtn.textContent = open ? 'BACK' : 'SETTINGS';
  });
  resetBtn.addEventListener('click', () => { engine.resetSettings(); syncSettings(); });

  engine.onDesignChange = (def) => {
    markSelected();
    syncSettings();
    RV.store.set('rv.design.v2', def.id);
  };

  engine.setDesign(RV.store.get('rv.design.v2', 'architecture'));
  engine.run();

  /* ---------- LIVEモード ---------- */
  let wake = null;
  async function lockScreen() {
    try { if ('wakeLock' in navigator) wake = await navigator.wakeLock.request('screen'); } catch (_) {}
  }
  function unlockScreen() {
    if (wake) { wake.release().catch(() => {}); wake = null; }
  }

  const canFull = !!(document.fullscreenEnabled && document.documentElement.requestFullscreen);
  function toggleFull() {
    if (!canFull) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else document.documentElement.requestFullscreen().catch(() => {});
  }
  fullBtn.addEventListener('click', toggleFull);
  document.addEventListener('keydown', (e) => {
    if (body.classList.contains('live') && (e.key === 'f' || e.key === 'F')) toggleFull();
  });

  function setLive(on) {
    body.classList.toggle('live', on);
    liveUI.hidden = !on;
    fullBtn.hidden = !on || !canFull;
    if (on) lockScreen();
    else {
      unlockScreen();
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    }
  }

  // LIVE中の不要なスクロール・ピンチ・ダブルタップ拡大を防ぐ
  document.addEventListener('touchmove', (e) => {
    if (body.classList.contains('live')) e.preventDefault();
  }, { passive: false });
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((n) =>
    document.addEventListener(n, (e) => e.preventDefault()));
  document.addEventListener('contextmenu', (e) => {
    if (body.classList.contains('live')) e.preventDefault();
  });

  /* ---------- START / STOP ---------- */
  const showMsg = (t) => { msgEl.textContent = t; msgEl.hidden = false; };
  const clearMsg = () => { msgEl.hidden = true; msgEl.textContent = ''; };

  function errorText(err) {
    switch (err && err.name) {
      case 'NotAllowedError':
      case 'SecurityError':
        return 'マイクが許可されていません。ブラウザの設定でマイクを許可してから、もう一度STARTを押してください。';
      case 'NotFoundError':
        return 'マイクが見つかりません。';
      case 'NotReadableError':
        return 'マイクを使用できません。他のアプリが使用中の可能性があります。';
      default:
        return 'マイクを開始できませんでした。';
    }
  }

  async function start() {
    clearMsg();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showMsg(window.isSecureContext
        ? 'このブラウザはマイク入力に対応していません。'
        : 'マイクの使用にはHTTPS接続が必要です。');
      return;
    }
    startBtn.disabled = true;
    try {
      await audio.start();    // ← タップ内で同期的に呼ぶ（iOS対策）。音声開始は必ずユーザー操作から
      setLive(true);
    } catch (err) {
      console.error(err);
      setLive(false);
      showMsg(errorText(err));
    } finally {
      startBtn.disabled = false;
    }
  }

  function stop() {
    audio.stop();
    setLive(false);           // 選択画面に戻る（選んだデザインはそのまま）
  }

  audio.onended = () => setLive(false);
  startBtn.addEventListener('click', start);
  stopBtn.addEventListener('click', stop);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    audio.resume();
    if (body.classList.contains('live')) lockScreen();
  });
})();
