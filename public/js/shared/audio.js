/**
 * Motor de audio limpio:
 * - Precarga única de WAVs base (sin llamar .load() en cada sonido -> cero ERR_ABORTED).
 * - Audios personalizados y música servidos desde disco del servidor (/api/audio/:slot)
 *   para sincronizarse entre la ventana del controlador, proyector y otros dispositivos.
 * - Botón "Probar música" funcional directamente en Configuración.
 */
(function (global) {
  'use strict';

  const BASE_WAVS = {
    correct: '/assets/audio/correct.wav',
    x: '/assets/audio/strike.wav',
    maxX: '/assets/audio/buzzer.wav',
    win: '/assets/audio/applause.wav',
    steal: '/assets/audio/buzzer.wav',
    points: '/assets/audio/correct.wav',
    stealPoints: '/assets/audio/applause.wav',
    buzzerReady: '/assets/audio/correct.wav',
    buzzerLock: '/assets/audio/buzzer.wav',
    buzzerWinner: '/assets/audio/correct.wav',
    buzzerDisconnect: '/assets/audio/strike.wav',
    roundStart: ''
  };

  let audioCtx = null;
  let unlocked = false;
  let audioVersion = Date.now();
  let bgAudio = null;
  let bgPreviewActive = false;
  let currentCfg = { soundOn: true, vol: 0.85, customAudio: {}, bgMusic: { enabled: false, vol: 0.35, hasFile: false } };

  const preloadedBase = {};
  for (const [k, url] of Object.entries(BASE_WAVS)) {
    if (!url) continue;
    const a = new Audio(url);
    a.preload = 'auto';
    preloadedBase[k] = a;
  }

  function updateConfig(cfg) {
    if (!cfg) return;
    currentCfg = {
      soundOn: cfg.soundOn !== false,
      vol: Number.isFinite(Number(cfg.vol)) ? Math.max(0, Math.min(1, Number(cfg.vol))) : 0.85,
      customAudio: cfg.customAudio || {},
      bgMusic: cfg.bgMusic || { enabled: false, vol: 0.35, hasFile: false }
    };
    if (bgAudio) {
      bgAudio.volume = Math.max(0, Math.min(1, Number(currentCfg.bgMusic.vol) || 0.35));
    }
  }

  function bustCache() {
    audioVersion = Date.now();
  }

  function getCtx() {
    if (!currentCfg.soundOn) return null;
    try {
      const AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return null;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      return audioCtx;
    } catch (_) {
      return null;
    }
  }

  function unlock() {
    unlocked = true;
    const ctx = getCtx();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return true;
  }

  function tone(freq, delay, dur, type, gain, bendTo) {
    const ctx = getCtx();
    if (!ctx) return;
    const vol = currentCfg.vol;
    const t = ctx.currentTime + (delay || 0);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t);
    if (bendTo) osc.frequency.exponentialRampToValueAtTime(Math.max(1, bendTo), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.001, (gain || 0.22) * vol), t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  function playSynth(name) {
    if (name === 'correct') {
      tone(659, 0, 0.1, 'sine', 0.18);
      tone(880, 0.1, 0.13, 'sine', 0.2);
      tone(1174, 0.23, 0.18, 'triangle', 0.18);
    } else if (name === 'x') {
      tone(175, 0, 0.22, 'sawtooth', 0.2, 72);
    } else if (name === 'maxX') {
      tone(125, 0, 0.24, 'square', 0.22, 60);
      tone(100, 0.24, 0.28, 'square', 0.25, 55);
    } else if (name === 'steal') {
      tone(392, 0, 0.12, 'triangle', 0.18);
      tone(330, 0.13, 0.12, 'triangle', 0.18);
      tone(262, 0.26, 0.18, 'triangle', 0.2);
    } else if (name === 'win' || name === 'stealPoints' || name === 'points') {
      tone(523, 0, 0.14, 'triangle', 0.2);
      tone(659, 0.14, 0.14, 'triangle', 0.2);
      tone(784, 0.28, 0.16, 'triangle', 0.2);
      tone(1046, 0.44, 0.34, 'triangle', 0.24);
    } else if (name === 'roundStart') {
      tone(392, 0, 0.14, 'triangle', 0.18);
      tone(523, 0.14, 0.14, 'triangle', 0.2);
      tone(659, 0.28, 0.16, 'triangle', 0.2);
      tone(784, 0.44, 0.22, 'sine', 0.22);
    } else if (name === 'buzzerWinner' || name === 'buzzerReady') {
      tone(659, 0, 0.11, 'sine', 0.18);
      tone(988, 0.11, 0.18, 'triangle', 0.22);
    } else {
      tone(220, 0, 0.15, 'square', 0.15, 110);
    }
  }

  function playUrl(url, fallbackName) {
    try {
      const inst = new Audio(url);
      inst.volume = currentCfg.vol;
      const p = inst.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          if (fallbackName) playSynth(fallbackName);
        });
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function playSfx(name, forcePlay = false) {
    if (!forcePlay && !currentCfg.soundOn) return;
    if (currentCfg.customAudio && currentCfg.customAudio[name]) {
      playUrl(`/api/audio/${encodeURIComponent(name)}?v=${audioVersion}`, name);
      return;
    }
    const baseUrl = BASE_WAVS[name];
    if (baseUrl) {
      // Clonar nodo precargado permite solapar sonidos sin abortar peticiones
      try {
        const src = preloadedBase[name];
        const inst = src ? src.cloneNode() : new Audio(baseUrl);
        inst.volume = currentCfg.vol;
        const p = inst.play();
        if (p && typeof p.catch === 'function') {
          p.catch(() => playSynth(name));
        }
        return;
      } catch (_) {}
    }
    playSynth(name);
  }

  function startBgMusic(isPreview = false) {
    bgPreviewActive = isPreview;
    if (!currentCfg.bgMusic || !currentCfg.bgMusic.hasFile) return false;
    const url = `/api/audio/bg_music?v=${audioVersion}`;
    if (!bgAudio) {
      bgAudio = new Audio(url);
      bgAudio.loop = true;
    } else if (!bgAudio.src.includes(`v=${audioVersion}`)) {
      bgAudio.pause();
      bgAudio.src = url;
      bgAudio.loop = true;
    }
    bgAudio.volume = Math.max(0, Math.min(1, Number(currentCfg.bgMusic.vol) || 0.35));
    if (bgAudio.paused) {
      const p = bgAudio.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
    return true;
  }

  function stopBgMusic() {
    bgPreviewActive = false;
    if (bgAudio) {
      try { bgAudio.pause(); } catch (_) {}
    }
  }

  function syncBgMusicForPhase(phase, isPublicScreen) {
    if (bgPreviewActive) return;
    const shouldRun =
      isPublicScreen &&
      currentCfg.soundOn &&
      currentCfg.bgMusic &&
      currentCfg.bgMusic.enabled &&
      currentCfg.bgMusic.hasFile &&
      (phase === 'playing' || phase === 'steal' || phase === 'faceoff');
    if (shouldRun) startBgMusic(false);
    else stopBgMusic();
  }

  global.AppAudio = {
    updateConfig,
    bustCache,
    unlock,
    isUnlocked: () => unlocked,
    playSfx,
    startBgMusic,
    stopBgMusic,
    syncBgMusicForPhase
  };
})(window);
