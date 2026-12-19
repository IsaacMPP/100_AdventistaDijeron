(function () {
  'use strict';

  const params = new URLSearchParams(location.search);
  const team = parseInt(params.get('team') || params.get('equipo') || '1', 10) === 2 ? 2 : 1;

  const clientKey = `100ad_buzzer_cid_${team}`;
  let clientId = '';
  try {
    clientId = localStorage.getItem(clientKey) || '';
    if (!clientId) {
      clientId = `bz_${team}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem(clientKey, clientId);
    }
  } catch (_) {
    clientId = `bz_${team}_${Date.now()}`;
  }

  let cfg = { t1: 'Equipo 1', t2: 'Equipo 2', c1: '#1e40af', c2: '#991b1b', lang: 'es', brand: { title: '100 Adventistas Dijeron', logo: '/assets/logo-ja.png' } };
  let locked = true;
  let accepted = false;
  let showingWinner = false;
  let devices = { bothOnline: false, team1Online: false, team2Online: false };
  let heartbeatTimer = null;

  const shell = document.getElementById('phoneShell');
  const btn = document.getElementById('buzzerBtn');
  const statusEl = document.getElementById('phoneStatus');

  function bi(es, en) { return cfg.lang === 'en' ? en : es; }

  function renderTeam() {
    const name = team === 2 ? (cfg.t2 || 'Equipo 2') : (cfg.t1 || 'Equipo 1');
    const color = team === 2 ? (cfg.c2 || '#991b1b') : (cfg.c1 || '#1e40af');
    document.title = `${(cfg.brand && cfg.brand.title) || '100 Adventistas Dijeron'} - ${name}`;
    shell.style.setProperty('--teamColor', color);
    shell.style.setProperty('--teamGlow', color + '66');
    document.getElementById('phoneTeam').textContent = name.toUpperCase();
    document.getElementById('phoneKicker').textContent = (cfg.brand && cfg.brand.title) || '100 Adventistas Dijeron';
    const logo = document.getElementById('phoneLogo');
    if (logo) {
      if (cfg.brand && cfg.brand.logo) { logo.src = cfg.brand.logo; logo.style.display = 'block'; }
      else logo.style.display = 'none';
    }
    btn.textContent = bi('PRESIONAR', 'BUZZ!');
    document.getElementById('phoneTiny').textContent = bi(
      'Mantén esta pantalla encendida en la misma red Wi-Fi.',
      'Keep this screen open on the same Wi-Fi network.'
    );
  }

  function setStatus(text, cls = '') {
    statusEl.textContent = text;
    statusEl.className = 'phoneStatus ' + cls;
  }

  function setLocked(val) {
    locked = !!val;
    btn.classList.toggle('locked', locked);
  }

  function vibrate(pattern) {
    try {
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch (_) {}
  }

  renderTeam();

  const socket = io({ auth: { role: 'buzzer' } });

  function emitJoin() {
    if (socket.connected) {
      socket.emit('buzzer_join', { team, clientId });
    }
  }

  function sendHttpPing() {
    fetch('/api/buzzer/ping', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ team, clientId })
    }).catch(() => {});
  }

  function startHeartbeat() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(() => {
      if (socket.connected && accepted) {
        socket.emit('buzzer_ping', { team, clientId });
        sendHttpPing();
      } else if (socket.connected && !accepted) {
        emitJoin();
      }
    }, 2000);
  }

  socket.on('connect', () => {
    accepted = false;
    setLocked(true);
    setStatus(bi('Conectado. Registrando equipo...', 'Connected. Registering team...'));
    emitJoin();
    startHeartbeat();
  });

  socket.on('disconnect', () => {
    accepted = false;
    setLocked(true);
    setStatus(bi('Sin conexión. Reconectando...', 'Disconnected. Reconnecting...'), 'lose');
  });

  socket.on('controller_state', (data) => {
    if (data && data.cfg) {
      cfg = Object.assign(cfg, data.cfg);
      renderTeam();
    }
  });

  socket.on('buzzer_accepted', (data) => {
    accepted = true;
    if (data && data.devices) devices = data.devices;
    if (!devices.bothOnline) {
      showingWinner = false;
      setLocked(true);
      setStatus(bi('Esperando que se conecte el otro equipo...', 'Waiting for the other team to connect...'));
    } else if (locked && !showingWinner) {
      setStatus(bi('Conectado. Espera la señal del moderador.', 'Connected. Wait for the host signal.'));
    }
  });

  socket.on('buzzer_devices', (data) => {
    if (data) devices = data;
    if (!devices.bothOnline) {
      showingWinner = false;
      setLocked(true);
      setStatus(bi('Esperando que ambos equipos estén conectados.', 'Waiting for both teams to connect.'));
    }
  });

  socket.on('buzzer_rejected', (data) => {
    accepted = false;
    setLocked(true);
    const msg = (data && data.message) || bi('Este equipo ya está conectado en otro celular.', 'This team already has a phone connected.');
    setStatus(msg, 'lose');
    AppDialogs.alert(msg, bi('Botonera ocupada', 'Buzzer occupied'));
  });

  socket.on('buzzer_waiting_devices', (data) => {
    if (data && data.devices) devices = data.devices;
    showingWinner = false;
    setLocked(true);
    setStatus(bi('Esperando que ambos equipos estén conectados.', 'Waiting for both teams to connect.'));
  });

  socket.on('buzzer_ready', (data) => {
    if (data && data.devices) devices = data.devices;
    showingWinner = false;
    setLocked(false);
    setStatus(bi('🟢 ¡LISTA! Presiona primero para responder.', '🟢 READY! Press first to answer.'), 'ready');
    vibrate(40);
  });

  socket.on('buzzer_locked', (data) => {
    setLocked(true);
    if (data && data.manual) {
      showingWinner = false;
      setStatus(bi('Modo sin botonera activo en el panel.', 'Manual mode is active on the control panel.'));
    } else if (data && data.pendingTie) {
      setStatus(bi('Verificando pulsación...', 'Checking press...'));
    } else if (!showingWinner) {
      setStatus(bi('Botonera bloqueada. Espera la siguiente ronda.', 'Buzzer locked. Wait for the next round.'));
    }
  });

  socket.on('buzzer_winner', (data) => {
    setLocked(true);
    if (!data) return;
    showingWinner = true;
    if (Number(data.team) === team) {
      setStatus(bi('🏆 ¡PRESIONASTE PRIMERO! Responde ahora.', '🏆 YOU PRESSED FIRST! Answer now.'), 'win');
      vibrate([80, 50, 120]);
    } else {
      setStatus(bi(`Responde primero: ${data.teamName}`, `Answering first: ${data.teamName}`), 'lose');
      vibrate(50);
    }
  });

  function triggerPress(e) {
    if (e) e.preventDefault();
    if (locked || !accepted || !socket.connected) return;
    setLocked(true);
    vibrate(45);
    socket.emit('buzzer_press', { team, clientId });
  }

  btn.addEventListener('pointerdown', triggerPress);
  btn.addEventListener('click', triggerPress);
})();
