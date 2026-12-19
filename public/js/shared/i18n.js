/**
 * Diccionario bilingüe ES/EN optimizado (sin recorridos costosos del DOM).
 */
(function (global) {
  'use strict';

  const DICT = {
    es: {
      navDashboard: 'Dashboard',
      navControl: 'Control',
      navPublic: '🖥 Pantalla pública',
      navSoundOff: '🔊 Activar sonido',
      navSoundOn: '🔊 Sonido activo',
      tabQuestions: '📋 Preguntas',
      tabConfig: '⚙️ Configuración',
      tabStatus: '🎮 Estado del Juego',
      cfgTabGame: '🎮 Juego y equipos',
      cfgTabAnim: '✨ Tablero y animaciones',
      cfgTabAudio: '🔊 Audio y música',
      cfgTabBrand: '🎨 Marca e idioma',
      cfgTabNetwork: '💾 Respaldo y red',
      saveConfig: '💾 Guardar configuración',
      restoreConfig: 'Restaurar guardados',
      langBadge: 'Idioma actual: Español',
      contestMode: 'Modo concurso',
      pointsInPlay: 'Puntos en juego',
      currentQuestion: 'Pregunta actual',
      waitingStartTitle: 'ESPERANDO INICIAR JUEGO',
      waitingStartMsg: 'Presiona Iniciar / Reiniciar Juego en el panel de control para cargar la primera ronda.',
      waitingQuestion: 'Esperando pregunta...',
      round: 'RONDA',
      gameFinished: '¡JUEGO TERMINADO!',
      pts: 'pts',
      revealed: '✓ Revelada',
      revealedNoPts: '👁 Mostrada (sin pts)',
      clickToRevealNoPts: '👁 Tocar para revelar (sin pts)',
      revealAllRemaining: '👁 Revelar todas las faltantes',
      addX: '❌ Agregar X',
      removeX: '↩ Quitar X',
      nextQuestion: '▶ Siguiente Pregunta',
      stealMode: '🔄 Modo Robo',
      passTurn: '⇄ Pasar tablero al rival',
      phase_idle: 'Sin iniciar',
      phase_faceoff: 'Cara a cara',
      phase_playing: 'Jugando',
      phase_steal: 'Robo de puntos',
      phase_awarded: 'Ronda cerrada (revelar faltantes)',
      phase_finished: 'Juego terminado'
    },
    en: {
      navDashboard: 'Dashboard',
      navControl: 'Control',
      navPublic: '🖥 Public screen',
      navSoundOff: '🔊 Enable sound',
      navSoundOn: '🔊 Sound active',
      tabQuestions: '📋 Questions',
      tabConfig: '⚙️ Settings',
      tabStatus: '🎮 Game Status',
      cfgTabGame: '🎮 Game & Teams',
      cfgTabAnim: '✨ Board & Animations',
      cfgTabAudio: '🔊 Audio & Music',
      cfgTabBrand: '🎨 Brand & Language',
      cfgTabNetwork: '💾 Backup & Network',
      saveConfig: '💾 Save settings',
      restoreConfig: 'Restore saved',
      langBadge: 'Current language: English',
      contestMode: 'Contest mode',
      pointsInPlay: 'Points in play',
      currentQuestion: 'Current question',
      waitingStartTitle: 'WAITING TO START GAME',
      waitingStartMsg: 'Press Start / Restart Game on the control panel to load the first round.',
      waitingQuestion: 'Waiting for question...',
      round: 'ROUND',
      gameFinished: 'GAME OVER!',
      pts: 'pts',
      revealed: '✓ Revealed',
      revealedNoPts: '👁 Shown (no pts)',
      clickToRevealNoPts: '👁 Click to reveal (no pts)',
      revealAllRemaining: '👁 Reveal all remaining',
      addX: '❌ Add Strike (X)',
      removeX: '↩ Remove X',
      nextQuestion: '▶ Next Question',
      stealMode: '🔄 Steal Mode',
      passTurn: '⇄ Pass board to rival',
      phase_idle: 'Idle',
      phase_faceoff: 'Face-off',
      phase_playing: 'Playing',
      phase_steal: 'Steal attempt',
      phase_awarded: 'Round closed (reveal remaining)',
      phase_finished: 'Finished'
    }
  };

  let currentLang = 'es';

  function setLang(l) {
    currentLang = l === 'en' ? 'en' : 'es';
    document.documentElement.lang = currentLang;
  }

  function getLang() {
    return currentLang;
  }

  function t(key, fallback) {
    const pack = DICT[currentLang] || DICT.es;
    if (Object.prototype.hasOwnProperty.call(pack, key)) return pack[key];
    return fallback !== undefined ? fallback : key;
  }

  function bi(es, en) {
    return currentLang === 'en' ? en : es;
  }

  function applyDomI18n(root = document) {
    const els = root.querySelectorAll('[data-i18n]');
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(key, el.textContent);
    }
  }

  global.AppI18n = { setLang, getLang, t, bi, applyDomI18n };
})(window);
