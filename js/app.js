/* RamUey Visual PV 1.2 — UIの配線（START/STOP、メッセージ、デザイン切り替え） */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const startBtn = $('start'), stopBtn = $('stop'), msgEl = $('msg');
  const picker = $('design'), prevBtn = $('prev'), nextBtn = $('next'), nameEl = $('dname');

  const audio = new RV.AudioInput();
  const engine = new RV.Engine($('stage'), audio);

  /* ---------- デザイン切り替え ---------- */
  const pad = (n) => String(n).padStart(2, '0');
  engine.onDesignChange = (def) => {
    nameEl.textContent = `${pad(RV.designs.indexOf(def) + 1)}  ${def.name}`;
    const multi = RV.designs.length > 1;
    prevBtn.hidden = nextBtn.hidden = !multi;
    try { localStorage.setItem('rv.design', def.id); } catch (_) {}
  };
  prevBtn.addEventListener('click', () => engine.stepDesign(-1));
  nextBtn.addEventListener('click', () => engine.stepDesign(1));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') engine.stepDesign(-1);
    if (e.key === 'ArrowRight') engine.stepDesign(1);
  });

  let saved = null;
  try { saved = localStorage.getItem('rv.design'); } catch (_) {}
  engine.setDesign(saved || 'architecture');
  engine.run();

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

  const setRunningUI = (on) => {
    startBtn.hidden = on;
    stopBtn.hidden = !on;
    picker.hidden = on;       // 演奏中は画面を空ける
  };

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
      await audio.start();    // ← タップ内で同期的に呼ぶ（iOS対策）
      setRunningUI(true);
    } catch (err) {
      console.error(err);
      setRunningUI(false);
      showMsg(errorText(err));
    } finally {
      startBtn.disabled = false;
    }
  }

  function stop() {
    audio.stop();
    setRunningUI(false);
  }

  audio.onended = () => setRunningUI(false);
  startBtn.addEventListener('click', start);
  stopBtn.addEventListener('click', stop);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) audio.resume(); });
})();
