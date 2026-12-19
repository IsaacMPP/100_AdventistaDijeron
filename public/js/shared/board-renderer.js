/**
 * Renderizador del Tablero de TV (Pantalla Pública + Preview de Animaciones).
 * Garantiza animaciones sin conflictos, X gigante sincronizada (1/2/3 X) y volado 3D.
 */
(function (global) {
  'use strict';

  let lastBoardKey = '';
  let revealedMemory = new Set();
  let lastRevealFxId = '';
  let bigXTimer = null;
  let roundAlertTimer = null;
  let buzzerWinnerTimer = null;
  let previewOverlayTimer = null;
  let bulbsHooked = false;

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function clampSpeed(v) {
    const n = parseFloat(v);
    if (!Number.isFinite(n)) return 1.4;
    return Math.max(0.3, Math.min(6, n));
  }

  function applyRevealTimingVars(el, speed) {
    const s = clampSpeed(speed);
    el.style.setProperty('--reveal-duration', `${s.toFixed(2)}s`);
    el.style.setProperty('--reveal-shine-duration', `${Math.max(0.45, s * 0.88).toFixed(2)}s`);
    el.style.setProperty('--reveal-text-duration', `${Math.max(0.42, s * 0.76).toFixed(2)}s`);
    el.style.setProperty('--reveal-points-duration', `${Math.max(0.4, s * 0.68).toFixed(2)}s`);
    el.style.setProperty('--reveal-index-duration', `${Math.max(0.32, s * 0.52).toFixed(2)}s`);
    el.style.setProperty('--reveal-text-delay', `${Math.max(0.05, s * 0.14).toFixed(2)}s`);
    el.style.setProperty('--reveal-points-delay', `${Math.max(0.08, s * 0.24).toFixed(2)}s`);
  }

  function animateRow(row, anim = 'classic', speed = 1.4) {
    if (!row) return;
    const valid = ['classic', 'soft', 'fade', 'slide', 'scale', 'flip', 'glow', 'none'];
    const safeAnim = valid.includes(anim) ? anim : 'classic';
    const safeSpeed = clampSpeed(speed);

    row.classList.remove('revealNow');
    row.setAttribute('data-reveal-anim', safeAnim);
    applyRevealTimingVars(row, safeSpeed);
    void row.offsetWidth; // Force clean reflow once
    row.classList.add('revealNow');

    const holdMs = Math.round(safeSpeed * 1000 + 600);
    if (row.__animTimer) clearTimeout(row.__animTimer);
    row.__animTimer = setTimeout(() => {
      row.classList.remove('revealNow');
    }, holdMs);
  }

  function buildBulbs() {
    const colors = ['#FFD700', '#FF4444', '#44FF44', '#4488FF', '#FF44FF', '#44FFFF'];
    ['bulbTop', 'bulbBot'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      const w = el.getBoundingClientRect().width || window.innerWidth || 1280;
      const cnt = Math.max(24, Math.min(160, Math.ceil(w / 28) + 2));
      if (el.childElementCount === cnt) return;
      el.innerHTML = '';
      const frag = document.createDocumentFragment();
      for (let i = 0; i < cnt; i++) {
        const b = document.createElement('div');
        b.className = 'bulb';
        const c = colors[i % colors.length];
        b.style.background = c;
        b.style.color = c;
        b.style.animationDelay = `${((i * 0.09) % 1.4).toFixed(2)}s`;
        frag.appendChild(b);
      }
      el.appendChild(frag);
    });
  }

  function setupResponsiveBulbs() {
    buildBulbs();
    if (bulbsHooked) return;
    bulbsHooked = true;
    let timer = null;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(buildBulbs, 140);
    };
    window.addEventListener('resize', refresh);
    if (global.ResizeObserver) {
      const ro = new ResizeObserver(refresh);
      const board = document.getElementById('vBoard');
      if (board) ro.observe(board);
    }
  }

  function setText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  function renderBoardState(payload) {
    if (!payload) return;
    const cfg = payload.cfg || {};
    const g = payload.g || {};
    const q = payload.question || null;
    const totalRounds = payload.totalRounds || g.maxRounds || 0;
    const lang = cfg.lang === 'en' ? 'en' : 'es';
    if (global.AppI18n) global.AppI18n.setLang(lang);

    const t = (k, fb) => (global.AppI18n ? global.AppI18n.t(k, fb) : fb || k);
    const bi = (es, en) => (lang === 'en' ? en : es);

    // Branding
    const brand = cfg.brand || {};
    setText('brandKickerPublic', brand.kicker || 'Ministerio Joven Adventista');
    setText('brandTitlePublic', brand.title || '100 Adventistas Dijeron');
    setText('brandSubtitlePublic', brand.subtitle || 'Dinámico · juvenil · estilo JA');
    const logoEl = document.getElementById('brandLogoPublic');
    if (logoEl) {
      if (brand.logo) {
        logoEl.src = brand.logo;
        logoEl.style.display = 'block';
      } else {
        logoEl.style.display = 'none';
      }
    }

    const started = !!(g.startedAt && g.phase !== 'idle');
    const roundNum = started ? (Number(g.pos) || 0) + 1 : 0;
    const mult = cfg.dbl > 0 && roundNum === Number(cfg.dbl) ? 2 : 1;
    const roundLabel = totalRounds ? `${t('round', 'RONDA')} ${roundNum} / ${totalRounds}` : `${t('round', 'RONDA')} 0`;

    setText('bT1name', (cfg.t1 || 'Equipo 1').toUpperCase());
    setText('bT2name', (cfg.t2 || 'Equipo 2').toUpperCase());
    setText('bT1score', String(g.s1 || 0));
    setText('bT2score', String(g.s2 || 0));
    setText('bPoints', String((parseInt(g.pts, 10) || 0) * mult));
    setText('bRound', roundLabel);
    setText('bRoundHero', roundLabel);
    setText('bModeLabel', t('contestMode', 'Modo concurso'));
    setText('bPointsLabel', t('pointsInPlay', 'Puntos en juego'));
    setText('bQuestionLabel', t('currentQuestion', 'Pregunta actual'));

    const dblBadge = document.getElementById('bDoubleBadge');
    if (dblBadge) {
      if (g.paused) {
        dblBadge.style.display = 'inline-block';
        dblBadge.textContent = bi('⏸ EN PAUSA', '⏸ PAUSED');
      } else if (mult > 1) {
        dblBadge.style.display = 'inline-block';
        dblBadge.textContent = bi('★ PUNTOS DOBLES x2', '★ DOUBLE POINTS x2');
      } else {
        dblBadge.style.display = 'none';
      }
    }

    const box1 = document.getElementById('bT1box');
    const box2 = document.getElementById('bT2box');
    if (box1) {
      box1.style.borderColor = cfg.c1 || '#1e40af';
      box1.classList.toggle('activeTurn', g.activeTeam === 1 && (g.phase === 'playing' || g.phase === 'steal' || g.phase === 'faceoff'));
    }
    if (box2) {
      box2.style.borderColor = cfg.c2 || '#991b1b';
      box2.classList.toggle('activeTurn', g.activeTeam === 2 && (g.phase === 'playing' || g.phase === 'steal' || g.phase === 'faceoff'));
    }

    const tag1 = document.getElementById('bT1tag');
    const tag2 = document.getElementById('bT2tag');
    const getTag = (team) => {
      if (g.phase === 'steal' && g.stealTeam === team) return { text: bi('🔥 ROBANDO', '🔥 STEALING'), cls: 'teamTurnTag stealTag' };
      if (g.phase === 'faceoff' && g.activeTeam === team) return { text: bi('🎙️ RESPONDE', '🎙️ ANSWERING'), cls: 'teamTurnTag' };
      if (g.phase === 'playing' && g.roundOwner === team) return { text: bi('🎯 EN TURNO', '🎯 PLAYING'), cls: 'teamTurnTag' };
      return null;
    };
    for (const [el, team] of [[tag1, 1], [tag2, 2]]) {
      if (!el) continue;
      const info = getTag(team);
      if (info) {
        el.textContent = info.text;
        el.className = info.cls;
        el.style.display = 'inline-block';
      } else {
        el.style.display = 'none';
      }
    }

    // X marks
    const xEl = document.getElementById('bXmarks');
    if (xEl) {
      const errCount = parseInt(g.err, 10) || 0;
      if (xEl.childElementCount !== errCount) {
        xEl.innerHTML = '';
        for (let i = 0; i < errCount; i++) {
          const x = document.createElement('div');
          x.className = 'xMark';
          x.textContent = '✕';
          xEl.appendChild(x);
        }
      }
    }

    // Winner overlay
    const winOverlay = document.getElementById('winnerOverlay');
    if (winOverlay) {
      if (g.phase === 'finished' && g.winner) {
        setText('winnerTitle', t('gameFinished', '¡JUEGO TERMINADO!'));
        setText('winnerName', String(g.winner).toUpperCase());
        setText('winnerScores', `${cfg.t1}: ${g.s1 || 0} ${t('pts', 'pts')}   |   ${cfg.t2}: ${g.s2 || 0} ${t('pts', 'pts')}`);
        winOverlay.style.display = 'flex';
      } else {
        winOverlay.style.display = 'none';
      }
    }

    // Question & Answers (smart diffing so existing animating rows NEVER reset!)
    setText('bQuestion', q ? q.q : (started ? t('waitingQuestion') : t('waitingStartTitle')));

    const aEl = document.getElementById('bAnswers');
    if (!aEl) return;

    if (!q || !Array.isArray(q.a)) {
      lastBoardKey = '';
      revealedMemory = new Set();
      aEl.innerHTML = `
        <div class="answerRow" style="justify-content:center;text-align:center;min-height:130px;opacity:.92">
          <div style="display:flex;flex-direction:column;gap:10px;align-items:center;color:#94a3b8">
            <b style="font-size:22px;color:#ffd238;letter-spacing:.08em">${esc(started ? t('waitingQuestion') : t('waitingStartTitle'))}</b>
            <span style="font-size:15px">${esc(t('waitingStartMsg'))}</span>
            <span style="width:46px;height:46px;border-radius:999px;border:4px solid rgba(255,255,255,.12);border-top-color:#ffd238;animation:spinWait 1s linear infinite"></span>
          </div>
        </div>`;
      return;
    }

    const boardKey = `r${g.roundStartedAt || 0}_p${Number(g.pos) || 0}`;
    const revSet = new Set(Array.isArray(g.rev) ? g.rev : []);
    const postSet = new Set(Array.isArray(g.revPostRound) ? g.revPostRound : []);

    // If round changed or answer count changed, rebuild container cleanly
    if (boardKey !== lastBoardKey || aEl.querySelectorAll('.answerRow[data-ans-index]').length !== q.a.length) {
      lastBoardKey = boardKey;
      revealedMemory = new Set();
      aEl.innerHTML = q.a
        .map((ans, idx) => {
          const isRev = revSet.has(idx);
          const isPost = postSet.has(idx) || !!ans.postRound;
          if (isRev) revealedMemory.add(idx);
          return `
            <div class="answerRow${isRev ? ' revealed' : ''}${isPost ? ' postRoundReveal' : ''}" data-ans-index="${idx}">
              <span class="answerIndex">${idx + 1}.</span>
              ${isRev
                ? `<span class="answerText">${esc(ans.t)}</span>`
                : '<span class="answerPlaceholder"></span>'}
              <span class="answerValue">${isRev ? (parseInt(ans.v, 10) || 0) * mult : ''}</span>
            </div>`;
        })
        .join('');
    } else {
      // Patch ONLY changed rows in place -> zero flicker, zero broken concurrent animations!
      const newlyRevealed = [];
      q.a.forEach((ans, idx) => {
        const isRev = revSet.has(idx);
        const isPost = postSet.has(idx) || !!ans.postRound;
        const row = aEl.querySelector(`.answerRow[data-ans-index="${idx}"]`);
        if (!row) return;
        const wasRev = revealedMemory.has(idx);
        if (isRev && !wasRev) {
          revealedMemory.add(idx);
          row.classList.add('revealed');
          if (isPost) row.classList.add('postRoundReveal');
          row.innerHTML = `
            <span class="answerIndex">${idx + 1}.</span>
            <span class="answerText">${esc(ans.t)}</span>
            <span class="answerValue">${(parseInt(ans.v, 10) || 0) * mult}</span>`;
          newlyRevealed.push(idx);
        } else if (!isRev && wasRev) {
          revealedMemory.delete(idx);
          row.classList.remove('revealed', 'revealNow', 'postRoundReveal');
          row.innerHTML = `
            <span class="answerIndex">${idx + 1}.</span>
            <span class="answerPlaceholder"></span>
            <span class="answerValue"></span>`;
        }
      });

      const fx = g.lastRevealFx;
      const anim = (fx && fx.revealAnim) || cfg.revealAnim || 'classic';
      const speed = (fx && fx.revealSpeed) || cfg.revealSpeed || 1.4;
      if (fx && fx.id && fx.id !== lastRevealFxId && fx.key === boardKey && revSet.has(fx.index)) {
        lastRevealFxId = fx.id;
        const targetRow = aEl.querySelector(`.answerRow[data-ans-index="${fx.index}"]`);
        if (targetRow) animateRow(targetRow, anim, speed);
      } else {
        newlyRevealed.forEach((idx) => {
          const targetRow = aEl.querySelector(`.answerRow[data-ans-index="${idx}"]`);
          if (targetRow) animateRow(targetRow, anim, speed);
        });
      }
    }
  }

  function showBigX(count = 1, subtitle = '') {
    const el = document.getElementById('bigX');
    if (!el) return;
    const safeCount = Math.max(1, Math.min(5, parseInt(count, 10) || 1));
    let badges = '';
    for (let i = 0; i < safeCount; i++) {
      badges += `<div class="bigXBadge" style="animation-delay:${(i * 0.09).toFixed(2)}s">X</div>`;
    }
    el.innerHTML = `<div class="bigXGroup">${badges}</div>${subtitle ? `<div class="bigXSubtitle">${esc(subtitle)}</div>` : ''}`;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(bigXTimer);
    bigXTimer = setTimeout(() => {
      el.classList.remove('show');
    }, 2000);
  }

  function showRoundAlert(fx) {
    if (!fx) return;
    let el = document.getElementById('publicRoundAlert');
    if (!el) {
      el = document.createElement('div');
      el.id = 'publicRoundAlert';
      document.body.appendChild(el);
    }
    const kind = fx.kind || 'info';
    el.className = `publicRoundAlert ${kind}`;
    el.innerHTML = `
      <div class="kicker">${esc(fx.kicker || (kind === 'steal' ? 'ATENCIÓN' : 'RONDA'))}</div>
      <div class="title">${esc(fx.title || '')}</div>
      <div class="msg">${esc(fx.message || '')}</div>`;
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(roundAlertTimer);
    roundAlertTimer = setTimeout(() => el.classList.remove('show'), 3500);
  }

  function showBuzzerWinner(data) {
    const overlay = document.getElementById('buzzerWinnerOverlay');
    const card = document.getElementById('buzzerWinnerCard');
    if (!overlay || !card || !data) return;
    card.style.setProperty('--winnerColor', data.color || '#ffd238');
    setText('buzzerWinnerName', String(data.teamName || 'Equipo').toUpperCase());
    overlay.classList.remove('show');
    void overlay.offsetWidth;
    overlay.classList.add('show');
    clearTimeout(buzzerWinnerTimer);
    buzzerWinnerTimer = setTimeout(() => overlay.classList.remove('show'), 3200);
  }

  function showCoinToss(result = 'aguila', lang = 'es') {
    const isSol = result === 'sol';
    const label = isSol ? (lang === 'en' ? 'SUN' : 'SOL') : (lang === 'en' ? 'EAGLE' : 'ÁGUILA');
    const old = document.getElementById('coinTossOverlay');
    if (old && old.parentNode) old.parentNode.removeChild(old);

    const el = document.createElement('div');
    el.id = 'coinTossOverlay';
    el.className = 'coinTossOverlay';
    el.innerHTML = `
      <div class="coinTossBox">
        <div class="coinTossKicker">${lang === 'en' ? 'Opening coin toss' : 'Volado de inicio'}</div>
        <div class="coinTossTitle">${lang === 'en' ? 'COIN TOSS' : 'VOLADO'}</div>
        <div class="coinTossHelp">${lang === 'en' ? 'Coin is spinning...' : 'La moneda está girando...'}</div>
        <div class="coinScene">
          <div class="coinDisc ${isSol ? 'sol' : 'aguila'}">
            <div class="coinFace front"><div class="coinSymbol">🦅</div><div class="coinText">${lang === 'en' ? 'EAGLE' : 'ÁGUILA'}</div></div>
            <div class="coinFace back"><div class="coinSymbol">☀️</div><div class="coinText">${lang === 'en' ? 'SUN' : 'SOL'}</div></div>
          </div>
        </div>
        <div class="coinResultLine">${lang === 'en' ? 'Result: ' : 'Cayó en '}${label}</div>
      </div>`;
    document.body.appendChild(el);
    setTimeout(() => {
      el.classList.add('resultReady');
      const h = el.querySelector('.coinTossHelp');
      if (h) h.textContent = lang === 'en' ? 'Coin toss result' : 'Resultado del volado';
    }, 2950);
    setTimeout(() => {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 5700);
  }

  function showPreviewOnPublic(anim, speed) {
    let wrap = document.getElementById('revealPreviewOverlay');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.id = 'revealPreviewOverlay';
      wrap.className = 'revealPreviewOverlay';
      wrap.innerHTML = `
        <div class="previewTiny">Preview de animación</div>
        <div class="answerRow revealed" id="publicPreviewRow">
          <span class="answerIndex">1.</span>
          <span class="answerText">RESPUESTA DE PRUEBA</span>
          <span class="answerValue">35</span>
        </div>`;
      document.body.appendChild(wrap);
    }
    const row = wrap.querySelector('#publicPreviewRow');
    animateRow(row, anim, speed);
    clearTimeout(previewOverlayTimer);
    previewOverlayTimer = setTimeout(() => {
      if (wrap && wrap.parentNode) wrap.parentNode.removeChild(wrap);
    }, Math.round(clampSpeed(speed) * 1000 + 1300));
  }

  global.BoardRenderer = {
    setupResponsiveBulbs,
    renderBoardState,
    animateRow,
    showBigX,
    showRoundAlert,
    showBuzzerWinner,
    showCoinToss,
    showPreviewOnPublic
  };
})(window);
