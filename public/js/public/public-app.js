(function () {
  'use strict';

  const connEl = document.getElementById('publicConnState');
  const audioBtn = document.getElementById('btnPublicAudio');
  const toolbar = document.getElementById('publicToolbar');
  const showBarBtn = document.getElementById('btnShowBar');

  let currentPhase = 'idle';
  let currentLang = 'es';
  let lastFxId = '';

  BoardRenderer.setupResponsiveBulbs();

  function enablePublicAudio() {
    AppAudio.unlock();
    if (audioBtn) {
      audioBtn.classList.add('active');
      audioBtn.textContent = '🔊 Audio activo';
    }
    AppAudio.syncBgMusicForPhase(currentPhase, true);
  }

  // Cualquier clic en la ventana pública desbloquea el audio automáticamente
  document.addEventListener('pointerdown', enablePublicAudio, { once: true });

  document.getElementById('btnPublicAudio').addEventListener('click', enablePublicAudio);
  document.getElementById('btnFullscreen').addEventListener('click', () => {
    if (!document.fullscreenElement) {
      (document.documentElement.requestFullscreen || function () {}).call(document.documentElement);
    } else if (document.exitFullscreen) {
      document.exitFullscreen();
    }
  });
  document.getElementById('btnHideBar').addEventListener('click', () => {
    toolbar.classList.add('hiddenBar');
    showBarBtn.style.display = 'inline-block';
  });
  showBarBtn.addEventListener('click', () => {
    toolbar.classList.remove('hiddenBar');
    showBarBtn.style.display = 'none';
  });

  const socket = io({ auth: { role: 'public' } });

  socket.on('connect', () => {
    if (connEl) connEl.textContent = '🟢 Pantalla pública conectada';
  });

  socket.on('disconnect', () => {
    if (connEl) connEl.textContent = '🟠 Reconectando con el servidor...';
  });

  socket.on('controller_state', (state) => {
    if (!state) return;
    currentPhase = (state.g && state.g.phase) || 'idle';
    const isPaused = !!(state.g && state.g.paused);
    currentLang = (state.cfg && state.cfg.lang) || 'es';
    AppAudio.updateConfig(state.cfg);
    BoardRenderer.renderBoardState(state);
    AppAudio.syncBgMusicForPhase(isPaused ? 'idle' : currentPhase, true);
  });

  socket.on('audio_updated', () => {
    AppAudio.bustCache();
  });

  socket.on('buzzer_winner', (data) => {
    if (!data) return;
    BoardRenderer.showBuzzerWinner(data);
    AppAudio.playSfx('buzzerWinner');
  });

  // Canal dedicado de efectos en tiempo real (X gigante, sonidos, volado, alertas, preview)
  socket.on('fx_event', (fx) => {
    if (!fx || (fx.id && fx.id === lastFxId)) return;
    lastFxId = fx.id || '';

    if (fx.type === 'bigX') {
      BoardRenderer.showBigX(fx.count || 1, fx.subtitle || '');
      if (fx.sound) AppAudio.playSfx(fx.sound);
      return;
    }
    if (fx.type === 'roundAlert') {
      BoardRenderer.showRoundAlert(fx);
      if (fx.sound) AppAudio.playSfx(fx.sound);
      return;
    }
    if (fx.type === 'coinToss') {
      BoardRenderer.showCoinToss(fx.result || 'aguila', currentLang);
      if (fx.sound) AppAudio.playSfx(fx.sound);
      return;
    }
    if (fx.type === 'testRevealAnim') {
      BoardRenderer.showPreviewOnPublic(fx.revealAnim || 'classic', fx.revealSpeed || 1.4);
      return;
    }
    if (fx.type === 'sfx' && fx.sound) {
      AppAudio.playSfx(fx.sound);
    }
  });
})();
