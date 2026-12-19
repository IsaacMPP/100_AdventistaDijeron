(function () {
  'use strict';

  const { toast, alert: showAlert, confirm: showConfirm, promptNumber, modal } = window.AppDialogs;
  const { setLang, getLang, t, bi, applyDomI18n } = window.AppI18n;

  const AUDIO_SLOTS = [
    { key: 'correct', es: 'Respuesta correcta', en: 'Correct answer' },
    { key: 'x', es: 'Tacha (X)', en: 'Strike (X)' },
    { key: 'maxX', es: '3 Tachas / Robo fallido', en: '3 Strikes / Failed steal' },
    { key: 'steal', es: 'Alerta Modo Robo', en: 'Steal mode alert' },
    { key: 'points', es: 'Puntos ganados', en: 'Points won' },
    { key: 'stealPoints', es: 'Robo exitoso', en: 'Successful steal' },
    { key: 'win', es: 'Ganador / Aplausos', en: 'Winner / Applause' },
    { key: 'roundStart', es: 'Inicio de ronda', en: 'Round start' },
    { key: 'buzzerReady', es: 'Botonera lista', en: 'Buzzer ready' },
    { key: 'buzzerWinner', es: 'Presionó primero', en: 'Pressed first' },
    { key: 'buzzerLock', es: 'Botonera bloqueada', en: 'Buzzer locked' },
    { key: 'buzzerDisconnect', es: 'Botonera desconectada', en: 'Buzzer disconnected' }
  ];

  let S = {
    qs: [],
    cfg: {
      t1: 'Equipo 1',
      t2: 'Equipo 2',
      c1: '#1e40af',
      c2: '#991b1b',
      maxErr: 3,
      dbl: 0,
      rounds: 10,
      randomize: true,
      gameMode: 'manual',
      autoNextDelay: 0,
      faceoffRebuttal: true,
      buzzerTieMs: 120,
      buzzerTieMode: 'random',
      revealSpeed: 1.4,
      revealAnim: 'classic',
      soundOn: true,
      vol: 0.85,
      customAudio: {},
      bgMusic: { enabled: false, name: '', vol: 0.35, hasFile: false },
      preferredIp: '',
      lang: 'es',
      brand: {
        short: '100AD',
        title: '100 Adventistas Dijeron',
        kicker: 'Ministerio Joven Adventista',
        subtitle: 'Dinámico · juvenil · estilo JA',
        logo: '/assets/logo-ja.png'
      }
    },
    g: {
      qi: 0, pos: 0, order: [], maxRounds: 0, s1: 0, s2: 0, err: 0, pts: 0,
      rev: [], revPostRound: [], phase: 'idle', paused: false, winner: null, winnerMode: 'auto',
      startedAt: null, roundStartedAt: null, roundOwner: null, activeTeam: null,
      stealTeam: null, awardedThisRound: false, lastAward: null, faceoff: null,
      manualCoin: null, lastRevealFx: null
    },
    pendingOrder: null
  };

  let socket = null;
  let ctrlToken = '';
  let serverPin = '';
  let netInfo = { urls: [], networkUrls: [], interfaces: [], preferred: '' };
  let buzzerDevices = { team1Online: false, team2Online: false, bothOnline: false };
  let autoNextTimer = null;
  let revealAllTimer = null;
  let qPage = 1;
  const qPageSize = 10;
  let qSearchTerm = '';
  let lastQrBase = '';
  let emitDebounce = null;
  let startupPromptShown = false;

  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // ===== AUTH + REALTIME =====
  function isLikelyPhone() {
    return /Android|iPhone|iPod/i.test(navigator.userAgent || '') && Math.min(screen.width, screen.height) <= 640;
  }

  function requestPinModal() {
    return new Promise((resolve) => {
      const KEY = '100ad_tablet_pin_v4';
      const tryPin = (pin) =>
        fetch('/api/controller-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin }),
          cache: 'no-store'
        }).then((r) => r.json().then((j) => ({ ok: r.ok, j })));

      let saved = '';
      try { saved = sessionStorage.getItem(KEY) || ''; } catch (_) {}

      const showPrompt = () => {
        modal({
          title: '🔐 Acceso al Panel (Tableta / Red local)',
          text: 'Escribe el código de 6 dígitos que aparece en la ventana principal de la computadora.',
          input: 'text',
          placeholder: '000000',
          confirmText: 'Entrar',
          allowOutsideClick: false,
          onConfirm: () => false,
          didOpen: (box) => {
            const inp = box.querySelector('input');
            const err = box.querySelector('.offdlg-error');
            const okBtn = box.querySelector('.offdlg-buttons button');
            inp.maxLength = 6;
            inp.inputMode = 'numeric';
            inp.style.textAlign = 'center';
            inp.style.fontSize = '28px';
            inp.style.letterSpacing = '8px';
            inp.focus();
            okBtn.onclick = async () => {
              const v = String(inp.value || '').trim();
              if (!/^\d{6}$/.test(v)) { err.textContent = 'Escribe los 6 dígitos.'; return; }
              try {
                const res = await tryPin(v);
                if (res.ok && res.j.token) {
                  try { sessionStorage.setItem(KEY, v); } catch (_) {}
                  window.AppDialogs.close();
                  resolve({ token: res.j.token, takeover: true });
                } else {
                  err.textContent = res.j.error || 'Código incorrecto.';
                  inp.value = '';
                  inp.focus();
                }
              } catch (_) {
                err.textContent = 'No se pudo conectar con el servidor.';
              }
            };
          }
        });
      };

      if (/^\d{6}$/.test(saved)) {
        tryPin(saved)
          .then((res) => (res.ok && res.j.token ? resolve({ token: res.j.token, takeover: true }) : showPrompt()))
          .catch(showPrompt);
      } else {
        showPrompt();
      }
    });
  }

  async function initRealtime() {
    try {
      const res = await fetch('/api/controller-session', { cache: 'no-store' });
      let session = null;
      if (res.ok) {
        session = await res.json();
      } else if (res.status === 403) {
        session = await requestPinModal();
      } else {
        throw new Error('No se pudo autorizar el panel.');
      }
      ctrlToken = session.token;
      if (session.pin) updatePinDisplay(session.pin);

      socket = io({ auth: { role: 'controller', controllerToken: ctrlToken, takeover: !!session.takeover } });
      bindSocketEvents();
      fetchServerInfo();
    } catch (err) {
      toast(err.message || 'Sin conexión con el servidor.', 'error', 4000);
    }
  }

  function updatePinDisplay(pin) {
    serverPin = pin || '';
    const navPin = $('navPinBadge');
    if (navPin && serverPin) {
      navPin.textContent = `PIN Tablet: ${serverPin}`;
      navPin.style.display = 'inline-block';
    }
    const cfgPin = $('cfgPinValue');
    if (cfgPin && serverPin) cfgPin.textContent = serverPin;
  }

  async function fetchServerInfo() {
    try {
      const headers = ctrlToken ? { 'x-controller-token': ctrlToken } : {};
      const res = await fetch('/server-info', { cache: 'no-store', headers });
      if (!res.ok) return;
      const data = await res.json();
      netInfo = data;
      if (data.pin) updatePinDisplay(data.pin);
      populateIpSelector();
      renderQrSection();
    } catch (_) {}
  }

  function bindSocketEvents() {
    socket.on('connect', () => {
      fetchServerInfo();
      renderBuzzerStatus();
    });

    socket.on('server_info', (info) => {
      if (info) {
        netInfo = { ...netInfo, ...info };
        populateIpSelector();
        renderQrSection();
      }
    });

    socket.on('controller_state', (serverState) => {
      if (!serverState) return;
      if (Array.isArray(serverState.qs)) S.qs = serverState.qs;
      if (serverState.cfg) S.cfg = { ...S.cfg, ...serverState.cfg };
      if (serverState.g) S.g = { ...S.g, ...serverState.g };
      S.pendingOrder = serverState.pendingOrder || null;

      setLang(S.cfg.lang || 'es');
      AppAudio.updateConfig(S.cfg);
      loadCfgUI();
      applyBrandingUI();
      applyDomI18n();
      renderQList();
      renderStatus();
      renderCtrl();
      renderCustomAudioUI();

      // Si había una partida en progreso guardada al abrir la app, preguntar si desea retomarla o iniciar nueva
      if (!startupPromptShown && S.g.startedAt && S.g.phase !== 'idle') {
        startupPromptShown = true;
        promptResumeIfNeeded();
      } else {
        startupPromptShown = true;
      }
    });

    socket.on('controller_denied', async (data) => {
      if (data && data.reason === 'another_controller') {
        const take = await showConfirm(
          'Ya hay otro panel de conductor abierto.\n\n¿Quieres tomar el control en esta ventana?',
          'Otro panel activo',
          'Tomar el control'
        );
        if (take) {
          socket.auth = { role: 'controller', controllerToken: ctrlToken, takeover: true };
          socket.disconnect();
          socket.connect();
        }
      }
    });

    socket.on('controller_replaced', () => {
      toast('El control pasó a otro dispositivo. Cambiando a Pantalla Pública...', 'warning', 3000);
      setTimeout(() => { location.href = '/publico'; }, 900);
    });

    socket.on('autosave_error', (d) => {
      toast((d && d.message) || 'Error al guardar partida.', 'error', 4000);
    });

    socket.on('buzzer_devices', (d) => {
      buzzerDevices = d || buzzerDevices;
      renderBuzzerStatus();
    });

    socket.on('device_joined', (d) => {
      if (d && d.devices) buzzerDevices = d.devices;
      renderBuzzerStatus();
      toast(`${getTeamName(d.team)} conectado a la botonera.`, 'success');
    });

    socket.on('device_disconnected', (d) => {
      if (d && d.devices) buzzerDevices = d.devices;
      renderBuzzerStatus();
      if (S.cfg.gameMode === 'buzzer') {
        toast(`${getTeamName(d.team)} se desconectó de la botonera.`, 'warning', 3200);
      }
    });

    socket.on('buzzer_winner', (data) => {
      if (!data || !data.team) return;
      if (S.cfg.gameMode === 'buzzer' && hasGameStarted() && S.g.phase !== 'awarded' && S.g.phase !== 'finished') {
        startFaceoffForTeam(data.team, 'buzzer');
      }
      const tieNote = data.tie ? ` (empate técnico ${data.deltaMs} ms — sorteo justo)` : '';
      toast(`🔔 Presionó primero: ${data.teamName || getTeamName(data.team)}${tieNote}`, 'success', 3000);
    });
  }

  function pushState(immediate = false) {
    if (!socket || !socket.connected) return;
    const send = () => {
      emitDebounce = null;
      socket.emit('controller_state', {
        qs: S.qs,
        cfg: S.cfg,
        g: S.g,
        pendingOrder: S.pendingOrder
      });
    };
    if (immediate) {
      if (emitDebounce) clearTimeout(emitDebounce);
      send();
    } else {
      if (emitDebounce) clearTimeout(emitDebounce);
      emitDebounce = setTimeout(send, 35);
    }
  }

  function emitFx(fx) {
    if (socket && socket.connected) {
      socket.emit('fx_event', fx);
    }
  }

  // ===== STARTUP RESUME PROMPT =====
  async function promptResumeIfNeeded() {
    const roundTxt = `${(Number(S.g.pos) || 0) + 1} / ${S.g.maxRounds || S.g.order.length || 0}`;
    const q = getCurrentQuestion();
    const res = await modal({
      title: 'Partida guardada detectada',
      html: `
        <div style="text-align:left;color:#cbd5e1;font-size:14.5px;line-height:1.5">
          <p style="margin-top:0">Se encontró una partida anterior en progreso:</p>
          <div style="background:#0b1324;border:1px solid rgba(134,226,255,.25);border-radius:12px;padding:12px;margin-bottom:10px">
            <div><b>Ronda:</b> ${esc(roundTxt)} · <b>Marcador:</b> ${esc(S.cfg.t1)} ${S.g.s1} — ${S.g.s2} ${esc(S.cfg.t2)}</div>
            <div style="margin-top:4px;color:#ffd238"><b>Pregunta:</b> ${esc(q ? q.q : '—')}</div>
          </div>
          <p style="margin-bottom:0;font-size:13px;color:#94a3b8">«Nueva partida» conserva tus preguntas, sonidos y configuración; solo limpia el marcador y deja la pantalla pública en espera.</p>
        </div>`,
      showCancel: true,
      confirmText: '▶ Retomar partida',
      confirmClass: 'bGreen',
      cancelText: '🆕 Nueva partida',
      allowOutsideClick: false
    });
    if (!res.isConfirmed) {
      resetToIdleState();
      goView('Ctrl');
      toast('Nueva partida preparada. Presiona Iniciar Juego cuando estés listo.', 'info', 3000);
    } else {
      goView('Ctrl');
      toast('Partida retomada.', 'success');
    }
  }

  // ===== NAVIGATION & TABS =====
  function goView(name) {
    $('vDash').classList.toggle('active', name === 'Dash');
    $('vCtrl').classList.toggle('active', name === 'Ctrl');
    $('nDash').classList.toggle('active', name === 'Dash');
    $('nCtrl').classList.toggle('active', name === 'Ctrl');
    if (name === 'Dash') { renderStatus(); renderQList(); }
    if (name === 'Ctrl') { renderCtrl(); renderBuzzerStatus(); renderQrSection(); }
  }

  function showDashTab(tab) {
    ['Q', 'C', 'S'].forEach((k) => {
      $('tb' + k).classList.toggle('on', k === tab);
      $('tc' + k).classList.toggle('on', k === tab);
    });
    if (tab === 'S') renderStatus();
    if (tab === 'C') { loadCfgUI(); renderCustomAudioUI(); }
    if (tab === 'Q') renderQList();
  }

  function showConfigPane(pane) {
    document.querySelectorAll('#configSubNav .configSubTabBtn').forEach((b) => {
      b.classList.toggle('active', b.dataset.cfgPane === pane);
    });
    document.querySelectorAll('.configPane').forEach((p) => {
      p.classList.toggle('active', p.id === `cfgPane_${pane}`);
    });
    try { localStorage.setItem('100ad_cfg_pane', pane); } catch (_) {}
  }

  function showCtrlPane(pane) {
    document.querySelectorAll('.ctrlSubBtn').forEach((b) => {
      b.classList.toggle('active', b.dataset.ctrlPane === pane);
    });
    document.querySelectorAll('.ctrlPanel').forEach((p) => {
      p.classList.toggle('active', p.id === pane);
    });
    if (pane === 'ctrlBotoneras') renderQrSection();
  }

  // ===== GAME HELPERS =====
  function getTeamName(team) { return Number(team) === 2 ? (S.cfg.t2 || 'Equipo 2') : (S.cfg.t1 || 'Equipo 1'); }
  function getOppTeam(team) { return Number(team) === 1 ? 2 : 1; }
  function hasGameStarted() { return !!(S.g && S.g.startedAt && S.g.phase !== 'idle'); }
  function getRoundNum() { return hasGameStarted() ? (Number(S.g.pos) || 0) + 1 : 0; }
  function getTotalRounds() { return (S.g.order && S.g.order.length) ? S.g.order.length : Math.min(S.cfg.rounds || 10, S.qs.length || 0); }
  function getMult() { return (Number(S.cfg.dbl) > 0 && getRoundNum() === Number(S.cfg.dbl)) ? 2 : 1; }
  function getRoundPot() { return (parseInt(S.g.pts, 10) || 0) * getMult(); }
  function getStableBoardKey() { return `r${S.g.roundStartedAt || 0}_p${Number(S.g.pos) || 0}`; }

  function getCurrentQuestion() {
    if (!hasGameStarted() || !S.qs.length) return null;
    const order = Array.isArray(S.g.order) ? S.g.order : [];
    const pos = Math.max(0, Math.min(Number(S.g.pos) || 0, Math.max(0, order.length - 1)));
    const idx = order.length ? order[pos] : (Number(S.g.qi) || 0);
    return S.qs[idx] || null;
  }

  function rand01() {
    if (window.crypto && window.crypto.getRandomValues) {
      const u = new Uint32Array(1);
      window.crypto.getRandomValues(u);
      return u[0] / 4294967296;
    }
    return Math.random();
  }

  function buildGameOrder() {
    const idx = S.qs.map((_, i) => i);
    if (S.cfg.randomize !== false) {
      for (let i = idx.length - 1; i > 0; i--) {
        const j = Math.floor(rand01() * (i + 1));
        [idx[i], idx[j]] = [idx[j], idx[i]];
      }
    }
    const limit = Math.max(1, Math.min(Number(S.cfg.rounds) || idx.length, idx.length));
    const order = idx.slice(0, limit);
    if (S.cfg.randomize !== false && order.length >= 2) {
      try {
        const lastFirst = parseInt(localStorage.getItem('100ad_last_first_q'), 10);
        if (order[0] === lastFirst) {
          const swap = 1 + Math.floor(rand01() * (order.length - 1));
          [order[0], order[swap]] = [order[swap], order[0]];
        }
      } catch (_) {}
    }
    return order;
  }

  function cancelAutoNext() {
    if (autoNextTimer) { clearTimeout(autoNextTimer); autoNextTimer = null; }
  }

  function cancelRevealAll() {
    if (revealAllTimer) { clearInterval(revealAllTimer); revealAllTimer = null; }
  }

  function scheduleAutoNextIfConfigured() {
    cancelAutoNext();
    const delay = Number(S.cfg.autoNextDelay) || 0;
    if (delay <= 0 || S.cfg.gameMode !== 'buzzer') return;
    // Si aún quedan respuestas por revelar, damos tiempo; si el conductor revela una faltante, se cancela automáticamente
    autoNextTimer = setTimeout(() => {
      autoNextTimer = null;
      if (S.g.phase === 'awarded') nextQuestion();
    }, delay);
  }

  function resetToIdleState() {
    cancelAutoNext();
    cancelRevealAll();
    S.g = {
      qi: 0, pos: 0, order: [], maxRounds: 0, s1: 0, s2: 0, err: 0, pts: 0,
      rev: [], revPostRound: [], phase: 'idle', paused: false, winner: null, winnerMode: 'auto',
      startedAt: null, roundStartedAt: null, roundOwner: null, activeTeam: null,
      stealTeam: null, awardedThisRound: false, lastAward: null, faceoff: null,
      manualCoin: null, lastRevealFx: null
    };
    S.pendingOrder = null;
    renderStatus();
    renderCtrl();
    pushState(true);
    if (socket && socket.connected) socket.emit('buzzer_lock');
  }

  // ===== START / NEXT ROUND =====
  async function initGame() {
    if (!S.qs.length) {
      showAlert('Primero agrega o importa preguntas en el banco.', 'Sin preguntas');
      return;
    }
    readCfgFromUI(false);

    if (S.cfg.gameMode === 'buzzer' && !buzzerDevices.bothOnline) {
      const proceedManual = await showConfirm(
        'Faltan celulares conectados en modo botonera.\n\n¿Quieres cambiar automáticamente a «Modo sin botonera» para iniciar de inmediato?',
        'Botoneras incompletas',
        'Cambiar a Modo Manual e iniciar',
        'Cancelar'
      );
      if (!proceedManual) return;
      S.cfg.gameMode = 'manual';
      loadCfgUI();
    }

    cancelAutoNext();
    cancelRevealAll();

    const order =
      S.pendingOrder && Array.isArray(S.pendingOrder.order) && S.pendingOrder.order.length
        ? S.pendingOrder.order.slice()
        : buildGameOrder();

    S.pendingOrder = null;
    try { localStorage.setItem('100ad_last_first_q', String(order[0])); } catch (_) {}

    S.g = {
      qi: order[0],
      pos: 0,
      order,
      maxRounds: order.length,
      s1: 0,
      s2: 0,
      err: 0,
      pts: 0,
      rev: [],
      revPostRound: [],
      phase: 'playing',
      paused: false,
      winner: null,
      winnerMode: 'auto',
      startedAt: Date.now(),
      roundStartedAt: Date.now(),
      roundOwner: null,
      activeTeam: null,
      stealTeam: null,
      awardedThisRound: false,
      lastAward: null,
      faceoff: null,
      manualCoin: null,
      lastRevealFx: null
    };

    renderStatus();
    renderCtrl();
    pushState(true);
    emitFx({ type: 'sfx', sound: 'roundStart' });

    if (S.cfg.gameMode === 'buzzer' && socket && socket.connected) {
      socket.emit('buzzer_reset');
    } else if (socket && socket.connected) {
      socket.emit('buzzer_lock');
    }

    goView('Ctrl');
    toast(`¡Nueva partida iniciada! (${order.length} rondas)`, 'success', 2600);
  }

  function nextQuestion() {
    if (!hasGameStarted()) {
      toast('Primero presiona Iniciar / Reiniciar Juego.', 'warning');
      return;
    }
    cancelAutoNext();
    cancelRevealAll();

    const nextPos = (Number(S.g.pos) || 0) + 1;
    if (nextPos >= S.g.order.length) {
      finishGame('auto');
      return;
    }

    S.g.pos = nextPos;
    S.g.qi = S.g.order[nextPos];
    S.g.roundStartedAt = Date.now();
    S.g.err = 0;
    S.g.pts = 0;
    S.g.rev = [];
    S.g.revPostRound = [];
    S.g.phase = 'playing';
    S.g.paused = false;
    S.g.winner = null;
    S.g.roundOwner = null;
    S.g.activeTeam = null;
    S.g.stealTeam = null;
    S.g.awardedThisRound = false;
    S.g.lastAward = null;
    S.g.faceoff = null;
    S.g.manualCoin = null;
    S.g.lastRevealFx = null;

    renderCtrl();
    renderStatus();
    pushState(true);
    emitFx({ type: 'sfx', sound: 'roundStart' });

    if (S.cfg.gameMode === 'buzzer' && socket && socket.connected) {
      socket.emit('buzzer_reset');
    }
    toast(`Ronda ${nextPos + 1} cargada.`, 'info');
  }

  // ===== REGLAS OFICIALES DE 100 MEXICANOS DIJERON =====
  function startFaceoffForTeam(team, source = 'host') {
    team = Number(team) === 2 ? 2 : 1;
    if (!hasGameStarted()) {
      toast('Primero inicia la partida.', 'warning');
      return;
    }
    if (S.g.phase === 'awarded' || S.g.phase === 'finished') return;
    if ((S.g.rev && S.g.rev.length) || S.g.err > 0 || S.g.pts > 0) {
      toast('La ronda ya tiene movimiento. Avanza a Siguiente Pregunta si deseas cambiar.', 'warning');
      return;
    }
    const opp = getOppTeam(team);
    S.g.roundOwner = null;
    S.g.activeTeam = team;
    S.g.stealTeam = opp;
    S.g.phase = 'faceoff';
    S.g.faceoff = { starter: team, challenger: opp, step: 1, starterBestIndex: null, misses: [], source };

    renderCtrl();
    pushState(true);
    emitFx({
      type: 'roundAlert',
      kind: 'info',
      kicker: source === 'buzzer' ? 'BOTONERA' : 'CARA A CARA',
      title: source === 'buzzer' ? `PRESIONÓ ${getTeamName(team)}` : `INICIA ${getTeamName(team)}`,
      message: `${getTeamName(team)} responde primero`,
      sound: 'buzzerWinner'
    });
    toast(`Cara a cara: inicia ${getTeamName(team)}.`, 'success');
  }

  function launchCoinToss() {
    if (!hasGameStarted() || S.g.phase === 'awarded' || S.g.phase === 'finished') return;
    if ((S.g.rev && S.g.rev.length) || S.g.err > 0 || S.g.activeTeam) {
      toast('La ronda ya tiene turno asignado. Usa «Cambiar inicio» si aún no hay respuestas.', 'warning');
      return;
    }
    const result = rand01() < 0.5 ? 'aguila' : 'sol';
    S.g.manualCoin = { result, at: Date.now() };
    renderCtrl();
    pushState(true);
    emitFx({ type: 'coinToss', result, sound: 'roundStart' });
    toast(`🪙 Volado: cayó ${result === 'aguila' ? 'ÁGUILA' : 'SOL'}. Ahora elige quién inicia.`, 'info', 3400);
  }

  function resetStarter() {
    if (!hasGameStarted()) return;
    if ((S.g.rev && S.g.rev.length) || S.g.err > 0 || S.g.pts > 0) {
      toast('No se puede cambiar el inicio porque ya hay respuestas o tachas.', 'warning');
      return;
    }
    S.g.phase = 'playing';
    S.g.roundOwner = null;
    S.g.activeTeam = null;
    S.g.stealTeam = null;
    S.g.faceoff = null;
    S.g.manualCoin = null;
    renderCtrl();
    pushState(true);
    if (S.cfg.gameMode === 'buzzer' && socket && socket.connected) socket.emit('buzzer_reset');
    toast('Inicio liberado. Elige de nuevo quién inicia.', 'info');
  }

  function confirmCurrentFaceoffOwner() {
    if (S.g.phase !== 'faceoff') return;
    const winner = (S.g.faceoff && S.g.faceoff.starterBestIndex !== null)
      ? S.g.faceoff.starter
      : (S.g.activeTeam || 1);
    S.g.roundOwner = winner;
    S.g.activeTeam = winner;
    S.g.stealTeam = getOppTeam(winner);
    S.g.phase = 'playing';
    if (S.g.faceoff) S.g.faceoff.step = 'won';
    renderCtrl();
    pushState(true);
    emitFx({
      type: 'roundAlert',
      kind: 'info',
      kicker: 'CONTROL DEL TABLERO',
      title: `JUEGA ${getTeamName(winner)}`,
      message: 'A completar las respuestas',
      sound: 'correct'
    });
    toast(`Turno confirmado para ${getTeamName(winner)}.`, 'success');
  }

  function passBoardToRival() {
    if (S.g.phase !== 'playing' || !S.g.roundOwner) return;
    const nextOwner = getOppTeam(S.g.roundOwner);
    S.g.roundOwner = nextOwner;
    S.g.activeTeam = nextOwner;
    S.g.stealTeam = getOppTeam(nextOwner);
    renderCtrl();
    pushState(true);
    emitFx({
      type: 'roundAlert',
      kind: 'info',
      kicker: 'DECISIÓN: PASAR',
      title: `AHORA JUEGA ${getTeamName(nextOwner)}`,
      message: `${getTeamName(getOppTeam(nextOwner))} cedió el tablero`,
      sound: 'steal'
    });
    toast(`Tablero pasado a ${getTeamName(nextOwner)}.`, 'info');
  }

  function awardPotTo(team, reason) {
    team = Number(team) === 2 ? 2 : 1;
    if (S.g.awardedThisRound) return;
    const pot = getRoundPot();
    if (pot > 0) {
      if (team === 1) S.g.s1 += pot;
      else S.g.s2 += pot;
    }
    S.g.lastAward = { team: pot > 0 ? team : null, pts: pot, reason: reason || 'auto', at: Date.now() };
    S.g.pts = 0;
    S.g.phase = 'awarded';
    S.g.activeTeam = null;
    S.g.awardedThisRound = true;

    const title = reason === 'stealFailed'
      ? bi('ROBO FALLIDO', 'STEAL FAILED')
      : (reason === 'stealCorrect' ? bi('¡ROBO EXITOSO!', 'STEAL SUCCESS!') : bi('PUNTOS GANADOS', 'POINTS WON'));
    const msg = pot > 0
      ? `${getTeamName(team)} ${bi('ganó', 'won')} ${pot} pts`
      : bi('Ronda cerrada sin puntos', 'Round closed with no points');

    renderCtrl();
    renderStatus();
    pushState(true);
    emitFx({
      type: 'roundAlert',
      kind: 'points',
      kicker: bi('RONDA CERRADA', 'ROUND CLOSED'),
      title,
      message: msg,
      sound: reason === 'stealCorrect' ? 'stealPoints' : 'points'
    });
    toast(`${msg}. Puedes revelar las respuestas faltantes sin sumar puntos.`, 'success', 3600);
    scheduleAutoNextIfConfigured();
  }

  function closeRoundNoPoints() {
    if (!hasGameStarted() || S.g.phase === 'awarded' || S.g.phase === 'finished') return;
    S.g.pts = 0;
    S.g.phase = 'awarded';
    S.g.activeTeam = null;
    S.g.awardedThisRound = true;
    S.g.lastAward = { team: null, pts: 0, reason: 'noPoints', at: Date.now() };
    renderCtrl();
    renderStatus();
    pushState(true);
    emitFx({
      type: 'roundAlert',
      kind: 'noPoints',
      kicker: 'RONDA CERRADA',
      title: 'SIN PUNTOS',
      message: 'Revela las respuestas faltantes o pasa a la siguiente pregunta',
      sound: 'x'
    });
    toast('Ronda cerrada sin puntos. Ahora puedes revelar respuestas faltantes.', 'info', 3000);
  }

  function revealAnswer(index) {
    const q = getCurrentQuestion();
    if (!q || !q.a || !q.a[index]) return;
    if (S.g.phase === 'idle' || S.g.phase === 'finished') return;
    if (!Array.isArray(S.g.rev)) S.g.rev = [];
    if (!Array.isArray(S.g.revPostRound)) S.g.revPostRound = [];
    if (S.g.rev.includes(index)) return;

    // En modo manual durante ronda activa, pedir elegir quién inicia si aún no se elige
    if (S.g.phase === 'playing' && !S.g.roundOwner && !S.g.activeTeam) {
      toast('Primero elige qué equipo inicia (Inicia Equipo 1 / Equipo 2 o Botonera).', 'warning', 2800);
      return;
    }

    const ansPts = parseInt(q.a[index].v, 10) || 0;
    S.g.rev.push(index);
    S.g.lastRevealFx = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      index,
      key: getStableBoardKey(),
      revealAnim: S.cfg.revealAnim || 'classic',
      revealSpeed: S.cfg.revealSpeed || 1.4,
      postRound: S.g.phase === 'awarded',
      at: Date.now()
    };

    // === MODO POST-RONDA (TRAS 3 TACHAS / ROBO / PREMIO): REVELAR SIN SUMAR PUNTOS ===
    if (S.g.phase === 'awarded') {
      cancelAutoNext();
      if (!S.g.revPostRound.includes(index)) S.g.revPostRound.push(index);
      renderCtrl();
      pushState(true);
      emitFx({ type: 'sfx', sound: 'correct' });
      return;
    }

    // Ronda activa: suma al banco
    S.g.pts = (parseInt(S.g.pts, 10) || 0) + ansPts;
    emitFx({ type: 'sfx', sound: 'correct' });

    // === FASE CARA A CARA ===
    if (S.g.phase === 'faceoff') {
      const active = Number(S.g.activeTeam) === 2 ? 2 : 1;
      const opp = getOppTeam(active);
      if (!S.g.faceoff) S.g.faceoff = { starter: active, challenger: opp, step: 1, starterBestIndex: null, misses: [] };
      const useRebuttal = S.cfg.faceoffRebuttal !== false;

      if (S.g.faceoff.step === 1) {
        if (index === 0 || !useRebuttal || S.g.rev.length >= q.a.length) {
          S.g.roundOwner = active;
          S.g.activeTeam = active;
          S.g.stealTeam = opp;
          S.g.phase = 'playing';
          S.g.faceoff.step = 'won';
          S.g.faceoff.starterBestIndex = index;
        } else {
          S.g.faceoff.step = 2;
          S.g.faceoff.starterBestIndex = index;
          S.g.activeTeam = opp;
          S.g.stealTeam = opp;
          renderCtrl();
          pushState(true);
          toast(`${getTeamName(active)} acertó #${index + 1}. Turno de ${getTeamName(opp)} para intentar superarla.`, 'info', 3000);
          return;
        }
      } else if (S.g.faceoff.step === 2) {
        const starter = Number(S.g.faceoff.starter) === 2 ? 2 : 1;
        const challenger = Number(S.g.faceoff.challenger) === 2 ? 2 : getOppTeam(starter);
        const best = S.g.faceoff.starterBestIndex;
        const winner = best === null || index < best ? challenger : starter;
        S.g.roundOwner = winner;
        S.g.activeTeam = winner;
        S.g.stealTeam = getOppTeam(winner);
        S.g.phase = 'playing';
        S.g.faceoff.step = 'won';
        toast(`🎯 ¡${getTeamName(winner)} gana el cara a cara y juega el tablero!`, 'success', 2800);
      }
    }

    // === FASE DE ROBO ===
    if (S.g.phase === 'steal') {
      const thief = Number(S.g.stealTeam || S.g.activeTeam) === 2 ? 2 : 1;
      awardPotTo(thief, 'stealCorrect');
      return;
    }

    // === TABLERO COMPLETO ===
    if (S.g.rev.length >= q.a.length) {
      const owner = Number(S.g.roundOwner || S.g.activeTeam);
      if (owner === 1 || owner === 2) {
        awardPotTo(owner, 'completeBoard');
        return;
      }
    }

    renderCtrl();
    pushState(true);
  }

  function revealAllRemainingPostRound() {
    if (S.g.phase !== 'awarded') return;
    const q = getCurrentQuestion();
    if (!q || !Array.isArray(q.a)) return;
    cancelAutoNext();
    cancelRevealAll();

    const remaining = [];
    for (let i = 0; i < q.a.length; i++) {
      if (!S.g.rev.includes(i)) remaining.push(i);
    }
    if (!remaining.length) return;

    let pos = 0;
    const step = () => {
      if (S.g.phase !== 'awarded' || pos >= remaining.length) {
        cancelRevealAll();
        return;
      }
      revealAnswer(remaining[pos]);
      pos += 1;
      if (pos >= remaining.length) cancelRevealAll();
    };
    step();
    if (remaining.length > 1) {
      const delayMs = Math.max(450, Math.min(1400, Math.round((S.cfg.revealSpeed || 1.4) * 550)));
      revealAllTimer = setInterval(step, delayMs);
    }
  }

  function addStrike() {
    if (!hasGameStarted() || S.g.phase === 'awarded' || S.g.phase === 'finished') return;
    if (S.g.phase === 'playing' && !S.g.roundOwner && !S.g.activeTeam) {
      toast('Primero elige qué equipo inicia la ronda.', 'warning');
      return;
    }

    // === CARA A CARA (X sin sumar al contador de 3 tachas) ===
    if (S.g.phase === 'faceoff') {
      const active = Number(S.g.activeTeam) === 2 ? 2 : 1;
      const opp = getOppTeam(active);
      if (!S.g.faceoff) S.g.faceoff = { starter: active, challenger: opp, step: 1, starterBestIndex: null, misses: [] };
      S.g.faceoff.misses.push(active);

      emitFx({ type: 'bigX', count: 1, subtitle: `${getTeamName(active)} — FALLO`, sound: 'x' });

      if (S.g.faceoff.step === 2 && S.g.faceoff.starterBestIndex !== null) {
        const winner = Number(S.g.faceoff.starter) === 2 ? 2 : 1;
        S.g.roundOwner = winner;
        S.g.activeTeam = winner;
        S.g.stealTeam = getOppTeam(winner);
        S.g.phase = 'playing';
        S.g.faceoff.step = 'won';
        renderCtrl();
        pushState(true);
        toast(`${getTeamName(active)} falló. ¡${getTeamName(winner)} juega el tablero!`, 'success', 2800);
        return;
      }

      if (S.g.faceoff.step === 1) {
        S.g.faceoff.step = 2;
        S.g.activeTeam = opp;
      } else {
        // Rebote continuo (como en TV cuando ambos fallan el cara a cara)
        S.g.faceoff.step = 1;
        S.g.faceoff.starter = opp;
        S.g.faceoff.challenger = active;
        S.g.activeTeam = opp;
      }
      renderCtrl();
      pushState(true);
      emitFx({
        type: 'roundAlert',
        kind: 'steal',
        kicker: 'REBOTE CARA A CARA',
        title: `TURNO DE ${getTeamName(opp)}`,
        message: `${getTeamName(active)} falló`,
        sound: ''
      });
      toast(`❌ ${getTeamName(active)} falló. Ahora intenta ${getTeamName(opp)}.`, 'warning');
      return;
    }

    // === MODO ROBO: 1 fallo devuelve los puntos al dueño original ===
    if (S.g.phase === 'steal') {
      const thief = Number(S.g.stealTeam || S.g.activeTeam) === 2 ? 2 : 1;
      const owner = Number(S.g.roundOwner || getOppTeam(thief)) === 2 ? 2 : 1;
      emitFx({ type: 'bigX', count: 1, subtitle: 'ROBO FALLIDO', sound: 'maxX' });
      setTimeout(() => {
        if (S.g.phase === 'steal') awardPotTo(owner, 'stealFailed');
      }, 650);
      return;
    }

    // === RONDA NORMAL (PLAYING) ===
    const maxErr = Math.max(1, parseInt(S.cfg.maxErr, 10) || 3);
    if (S.g.err >= maxErr) return;

    S.g.err = (parseInt(S.g.err, 10) || 0) + 1;
    const isMax = S.g.err >= maxErr;

    emitFx({
      type: 'bigX',
      count: S.g.err,
      subtitle: isMax ? `${S.g.err} TACHAS — ¡OPORTUNIDAD DE ROBO!` : `TACHA ${S.g.err} DE ${maxErr}`,
      sound: isMax ? 'maxX' : 'x'
    });

    if (isMax) {
      const owner = Number(S.g.roundOwner || S.g.activeTeam) || 1;
      const thief = getOppTeam(owner);
      S.g.roundOwner = owner;
      S.g.stealTeam = thief;
      S.g.activeTeam = thief;
      S.g.phase = 'steal';
      renderCtrl();
      pushState(true);
      setTimeout(() => {
        if (S.g.phase === 'steal') {
          emitFx({
            type: 'roundAlert',
            kind: 'steal',
            kicker: '3 TACHAS',
            title: '¡MODO ROBO!',
            message: `${getTeamName(thief)} puede robar ${getRoundPot()} pts`,
            sound: 'steal'
          });
        }
      }, 950);
      toast(`🔥 3 tachas: ${getTeamName(thief)} tiene oportunidad de robar ${getRoundPot()} pts.`, 'warning', 3200);
    } else {
      renderCtrl();
      pushState(true);
    }
  }

  function removeStrike() {
    if (!hasGameStarted() || S.g.phase === 'awarded' || S.g.phase === 'finished') return;
    if (S.g.err <= 0) return;
    S.g.err -= 1;
    if (S.g.phase === 'steal' && S.g.err < (S.cfg.maxErr || 3)) {
      S.g.phase = 'playing';
      S.g.activeTeam = S.g.roundOwner || 1;
    }
    renderCtrl();
    pushState(true);
  }

  function toggleStealManual() {
    if (!hasGameStarted() || S.g.phase === 'awarded' || S.g.phase === 'finished') return;
    if (S.g.phase !== 'steal') {
      const owner = Number(S.g.roundOwner || S.g.activeTeam || 1);
      const thief = getOppTeam(owner);
      S.g.roundOwner = owner;
      S.g.stealTeam = thief;
      S.g.activeTeam = thief;
      S.g.phase = 'steal';
      renderCtrl();
      pushState(true);
      emitFx({
        type: 'roundAlert',
        kind: 'steal',
        kicker: 'ATENCIÓN',
        title: 'MODO ROBO ACTIVADO',
        message: `${getTeamName(thief)} puede robar ${getRoundPot()} pts`,
        sound: 'steal'
      });
    } else {
      S.g.phase = 'playing';
      S.g.activeTeam = S.g.roundOwner || 1;
      renderCtrl();
      pushState(true);
    }
  }

  function finishGame(modeOverride) {
    const chosen = modeOverride || ($('winnerMode') ? $('winnerMode').value : 'auto');
    let winnerName = '';
    if (chosen === '1') winnerName = S.cfg.t1;
    else if (chosen === '2') winnerName = S.cfg.t2;
    else if (chosen === 'tie') winnerName = bi('¡EMPATE!', 'TIE!');
    else if (S.g.s1 > S.g.s2) winnerName = S.cfg.t1;
    else if (S.g.s2 > S.g.s1) winnerName = S.cfg.t2;
    else winnerName = bi('¡EMPATE!', 'TIE!');

    S.g.phase = 'finished';
    S.g.winner = winnerName;
    S.g.winnerMode = chosen;
    renderCtrl();
    renderStatus();
    pushState(true);
    emitFx({ type: 'sfx', sound: 'win' });
    showAlert(
      `${S.cfg.t1}: ${S.g.s1} pts\n${S.cfg.t2}: ${S.g.s2} pts\n\nGanador: ${winnerName}`,
      '🏆 ¡Juego Terminado!'
    );
  }

  function clearWinner() {
    if (S.g.phase === 'finished') S.g.phase = S.g.awardedThisRound ? 'awarded' : 'playing';
    S.g.winner = null;
    renderCtrl();
    renderStatus();
    pushState(true);
  }

  function togglePauseGame() {
    if (!hasGameStarted() || S.g.phase === 'finished') return;
    S.g.paused = !S.g.paused;
    if (S.g.paused) {
      cancelAutoNext();
      cancelRevealAll();
      if (socket && socket.connected) socket.emit('buzzer_lock');
      toast('⏸ Partida en pausa (música pausada y botoneras bloqueadas).', 'warning', 2800);
    } else {
      if (S.cfg.gameMode === 'buzzer' && socket && socket.connected && S.g.phase === 'playing' && !S.g.roundOwner && !S.g.activeTeam) {
        socket.emit('buzzer_reset');
      }
      toast('▶ Partida reanudada.', 'success', 2200);
    }
    renderCtrl();
    renderStatus();
    pushState(true);
  }

  async function restartGameWithConfirm() {
    if (hasGameStarted() && S.g.phase !== 'finished') {
      const ok = await showConfirm(
        '¿Seguro que deseas reiniciar la partida desde la Ronda 1? Se reiniciarán los marcadores a 0.',
        'Reiniciar partida',
        'Sí, reiniciar'
      );
      if (!ok) return;
    }
    await initGame();
  }

  async function stopGameWithConfirm() {
    if (!hasGameStarted()) return;
    const ok = await showConfirm(
      '¿Detener la partida actual? El marcador se limpiará y la Pantalla Pública volverá a «Esperando iniciar juego».',
      'Detener partida',
      'Sí, detener'
    );
    if (!ok) return;
    resetToIdleState();
    toast('⏹ Partida detenida. Pantalla pública en espera.', 'info', 2600);
  }

  // ===== RENDER CONTROL =====
  function renderCtrl() {
    const g = S.g;
    const c = S.cfg;
    const q = getCurrentQuestion();
    const mult = getMult();

    $('cRound').textContent = `${getRoundNum()} / ${getTotalRounds()}${mult > 1 ? ' (x2)' : ''}`;
    $('cPoints').textContent = String(getRoundPot());
    $('cErrors').textContent = `${g.err || 0} / ${c.maxErr || 3}`;
    $('cPhase').textContent = g.paused ? '⏸ En pausa' : t(`phase_${g.phase || 'idle'}`, g.phase);
    $('cGameModeChip').textContent = c.gameMode === 'buzzer' ? '📱 Modo: Con Botonera' : '🎛️ Modo: Sin Botonera (Manual)';

    // Barra superior de ciclo de partida (Iniciar / Pausar / Reiniciar / Detener)
    const started = hasGameStarted();
    const isFinished = g.phase === 'finished';
    const isPaused = started && !!g.paused && !isFinished;
    const dot = $('ctrlStateDot');
    const stLbl = $('ctrlLifecycleStatus');
    if (dot && stLbl) {
      dot.className = 'ctrlLifecycleDot ' + (!started ? '' : (isFinished ? 'finished' : (isPaused ? 'paused' : 'running')));
      stLbl.textContent = !started
        ? 'Partida sin iniciar'
        : (isFinished ? 'Partida finalizada' : (isPaused ? 'Partida en pausa' : `Partida en curso · Ronda ${getRoundNum()} de ${getTotalRounds()}`));
    }
    if ($('btnCtrlStart')) {
      $('btnCtrlStart').style.display = (!started || isFinished) ? 'inline-flex' : 'none';
    }
    if ($('btnCtrlPause')) {
      $('btnCtrlPause').disabled = !started || isFinished;
      $('btnCtrlPause').textContent = isPaused ? '▶ Reanudar' : '⏸ Pausar';
      $('btnCtrlPause').className = 'btn btnSm ' + (isPaused ? 'bGreen' : 'bGold');
    }
    if ($('btnCtrlRestart')) $('btnCtrlRestart').disabled = !started;
    if ($('btnCtrlStop')) $('btnCtrlStop').disabled = !started;

    $('cMainT1name').textContent = (c.t1 || 'Equipo 1').toUpperCase();
    $('cMainT2name').textContent = (c.t2 || 'Equipo 2').toUpperCase();
    $('cMainT1score').textContent = String(g.s1 || 0);
    $('cMainT2score').textContent = String(g.s2 || 0);
    $('liveTeamCard1').style.borderColor = c.c1 || '#1e40af';
    $('liveTeamCard2').style.borderColor = c.c2 || '#991b1b';

    $('btnStartT1').textContent = `🎙️ Inicia ${c.t1}`;
    $('btnStartT2').textContent = `🎙️ Inicia ${c.t2}`;
    $('winnerOpt1').textContent = `Gana ${c.t1}`;
    $('winnerOpt2').textContent = `Gana ${c.t2}`;

    $('cQuestion').textContent = q
      ? q.q
      : 'Presiona «Iniciar / Reiniciar Juego» para cargar la primera ronda.';

    $('cRoundOwner').textContent = g.roundOwner ? getTeamName(g.roundOwner) : (g.phase === 'faceoff' ? 'En cara a cara' : '—');
    $('cActiveTeam').textContent = g.activeTeam ? getTeamName(g.activeTeam) : (g.phase === 'awarded' ? 'Ronda cerrada' : '—');
    $('cStealTeam').textContent = g.stealTeam ? getTeamName(g.stealTeam) : '—';

    // Guidance banner
    const help = $('cAutoHelp');
    help.className = 'turnHelpLine';
    if (!hasGameStarted()) {
      help.innerHTML = '▶ Presiona <b>Iniciar / Reiniciar Juego</b> para cargar las rondas en el tablero público.';
    } else if (g.phase === 'faceoff') {
      const f = g.faceoff || {};
      if (f.step === 2 && f.starterBestIndex !== null) {
        help.innerHTML = `🎙️ <b>Cara a cara (rebote):</b> ${esc(getTeamName(f.starter))} acertó #${f.starterBestIndex + 1}. Ahora <b>${esc(getTeamName(g.activeTeam))}</b> intenta superarla (toca una respuesta superior o presiona X si falla).`;
      } else {
        help.innerHTML = `🎙️ <b>Cara a cara:</b> responde <b>${esc(getTeamName(g.activeTeam))}</b>. Si saca la #1 toma el tablero; si falla (X), rebota al rival sin sumar tacha.`;
      }
    } else if (g.phase === 'steal') {
      help.classList.add('steal');
      help.innerHTML = `🔥 <b>MODO ROBO (3 tachas):</b> <b>${esc(getTeamName(g.stealTeam))}</b> da 1 respuesta. Si acierta, roba <b>${getRoundPot()} pts</b>; si falla (X), los puntos regresan a <b>${esc(getTeamName(g.roundOwner))}</b>.`;
    } else if (g.phase === 'awarded') {
      help.classList.add('awarded');
      const remCount = q ? q.a.length - (g.rev || []).length : 0;
      const awardTxt = g.lastAward && g.lastAward.team
        ? `<b>${esc(getTeamName(g.lastAward.team))}</b> ganó <b>${g.lastAward.pts} pts</b>.`
        : 'Ronda cerrada sin puntos.';
      help.innerHTML = `✅ ${awardTxt} ${remCount > 0 ? `Quedan <b>${remCount}</b> respuestas ocultas: tócalas para revelarlas al público <b>sin sumar puntos</b> y luego pulsa <b>Siguiente Pregunta</b>.` : 'Todas las respuestas ya están reveladas. Pulsa <b>Siguiente Pregunta</b>.'}`;
    } else if (g.phase === 'playing' && g.roundOwner) {
      help.innerHTML = `🎯 <b>Jugando ${esc(getTeamName(g.roundOwner))}:</b> toca las respuestas acertadas o presiona <b>❌ Agregar X</b> al fallar (${g.err}/${c.maxErr}).`;
    } else {
      help.innerHTML = c.gameMode === 'buzzer'
        ? '🔔 Esperando que un equipo presione su botonera (o usa los botones de inicio manual abajo como respaldo).'
        : '🎲 Elige quién inicia con <b>Lanzar volado 3D</b> o tocando <b>Inicia Equipo 1 / Equipo 2</b>.';
    }

    // Contextual buttons
    $('btnConfirmFaceoff').style.display = g.phase === 'faceoff' ? 'inline-flex' : 'none';
    $('btnPassBoard').style.display = (g.phase === 'playing' && g.roundOwner && g.err === 0) ? 'inline-flex' : 'none';
    $('btnToggleSteal').style.background = g.phase === 'steal' ? '#dc2626' : '';

    const remUnrevealed = q ? q.a.filter((_, idx) => !(g.rev || []).includes(idx)).length : 0;
    $('btnRevealAllPost').style.display = (g.phase === 'awarded' && remUnrevealed > 0) ? 'inline-flex' : 'none';
    $('cAnswersHint').textContent = g.phase === 'awarded'
      ? '👁 Ronda cerrada: toca las respuestas faltantes para revelarlas al público SIN sumar puntos.'
      : 'Toca una respuesta para revelarla en la pantalla pública.';

    // Answers list
    const aEl = $('cAnswers');
    if (!q) {
      aEl.innerHTML = '<div class="ctrlAnsRow shown" style="justify-content:center;color:#94a3b8">Sin pregunta activa</div>';
    } else {
      const revSet = new Set(g.rev || []);
      const postSet = new Set(g.revPostRound || []);
      const isPostMode = g.phase === 'awarded';
      const isFinished = g.phase === 'finished';

      aEl.innerHTML = q.a.map((ans, idx) => {
        const isRev = revSet.has(idx);
        const isPostRev = postSet.has(idx);
        let cls = 'ctrlAnsRow';
        if (isRev) cls += ' shown';
        else if (isPostMode) cls += ' postRoundClickable';

        let badge = '';
        if (isRev && isPostRev) badge = `<span class="ctrlAnsBadge nopoints">${esc(t('revealedNoPts'))}</span>`;
        else if (isRev) badge = `<span class="ctrlAnsBadge ok">${esc(t('revealed'))}</span>`;
        else if (isPostMode) badge = `<span class="ctrlAnsBadge hint">${esc(t('clickToRevealNoPts'))}</span>`;

        return `
          <div class="${cls}" data-reveal-idx="${idx}" ${isRev || isFinished ? '' : 'role="button" tabindex="0"'}>
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
              <span style="color:#86e2ff;font-weight:800;min-width:22px">${idx + 1}.</span>
              <span style="font-size:15px;font-weight:700;color:${isRev ? '#86efac' : '#f8fafc'}">${esc(ans.t)}</span>
              ${badge}
            </div>
            <span style="font-family:var(--font-display);font-size:20px;color:var(--gold)">${ans.v}</span>
          </div>`;
      }).join('');
    }

    // Winner status
    const ws = $('winnerStatus');
    if (ws) {
      ws.innerHTML = g.phase === 'finished' && g.winner
        ? `🏁 Ganador declarado: <b style="color:var(--gold)">${esc(g.winner)}</b>.`
        : 'Usa este botón para cerrar el evento y mostrar la pantalla de victoria.';
    }
  }

  // ===== RENDER STATUS & QUESTION BANK =====
  function renderStatus() {
    const el = $('statusPanel');
    if (!el) return;
    const q = getCurrentQuestion();
    el.innerHTML = `
      <div>📋 <b>Banco:</b> <span style="color:var(--gold)">${S.qs.length} preguntas</span></div>
      <div>🎯 <b>Ronda:</b> <span style="color:var(--gold)">${getRoundNum()} / ${getTotalRounds()}</span></div>
      <div>🏆 <b>${esc(S.cfg.t1)}:</b> <span style="color:#93c5fd">${S.g.s1 || 0}</span></div>
      <div>🏆 <b>${esc(S.cfg.t2)}:</b> <span style="color:#fca5a5">${S.g.s2 || 0}</span></div>
      <div>❌ <b>Tachas:</b> <span style="color:#f87171">${S.g.err || 0} / ${S.cfg.maxErr || 3}</span></div>
      <div>💰 <b>Banco actual:</b> <span style="color:var(--gold)">${getRoundPot()}</span></div>
      <div>📊 <b>Fase:</b> <span style="color:#4ade80">${esc(t('phase_' + (S.g.phase || 'idle')))}</span></div>
      <div>❓ <b>Pregunta:</b> ${esc(q ? q.q : 'Sin iniciar')}</div>`;
  }

  function addAnsField(txt = '', val = '') {
    const wrap = $('ansFields');
    if (!wrap) return;
    if (wrap.childElementCount >= 8) { toast('Máximo 8 respuestas por pregunta.', 'warning'); return; }
    const row = document.createElement('div');
    row.style.cssText = 'display:grid;grid-template-columns:28px 1fr 90px auto;gap:8px;align-items:center';
    row.innerHTML = `
      <span class="ansNum" style="color:#86e2ff;font-weight:800">${wrap.childElementCount + 1}.</span>
      <input class="ifield ansTxt" placeholder="Respuesta" value="${esc(txt)}">
      <input class="ifield ansVal" type="number" min="0" placeholder="Pts" value="${esc(val)}">
      <button type="button" class="btn bRed btnSm" title="Quitar">✕</button>`;
    row.querySelector('button').onclick = () => {
      row.remove();
      Array.from(wrap.querySelectorAll('.ansNum')).forEach((s, i) => { s.textContent = `${i + 1}.`; });
    };
    wrap.appendChild(row);
  }

  function clearQForm() {
    $('inQ').value = '';
    $('ansFields').innerHTML = '';
    for (let i = 0; i < 5; i++) addAnsField();
  }

  function saveNewQuestion() {
    const qText = ($('inQ').value || '').trim();
    if (!qText) { toast('Escribe el texto de la pregunta.', 'warning'); return; }
    const rows = Array.from($('ansFields').children);
    const answers = [];
    rows.forEach((r) => {
      const tVal = (r.querySelector('.ansTxt').value || '').trim();
      const vVal = parseInt(r.querySelector('.ansVal').value, 10) || 0;
      if (tVal) answers.push({ t: tVal, v: vVal });
    });
    if (!answers.length) { toast('Agrega al menos una respuesta.', 'warning'); return; }
    answers.sort((a, b) => b.v - a.v);
    S.qs.push({ id: Date.now() + Math.floor(Math.random() * 1000), q: qText, a: answers });
    S.pendingOrder = null;
    clearQForm();
    renderQList();
    renderStatus();
    pushState(true);
    toast('Pregunta agregada al banco.', 'success');
  }

  function renderQList() {
    const listEl = $('qList');
    const pagEl = $('qPagination');
    $('qTotalBadge').textContent = String(S.qs.length);
    if (!listEl) return;

    const term = qSearchTerm.trim().toLowerCase();
    const filtered = S.qs
      .map((q, idx) => ({ q, idx }))
      .filter(({ q }) => !term || q.q.toLowerCase().includes(term) || q.a.some((a) => a.t.toLowerCase().includes(term)));

    const totalPages = Math.max(1, Math.ceil(filtered.length / qPageSize));
    qPage = Math.max(1, Math.min(qPage, totalPages));
    const slice = filtered.slice((qPage - 1) * qPageSize, qPage * qPageSize);

    pagEl.innerHTML = filtered.length
      ? `<span class="configHelp" style="margin:0">Mostrando ${(qPage - 1) * qPageSize + 1}–${Math.min(qPage * qPageSize, filtered.length)} de ${filtered.length}</span>
         <div style="display:flex;gap:6px">
           <button type="button" class="btn bGray btnSm" id="qPrevBtn" ${qPage <= 1 ? 'disabled' : ''}>◀ Anterior</button>
           <span style="padding:6px 10px;font-size:13px;font-weight:700">Pág ${qPage} / ${totalPages}</span>
           <button type="button" class="btn bGray btnSm" id="qNextBtn" ${qPage >= totalPages ? 'disabled' : ''}>Siguiente ▶</button>
         </div>`
      : '';
    if ($('qPrevBtn')) $('qPrevBtn').onclick = () => { qPage--; renderQList(); };
    if ($('qNextBtn')) $('qNextBtn').onclick = () => { qPage++; renderQList(); };

    if (!slice.length) {
      listEl.innerHTML = '<div class="configHelp" style="text-align:center;padding:20px">No hay preguntas que coincidan.</div>';
      return;
    }

    listEl.innerHTML = slice.map(({ q, idx }) => `
      <div class="qItem">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:8px">
          <div style="font-weight:700;font-size:15px;color:#fff">${idx + 1}. ${esc(q.q)}</div>
          <div style="display:flex;gap:6px;flex-shrink:0">
            <button type="button" class="btn bBlue btnSm" data-edit-q="${q.id}">✏️ Editar</button>
            <button type="button" class="btn bRed btnSm" data-del-q="${q.id}">🗑</button>
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px">
          ${q.a.map((a, j) => `<span class="qChip">${j + 1}. ${esc(a.t)} — <b style="color:var(--gold)">${a.v}</b></span>`).join('')}
        </div>
      </div>`).join('');
  }

  async function editQuestion(id) {
    const idx = S.qs.findIndex((q) => String(q.id) === String(id));
    if (idx < 0) return;
    const q = S.qs[idx];
    let rowsHtml = '';
    for (let i = 0; i < 8; i++) {
      const a = (q.a && q.a[i]) || { t: '', v: '' };
      rowsHtml += `
        <div class="qEditorRow">
          <b style="color:#86e2ff">${i + 1}.</b>
          <input class="ifield" id="edAns_${i}" value="${esc(a.t)}" placeholder="Respuesta ${i + 1}">
          <input class="ifield" id="edPts_${i}" type="number" min="0" value="${esc(a.v)}" placeholder="Pts">
        </div>`;
    }
    const res = await modal({
      title: `Editar pregunta #${idx + 1}`,
      boxClass: 'questionEditorModal',
      html: `
        <label class="lbl">Pregunta</label>
        <input class="ifield" id="edQText" value="${esc(q.q)}">
        <div class="qEditorGrid">${rowsHtml}</div>`,
      showCancel: true,
      confirmText: 'Guardar cambios',
      confirmClass: 'bGreen',
      onConfirm: (errEl) => {
        const qt = ($('edQText').value || '').trim();
        if (!qt) { errEl.textContent = 'La pregunta no puede estar vacía.'; return false; }
        const ans = [];
        for (let i = 0; i < 8; i++) {
          const tVal = ($('edAns_' + i).value || '').trim();
          const vVal = parseInt($('edPts_' + i).value, 10) || 0;
          if (tVal) ans.push({ t: tVal, v: vVal });
        }
        if (!ans.length) { errEl.textContent = 'Agrega al menos una respuesta.'; return false; }
        ans.sort((a, b) => b.v - a.v);
        return { q: qt, a: ans };
      }
    });
    if (!res.isConfirmed || !res.value) return;
    S.qs[idx].q = res.value.q;
    S.qs[idx].a = res.value.a;
    renderQList();
    renderCtrl();
    pushState(true);
    toast('Pregunta actualizada.', 'success');
  }

  // ===== EXCEL / CSV IMPORT & EXPORT =====
  function parseCsvSimple(text) {
    const rows = []; let row = []; let cell = ''; let inQ = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]; const next = text[i + 1];
      if (ch === '"') { if (inQ && next === '"') { cell += '"'; i++; } else inQ = !inQ; }
      else if (ch === ',' && !inQ) { row.push(cell); cell = ''; }
      else if ((ch === '\n' || ch === '\r') && !inQ) { if (ch === '\r' && next === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    row.push(cell); rows.push(row);
    return rows;
  }

  function parseQuestionRows(rows) {
    rows = (rows || []).filter((r) => r && r.some((c) => String(c || '').trim() !== ''));
    if (rows.length < 2) return [];
    const imported = [];
    for (let r = 1; r < rows.length; r++) {
      const line = rows[r] || [];
      const q = String(line[0] || '').trim();
      if (!q) continue;
      const ans = [];
      for (let n = 0; n < 8; n++) {
        const tVal = String(line[1 + n * 2] || '').trim();
        const vVal = parseInt(String(line[2 + n * 2] || '0').replace(/[^0-9-]/g, ''), 10) || 0;
        if (tVal) ans.push({ t: tVal, v: vVal });
      }
      ans.sort((a, b) => b.v - a.v);
      if (ans.length) imported.push({ id: Date.now() + r + Math.floor(Math.random() * 9999), q, a: ans });
    }
    return imported;
  }

  async function handleImportFile(evt) {
    const file = evt.target.files && evt.target.files[0];
    if (!file) return;
    const status = $('excelImportStatus');
    try {
      let rows = [];
      if (file.name.toLowerCase().endsWith('.csv')) {
        rows = parseCsvSimple(await file.text());
      } else {
        rows = await window.readOfflineXlsx(await file.arrayBuffer());
      }
      const imported = parseQuestionRows(rows);
      if (!imported.length) throw new Error('No se encontraron preguntas válidas en el archivo.');
      if ($('excelMode').value === 'replace') S.qs = imported;
      else S.qs = S.qs.concat(imported);
      S.pendingOrder = null;
      renderQList();
      renderStatus();
      pushState(true);
      status.textContent = `✅ Se importaron ${imported.length} preguntas desde ${file.name}.`;
      toast(`Importadas ${imported.length} preguntas.`, 'success');
    } catch (err) {
      status.textContent = `❌ Error: ${err.message}`;
      showAlert(err.message, 'Error al importar');
    } finally {
      evt.target.value = '';
    }
  }

  function exportCsv(onlyTemplate = false) {
    const header = ['Pregunta'];
    for (let i = 1; i <= 8; i++) header.push(`Respuesta ${i}`, `Puntos ${i}`);
    const list = onlyTemplate
      ? [{ q: 'Menciona un personaje bíblico que inspire fe', a: [{ t: 'Moisés', v: 35 }, { t: 'José', v: 25 }, { t: 'Daniel', v: 20 }, { t: 'Ester', v: 12 }, { t: 'David', v: 8 }] }]
      : S.qs;
    const rows = [header].concat(
      list.map((q) => {
        const r = [q.q];
        for (let i = 0; i < 8; i++) {
          const a = (q.a && q.a[i]) || { t: '', v: '' };
          r.push(a.t || '', a.t ? a.v : '');
        }
        return r;
      })
    );
    const csv = rows.map((row) => row.map((c) => {
      const s = String(c == null ? '' : c);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    }).join(',')).join('\n');
    const blob = new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = onlyTemplate ? 'plantilla_100_adventistas.csv' : 'preguntas_100_adventistas.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ===== CONFIG UI =====
  function loadCfgUI() {
    const c = S.cfg;
    $('cfT1').value = c.t1 || 'Equipo 1';
    $('cfT2').value = c.t2 || 'Equipo 2';
    $('cfC1').value = c.c1 || '#1e40af';
    $('cfC2').value = c.c2 || '#991b1b';
    $('cfMaxErr').value = c.maxErr || 3;
    $('cfRounds').value = c.rounds || 10;
    $('cfDouble').value = c.dbl || 0;
    $('cfRandom').checked = c.randomize !== false;
    $('cfFaceoffRebuttal').checked = c.faceoffRebuttal !== false;
    $('cfAutoNextDelay').value = String(c.autoNextDelay || 0);
    $('cfRevealAnim').value = c.revealAnim || 'classic';
    $('cfRevealSpeed').value = String(c.revealSpeed || 1.4);
    $('revealSpeedLabel').textContent = `${Number(c.revealSpeed || 1.4).toFixed(1)} s`;
    $('cfSoundOn').checked = c.soundOn !== false;
    $('cfVol').value = String(c.vol != null ? c.vol : 0.85);
    $('volLabel').textContent = `${Math.round((c.vol != null ? c.vol : 0.85) * 100)}%`;
    $('cfBgMusicOn').checked = !!(c.bgMusic && c.bgMusic.enabled);
    $('cfBgVol').value = String((c.bgMusic && c.bgMusic.vol != null) ? c.bgMusic.vol : 0.35);
    $('bgVolLabel').textContent = `${Math.round(((c.bgMusic && c.bgMusic.vol != null) ? c.bgMusic.vol : 0.35) * 100)}%`;
    $('bgMusicStatus').textContent = (c.bgMusic && c.bgMusic.hasFile)
      ? `🎵 Cargada: ${c.bgMusic.name}`
      : 'Sin música cargada.';

    $('cfLang').value = c.lang === 'en' ? 'en' : 'es';
    $('langBtn').textContent = c.lang === 'en' ? 'ES' : 'EN';
    $('langStatus').textContent = t('langBadge');

    const b = c.brand || {};
    $('cfBrandShort').value = b.short || '100AD';
    $('cfBrandTitle').value = b.title || '100 Adventistas Dijeron';
    $('cfBrandKicker').value = b.kicker || 'Ministerio Joven Adventista';
    $('cfBrandSubtitle').value = b.subtitle || 'Dinámico · juvenil · estilo JA';
    const preview = $('brandLogoPreview');
    if (preview) {
      preview.src = b.logo || '/assets/logo-ja.png';
      preview.style.display = b.logo === '' ? 'none' : 'block';
    }

    $('buzzerFairMode').value = c.buzzerTieMode || 'random';
    $('buzzerTieMs').value = String(c.buzzerTieMs != null ? c.buzzerTieMs : 120);
    updateModeButtonsUI();
    populateIpSelector();
  }

  function updateModeButtonsUI() {
    const isBuzzer = S.cfg.gameMode === 'buzzer';
    $('cfgModeBuzzerBtn').classList.toggle('active', isBuzzer);
    $('cfgModeManualBtn').classList.toggle('active', !isBuzzer);
    $('cfgGameModeStatus').textContent = isBuzzer
      ? 'Modo activo: 📱 Con botonera Wi-Fi (celulares).'
      : 'Modo activo: 🎛️ Sin botonera (control manual / volado 3D).';
  }

  function readCfgFromUI(showSavedToast = true) {
    S.cfg.t1 = ($('cfT1').value || 'Equipo 1').trim();
    S.cfg.t2 = ($('cfT2').value || 'Equipo 2').trim();
    S.cfg.c1 = $('cfC1').value || '#1e40af';
    S.cfg.c2 = $('cfC2').value || '#991b1b';
    S.cfg.maxErr = Math.max(1, Math.min(5, parseInt($('cfMaxErr').value, 10) || 3));
    S.cfg.rounds = Math.max(1, Math.min(500, parseInt($('cfRounds').value, 10) || 10));
    S.cfg.dbl = Math.max(0, parseInt($('cfDouble').value, 10) || 0);
    S.cfg.randomize = !!$('cfRandom').checked;
    S.cfg.faceoffRebuttal = !!$('cfFaceoffRebuttal').checked;
    S.cfg.autoNextDelay = parseInt($('cfAutoNextDelay').value, 10) || 0;
    S.cfg.revealAnim = $('cfRevealAnim').value || 'classic';
    S.cfg.revealSpeed = parseFloat($('cfRevealSpeed').value) || 1.4;
    S.cfg.soundOn = !!$('cfSoundOn').checked;
    S.cfg.vol = parseFloat($('cfVol').value) || 0.85;
    S.cfg.bgMusic.enabled = !!$('cfBgMusicOn').checked;
    S.cfg.bgMusic.vol = parseFloat($('cfBgVol').value) || 0.35;
    S.cfg.lang = $('cfLang').value === 'en' ? 'en' : 'es';
    S.cfg.preferredIp = $('cfPreferredIp').value || '';
    S.cfg.buzzerTieMode = $('buzzerFairMode').value === 'first' ? 'first' : 'random';
    const rawTieMs = parseInt($('buzzerTieMs').value, 10);
    S.cfg.buzzerTieMs = Number.isFinite(rawTieMs) ? Math.max(0, Math.min(500, rawTieMs)) : 120;

    S.cfg.brand = {
      ...S.cfg.brand,
      short: ($('cfBrandShort').value || '100AD').trim(),
      title: ($('cfBrandTitle').value || '100 Adventistas Dijeron').trim(),
      kicker: ($('cfBrandKicker').value || 'Ministerio Joven Adventista').trim(),
      subtitle: ($('cfBrandSubtitle').value || '').trim()
    };

    setLang(S.cfg.lang);
    AppAudio.updateConfig(S.cfg);
    applyBrandingUI();
    applyDomI18n();
    $('langBtn').textContent = S.cfg.lang === 'en' ? 'ES' : 'EN';
    $('langStatus').textContent = t('langBadge');
    renderCtrl();
    renderStatus();
    pushState(true);
    fetchServerInfo();
    if (showSavedToast) toast('Configuración guardada y sincronizada.', 'success');
  }

  function applyBrandingUI() {
    const b = S.cfg.brand || {};
    $('navBrandShort').textContent = b.short || '100AD';
    $('dashBrandTitle').textContent = `Dashboard — ${b.title || '100 Adventistas Dijeron'}`;
    document.title = `${b.title || '100 Adventistas Dijeron'} — Panel de Control`;
    const logo = $('navBrandLogo');
    if (logo) {
      if (b.logo) { logo.src = b.logo; logo.style.display = 'block'; }
      else logo.style.display = 'none';
    }
  }

  // ===== CUSTOM AUDIO (SERVER-BACKED) =====
  function renderCustomAudioUI() {
    const grid = $('customAudioGrid');
    if (!grid) return;
    const custom = S.cfg.customAudio || {};
    grid.innerHTML = AUDIO_SLOTS.map((slot) => {
      const file = custom[slot.key];
      const title = getLang() === 'en' ? slot.en : slot.es;
      return `
        <div class="audioSlotCard">
          <div class="audioSlotHead">
            <span class="audioSlotName">${esc(title)}</span>
            <span class="audioSlotBadge ${file ? 'custom' : ''}">${file ? 'Personalizado' : 'Base'}</span>
          </div>
          <div class="audioSlotFile">${file ? esc(file) : 'Sonido incluido de fábrica'}</div>
          <div class="audioSlotBtns">
            <button type="button" class="btn bGold btnSm" data-audio-test="${slot.key}">▶ Probar</button>
            <button type="button" class="btn bBlue btnSm" data-audio-up="${slot.key}">📁 Subir</button>
            ${file ? `<button type="button" class="btn bRed btnSm" data-audio-del="${slot.key}">Quitar</button>` : ''}
          </div>
        </div>`;
    }).join('');
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(new Error('No se pudo leer el archivo.'));
      r.readAsDataURL(file);
    });
  }

  async function uploadAudioSlot(slot, file) {
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error('El audio supera 20 MB.');
      const dataUrl = await fileToDataUrl(file);
      const res = await fetch(`/api/audio/${encodeURIComponent(slot)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-controller-token': ctrlToken },
        body: JSON.stringify({ name: file.name, data: dataUrl })
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Error subiendo audio.');
      if (slot === 'bg_music') {
        S.cfg.bgMusic.hasFile = true;
        S.cfg.bgMusic.name = file.name;
      } else {
        S.cfg.customAudio[slot] = file.name;
      }
      AppAudio.updateConfig(S.cfg);
      AppAudio.bustCache();
      loadCfgUI();
      renderCustomAudioUI();
      toast(`Audio cargado: ${file.name}`, 'success');
    } catch (err) {
      showAlert(err.message, 'Error de audio');
    }
  }

  async function deleteAudioSlot(slot) {
    try {
      await fetch(`/api/audio/${encodeURIComponent(slot)}`, {
        method: 'DELETE',
        headers: { 'x-controller-token': ctrlToken }
      });
      if (slot === 'bg_music') {
        AppAudio.stopBgMusic();
        S.cfg.bgMusic.hasFile = false;
        S.cfg.bgMusic.enabled = false;
        S.cfg.bgMusic.name = '';
      } else {
        delete S.cfg.customAudio[slot];
      }
      AppAudio.updateConfig(S.cfg);
      AppAudio.bustCache();
      loadCfgUI();
      renderCustomAudioUI();
      toast('Audio restaurado al sonido base.', 'info');
    } catch (_) {}
  }

  // ===== NETWORK & QR =====
  function populateIpSelector() {
    const sel = $('cfPreferredIp');
    if (!sel) return;
    const prev = S.cfg.preferredIp || '';
    const ifaces = netInfo.interfaces || [];
    sel.innerHTML = '<option value="">Automática (prioriza Wi-Fi real)</option>' +
      ifaces.map((x) => `<option value="${esc(x.address)}">${esc(x.address)} — ${esc(x.name)}${x.isVirtual ? ' (virtual)' : ''}</option>`).join('');
    sel.value = prev;
  }

  function renderQrSection() {
    const base = netInfo.preferred || location.origin;
    const infoEl = $('buzzerLinksInfo');
    if (infoEl) {
      infoEl.innerHTML = `Red local activa: <b style="color:var(--gold)">${esc(base)}</b> · PIN Tableta: <b style="color:#86efac">${esc(serverPin || '------')}</b>`;
    }
    if (base === lastQrBase && $('buzzerQrGrid').childElementCount > 0) return;
    lastQrBase = base;

    const u1 = `${base}/equipo1`;
    const u2 = `${base}/equipo2`;
    const uPub = `${base}/publico`;

    $('buzzerQrGrid').innerHTML = `
      <div class="qrCard">
        <b style="color:#93c5fd">${esc(S.cfg.t1)} (Botonera 1)</b>
        <img src="/qr?url=${encodeURIComponent(u1)}" alt="QR Equipo 1">
        <div class="qrUrl">${esc(u1)}</div>
      </div>
      <div class="qrCard">
        <b style="color:#fca5a5">${esc(S.cfg.t2)} (Botonera 2)</b>
        <img src="/qr?url=${encodeURIComponent(u2)}" alt="QR Equipo 2">
        <div class="qrUrl">${esc(u2)}</div>
      </div>
      <div class="qrCard">
        <b style="color:var(--gold)">Pantalla Pública (Proyector Wi-Fi)</b>
        <img src="/qr?url=${encodeURIComponent(uPub)}" alt="QR Pantalla Pública">
        <div class="qrUrl">${esc(uPub)}</div>
      </div>`;
  }

  function renderBuzzerStatus() {
    const online1 = !!buzzerDevices.team1Online;
    const online2 = !!buzzerDevices.team2Online;
    const connected = !!(socket && socket.connected);

    const pairs = [
      ['side', online1, online2],
      ['main', online1, online2]
    ];
    pairs.forEach(([prefix, o1, o2]) => {
      $(`${prefix}Dev1`).classList.toggle('online', o1);
      $(`${prefix}Dot1`).classList.toggle('online', o1);
      $(`${prefix}DevName1`).textContent = S.cfg.t1;
      $(`${prefix}DevState1`).textContent = o1 ? 'En línea' : 'Sin conectar';

      $(`${prefix}Dev2`).classList.toggle('online', o2);
      $(`${prefix}Dot2`).classList.toggle('online', o2);
      $(`${prefix}DevName2`).textContent = S.cfg.t2;
      $(`${prefix}DevState2`).textContent = o2 ? 'En línea' : 'Sin conectar';
    });

    const msg = !connected
      ? 'Servidor desconectado.'
      : (S.cfg.gameMode === 'manual'
          ? 'Modo sin botonera activo (los celulares quedan en pausa).'
          : (online1 && online2
              ? '✅ Ambos celulares están en línea. Botonera lista.'
              : 'Esperando que ambos equipos escaneen su QR en la misma red Wi-Fi.'));

    $('sideBuzzerNote').textContent = msg;
    $('buzzerConnBanner').textContent = msg;
  }

  // ===== OPEN PUBLIC SCREEN (ELECTRON NATIVE OR BROWSER POPUP) =====
  function openPublicScreen() {
    if (window.electronAPI && typeof window.electronAPI.openPublicWindow === 'function') {
      window.electronAPI.openPublicWindow();
      toast('Pantalla Pública abierta en ventana dedicada.', 'success');
      return;
    }
    const w = window.open('/publico', '100AD_PUBLIC_SCREEN', 'width=1280,height=760');
    if (!w) showAlert('Permite ventanas emergentes o abre /publico en otra pestaña.', 'Pantalla Pública');
  }

  // ===== BACKUP EXPORT / IMPORT =====
  async function exportFullBackup() {
    try {
      const res = await fetch('/api/backup/export', { headers: { 'x-controller-token': ctrlToken }, cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo exportar el respaldo.');
      const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `100-adventistas-respaldo-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1200);
      toast(`Respaldo descargado (${(data.audios || []).length} audios incluidos).`, 'success');
    } catch (err) {
      showAlert(err.message, 'Error de respaldo');
    }
  }

  async function importFullBackup(file) {
    if (!file) return;
    try {
      const ok = await showConfirm('Se reemplazarán las preguntas, configuración y audios personalizados. ¿Continuar?', 'Restaurar respaldo');
      if (!ok) return;
      const payload = JSON.parse(await file.text());
      const res = await fetch('/api/backup/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-controller-token': ctrlToken },
        body: JSON.stringify(payload)
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Error al restaurar respaldo.');
      AppAudio.bustCache();
      toast('Respaldo restaurado correctamente.', 'success', 3000);
    } catch (err) {
      showAlert(err.message, 'Error al restaurar');
    }
  }

  // ===== WIRE ALL EVENTS =====
  function bindEvents() {
    // Nav
    $('nDash').onclick = () => goView('Dash');
    $('nCtrl').onclick = () => goView('Ctrl');
    $('btnGoCtrlQuick').onclick = () => goView('Ctrl');
    $('btnOpenPublic').onclick = openPublicScreen;
    $('btnQuickStart').onclick = initGame;
    $('btnInitGame').onclick = initGame;

    $('soundBtn').onclick = () => {
      AppAudio.unlock();
      $('soundBtn').classList.add('soundActive');
      $('soundBtn').textContent = t('navSoundOn');
      toast('Audio activado.', 'success');
    };

    const switchLanguage = (l) => {
      $('cfLang').value = l;
      readCfgFromUI(false);
      toast(l === 'en' ? 'Language switched to English' : 'Idioma cambiado a Español', 'info');
    };
    $('langBtn').onclick = () => switchLanguage(S.cfg.lang === 'en' ? 'es' : 'en');
    $('btnLangEs').onclick = () => switchLanguage('es');
    $('btnLangEn').onclick = () => switchLanguage('en');
    $('cfLang').onchange = (e) => switchLanguage(e.target.value);

    // Dashboard tabs
    document.querySelectorAll('.tabBtn').forEach((b) => {
      b.onclick = () => showDashTab(b.dataset.tab);
    });

    // Config sub-tabs
    document.querySelectorAll('#configSubNav .configSubTabBtn').forEach((b) => {
      b.onclick = () => showConfigPane(b.dataset.cfgPane);
    });

    // Ctrl sub-tabs
    document.querySelectorAll('.ctrlSubBtn').forEach((b) => {
      b.onclick = () => showCtrlPane(b.dataset.ctrlPane);
    });

    // Questions
    $('btnAddAnsField').onclick = () => addAnsField();
    $('btnSaveQ').onclick = saveNewQuestion;
    $('btnClearQForm').onclick = clearQForm;
    $('excelFile').onchange = handleImportFile;
    $('btnDownloadCsv').onclick = () => exportCsv(true);
    $('btnClearExcel').onclick = () => { $('excelFile').value = ''; };
    $('btnExportCsv').onclick = () => exportCsv(false);
    $('qSearch').oninput = (e) => { qSearchTerm = e.target.value || ''; qPage = 1; renderQList(); };

    $('btnLoadExamples').onclick = () => {
      const ex = [
        { id: Date.now() + 1, q: 'Algo que llevas a un campamento JA', a: [{ t: 'Biblia', v: 30 }, { t: 'Linterna', v: 25 }, { t: 'Sleeping', v: 20 }, { t: 'Agua', v: 15 }, { t: 'Repelente', v: 10 }] },
        { id: Date.now() + 2, q: 'Algo que no puede faltar en Escuela Sabática', a: [{ t: 'Biblia', v: 40 }, { t: 'Lección', v: 30 }, { t: 'Oración', v: 15 }, { t: 'Participación', v: 10 }, { t: 'Himnos', v: 5 }] }
      ];
      S.qs = S.qs.concat(ex);
      renderQList(); renderStatus(); pushState(true);
      toast('Ejemplos agregados al banco.', 'success');
    };

    $('btnDeleteAllQ').onclick = async () => {
      if (!(await showConfirm('¿Seguro que deseas borrar TODAS las preguntas del banco?', 'Borrar banco'))) return;
      S.qs = [];
      S.pendingOrder = null;
      renderQList(); renderStatus(); pushState(true);
      toast('Banco de preguntas vaciado.', 'info');
    };

    $('qList').addEventListener('click', async (e) => {
      const editBtn = e.target.closest('[data-edit-q]');
      if (editBtn) { editQuestion(editBtn.dataset.editQ); return; }
      const delBtn = e.target.closest('[data-del-q]');
      if (delBtn) {
        if (!(await showConfirm('¿Eliminar esta pregunta?', 'Eliminar'))) return;
        S.qs = S.qs.filter((q) => String(q.id) !== String(delBtn.dataset.delQ));
        renderQList(); renderStatus(); pushState(true);
        toast('Pregunta eliminada.', 'info');
      }
    });

    // Config save / mode / animations
    $('btnSaveCfg').onclick = () => readCfgFromUI(true);
    $('btnRestoreCfg').onclick = () => { loadCfgUI(); toast('Valores restaurados.', 'info'); };
    $('cfgModeBuzzerBtn').onclick = () => { S.cfg.gameMode = 'buzzer'; updateModeButtonsUI(); pushState(true); renderCtrl(); renderBuzzerStatus(); };
    $('cfgModeManualBtn').onclick = () => { S.cfg.gameMode = 'manual'; updateModeButtonsUI(); pushState(true); renderCtrl(); renderBuzzerStatus(); };

    const previewAnim = () => {
      const anim = $('cfRevealAnim').value;
      const speed = parseFloat($('cfRevealSpeed').value) || 1.4;
      $('revealSpeedLabel').textContent = `${speed.toFixed(1)} s`;
      S.cfg.revealAnim = anim;
      S.cfg.revealSpeed = speed;
      BoardRenderer.animateRow($('revealPreviewRow'), anim, speed);
      pushState(false);
    };
    $('cfRevealAnim').onchange = previewAnim;
    $('cfRevealSpeed').oninput = previewAnim;
    $('btnPreviewLocal').onclick = previewAnim;
    $('btnPreviewPublic').onclick = () => {
      previewAnim();
      emitFx({ type: 'testRevealAnim', revealAnim: S.cfg.revealAnim, revealSpeed: S.cfg.revealSpeed });
      toast('Preview enviada a la Pantalla Pública.', 'success');
    };

    // Audio controls (CON BOTÓN PROBAR MÚSICA FUNCIONAL)
    $('cfVol').oninput = (e) => {
      const v = parseFloat(e.target.value) || 0.85;
      $('volLabel').textContent = `${Math.round(v * 100)}%`;
      S.cfg.vol = v;
      AppAudio.updateConfig(S.cfg);
      pushState(false);
    };
    $('cfBgVol').oninput = (e) => {
      const v = parseFloat(e.target.value) || 0.35;
      $('bgVolLabel').textContent = `${Math.round(v * 100)}%`;
      S.cfg.bgMusic.vol = v;
      AppAudio.updateConfig(S.cfg);
      pushState(false);
    };
    $('btnUploadBg').onclick = () => $('bgMusicFile').click();
    $('bgMusicFile').onchange = (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) uploadAudioSlot('bg_music', f);
      e.target.value = '';
    };
    $('btnTestBg').onclick = () => {
      AppAudio.unlock();
      if (!S.cfg.bgMusic || !S.cfg.bgMusic.hasFile) {
        toast('Primero carga un archivo de música de fondo.', 'warning');
        return;
      }
      AppAudio.startBgMusic(true);
      toast('🎵 Reproduciendo vista previa de música de fondo.', 'success');
    };
    $('btnStopBg').onclick = () => {
      AppAudio.stopBgMusic();
      toast('Música detenida.', 'info');
    };
    $('btnClearBg').onclick = () => deleteAudioSlot('bg_music');

    // Custom audio slots delegation
    const hiddenSlotInput = document.createElement('input');
    hiddenSlotInput.type = 'file';
    hiddenSlotInput.accept = 'audio/*';
    hiddenSlotInput.style.display = 'none';
    document.body.appendChild(hiddenSlotInput);
    let pendingSlot = '';
    hiddenSlotInput.onchange = (e) => {
      const f = e.target.files && e.target.files[0];
      if (f && pendingSlot) uploadAudioSlot(pendingSlot, f);
      e.target.value = '';
    };

    $('customAudioGrid').addEventListener('click', (e) => {
      const testBtn = e.target.closest('[data-audio-test]');
      if (testBtn) { AppAudio.unlock(); AppAudio.playSfx(testBtn.dataset.audioTest, true); return; }
      const upBtn = e.target.closest('[data-audio-up]');
      if (upBtn) { pendingSlot = upBtn.dataset.audioUp; hiddenSlotInput.click(); return; }
      const delBtn = e.target.closest('[data-audio-del]');
      if (delBtn) { deleteAudioSlot(delBtn.dataset.audioDel); }
    });

    // Brand logo
    $('btnUploadLogo').onclick = () => $('cfBrandLogoFile').click();
    $('cfBrandLogoFile').onchange = async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      if (f.size > 2 * 1024 * 1024) { showAlert('El logo supera 2 MB.', 'Logo muy grande'); return; }
      S.cfg.brand.logo = await fileToDataUrl(f);
      loadCfgUI();
      applyBrandingUI();
      pushState(true);
      toast('Logo actualizado.', 'success');
      e.target.value = '';
    };
    $('btnClearLogo').onclick = () => { S.cfg.brand.logo = ''; loadCfgUI(); applyBrandingUI(); pushState(true); };
    $('btnRestoreBrand').onclick = () => {
      S.cfg.brand = { short: '100AD', title: '100 Adventistas Dijeron', kicker: 'Ministerio Joven Adventista', subtitle: 'Dinámico · juvenil · estilo JA', logo: '/assets/logo-ja.png' };
      loadCfgUI(); applyBrandingUI(); pushState(true);
      toast('Marca JA restaurada.', 'success');
    };

    // Backup & IP
    $('btnExportBackup').onclick = exportFullBackup;
    $('btnImportBackup').onclick = () => $('fullBackupFile').click();
    $('fullBackupFile').onchange = (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) importFullBackup(f);
      e.target.value = '';
    };

    // Status tab actions
    $('btnPreviewOrder').onclick = () => {
      if (!S.qs.length) { toast('Primero agrega preguntas.', 'warning'); return; }
      readCfgFromUI(false);
      const order = buildGameOrder();
      S.pendingOrder = { order, createdAt: Date.now() };
      const box = $('randomPreview');
      box.style.display = 'block';
      box.innerHTML = `<b style="color:var(--gold)">Orden preparado para la próxima partida:</b><br>` +
        order.map((idx, n) => `<div style="margin-top:4px"><span style="color:#86e2ff">Ronda ${n + 1}:</span> ${esc(S.qs[idx] ? S.qs[idx].q : '')}</div>`).join('');
      pushState(true);
    };
    $('btnForgetFirst').onclick = () => {
      try { localStorage.removeItem('100ad_last_first_q'); } catch (_) {}
      S.pendingOrder = null;
      $('randomPreview').style.display = 'none';
      toast('Listo: la próxima partida puede empezar con cualquier pregunta.', 'info');
    };
    $('btnHardReset').onclick = async () => {
      if (!(await showConfirm('¿Reiniciar marcador, ronda actual y regresar la pantalla pública a espera?', 'Reset Total'))) return;
      resetToIdleState();
      toast('Partida reiniciada.', 'success');
    };

    // Control actions
    $('btnCtrlStart').onclick = initGame;
    $('btnCtrlPause').onclick = togglePauseGame;
    $('btnCtrlRestart').onclick = restartGameWithConfirm;
    $('btnCtrlStop').onclick = stopGameWithConfirm;
    $('btnCoinToss').onclick = launchCoinToss;
    $('btnStartT1').onclick = () => startFaceoffForTeam(1, 'host');
    $('btnStartT2').onclick = () => startFaceoffForTeam(2, 'host');
    $('btnConfirmFaceoff').onclick = confirmCurrentFaceoffOwner;
    $('btnResetStarter').onclick = resetStarter;
    $('btnAddErr').onclick = addStrike;
    $('btnRemoveErr').onclick = removeStrike;
    $('btnNextQ').onclick = nextQuestion;
    $('btnToggleSteal').onclick = toggleStealManual;
    $('btnPassBoard').onclick = passBoardToRival;
    $('btnCloseNoPoints').onclick = closeRoundNoPoints;
    $('btnRevealAllPost').onclick = revealAllRemainingPostRound;

    $('btnAward1').onclick = () => { if (getRoundPot() > 0) awardPotTo(1, 'manual'); else toast('El banco actual está en 0.', 'info'); };
    $('btnAward2').onclick = () => { if (getRoundPot() > 0) awardPotTo(2, 'manual'); else toast('El banco actual está en 0.', 'info'); };

    const addManualPts = async (team) => {
      const p = await promptNumber(`Sumar puntos a ${getTeamName(team)}`, '¿Cuántos puntos deseas agregar?');
      if (!p) return;
      if (team === 1) S.g.s1 += p; else S.g.s2 += p;
      renderCtrl(); renderStatus(); pushState(true);
      toast(`+${p} pts a ${getTeamName(team)}.`, 'success');
    };
    $('btnAddPts1').onclick = () => addManualPts(1);
    $('btnAddPts2').onclick = () => addManualPts(2);

    $('cAnswers').addEventListener('click', (e) => {
      const row = e.target.closest('[data-reveal-idx]');
      if (!row || row.classList.contains('shown')) return;
      revealAnswer(parseInt(row.dataset.revealIdx, 10));
    });

    // Winner & Manual Adj
    $('btnFinishGame').onclick = () => finishGame();
    $('btnTestWinSfx').onclick = () => { AppAudio.unlock(); AppAudio.playSfx('win', true); emitFx({ type: 'sfx', sound: 'win' }); };
    $('btnClearWinner').onclick = clearWinner;

    const adjustScore = (sign) => {
      const team = parseInt($('adjTeam').value, 10) === 2 ? 2 : 1;
      const amt = parseInt($('adjAmt').value, 10) || 0;
      if (amt <= 0) { toast('Escribe una cantidad de puntos.', 'warning'); return; }
      if (team === 1) S.g.s1 += sign * amt; else S.g.s2 += sign * amt;
      $('adjAmt').value = '';
      renderCtrl(); renderStatus(); pushState(true);
      toast(`Marcador de ${getTeamName(team)} ajustado (${sign > 0 ? '+' : '-'}${amt}).`, 'success');
    };
    $('btnAdjPlus').onclick = () => adjustScore(1);
    $('btnAdjMinus').onclick = () => adjustScore(-1);

    // Buzzer buttons
    const doBuzzerReset = () => {
      if (S.cfg.gameMode !== 'buzzer') { toast('Cambia a Modo con botonera en Configuración primero.', 'info'); return; }
      if (socket && socket.connected) socket.emit('buzzer_reset');
    };
    const doBuzzerLock = () => { if (socket && socket.connected) socket.emit('buzzer_lock'); };
    $('btnBuzzerReset').onclick = doBuzzerReset;
    $('btnBuzzerReadyQuick').onclick = doBuzzerReset;
    $('btnBuzzerLock').onclick = doBuzzerLock;
    $('btnBuzzerLockQuick').onclick = doBuzzerLock;
    $('buzzerFairMode').onchange = () => readCfgFromUI(true);
    $('buzzerTieMs').onchange = () => readCfgFromUI(true);
    $('btnCopyLinks').onclick = async () => {
      const base = netInfo.preferred || location.origin;
      const txt = `${S.cfg.t1}: ${base}/equipo1\n${S.cfg.t2}: ${base}/equipo2\nPantalla Pública: ${base}/publico`;
      try { await navigator.clipboard.writeText(txt); toast('Ligas copiadas al portapapeles.', 'success'); }
      catch (_) { showAlert(txt, 'Ligas de conexión'); }
    };

    // Mobile chooser
    $('mobileModBtn').onclick = () => {
      document.body.classList.remove('mobileSelectMode');
      initRealtime();
    };
  }

  // ===== BOOT =====
  clearQForm();
  bindEvents();
  try {
    const savedPane = localStorage.getItem('100ad_cfg_pane');
    if (savedPane && $(`cfgPane_${savedPane}`)) showConfigPane(savedPane);
  } catch (_) {}

  if (isLikelyPhone()) {
    document.body.classList.add('mobileSelectMode');
  } else {
    initRealtime();
  }
})();
