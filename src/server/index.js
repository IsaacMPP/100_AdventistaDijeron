const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

const { getNetworkInfo } = require('./network');
const { GameStorage, ALLOWED_AUDIO_SLOTS } = require('./storage');
const { BuzzerManager } = require('./buzzerManager');
const {
  normalizeConfig,
  createIdleGame,
  buildPublicState,
  buildPhoneConfig
} = require('./gameEngine');

function createGameServer(options = {}) {
  const rootDir = options.rootDir || path.resolve(__dirname, '..', '..');
  const publicDir = options.publicDir || path.join(rootDir, 'public');
  const dataDir = options.dataDir || path.join(rootDir, 'datos');
  const defaultQuestionsPath = options.defaultQuestionsPath || path.join(rootDir, 'datos', 'default-questions.json');
  const versionPath = options.versionPath || path.join(rootDir, 'version.json');
  const requestedPort = Number(options.port || process.env.PORT || 3000);

  const storage = new GameStorage(dataDir, defaultQuestionsPath);
  const controllerToken = crypto.randomBytes(32).toString('hex');
  const controllerPin = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const pinFailures = new Map();
  const PIN_MAX_FAILS = 5;
  const PIN_LOCK_MS = 5 * 60 * 1000;

  let activePort = requestedPort;
  let activeControllerSocketId = null;

  function buildInitialState() {
    const saved = storage.loadState();
    const manifest = storage.readAudioManifest();
    const customAudio = {};
    for (const slot of Object.keys(manifest)) {
      if (slot !== 'bg_music') customAudio[slot] = manifest[slot].name;
    }
    const bgEntry = manifest.bg_music;

    if (saved) {
      const cfg = normalizeConfig(saved.cfg);
      // Reconciliar referencias de audio con archivos reales en disco
      cfg.customAudio = customAudio;
      cfg.bgMusic = {
        ...cfg.bgMusic,
        hasFile: !!bgEntry,
        name: bgEntry ? bgEntry.name : ''
      };
      return {
        qs: Array.isArray(saved.qs) && saved.qs.length ? saved.qs : storage.loadDefaultQuestions(),
        cfg,
        g: { ...createIdleGame(), ...(saved.g || {}) },
        pendingOrder: saved.pendingOrder || null
      };
    }

    const cfg = normalizeConfig({
      gameMode: 'manual',
      autoNextDelay: 0,
      customAudio,
      bgMusic: { enabled: false, name: bgEntry ? bgEntry.name : '', vol: 0.35, hasFile: !!bgEntry }
    });
    const fresh = {
      qs: storage.loadDefaultQuestions(),
      cfg,
      g: createIdleGame(),
      pendingOrder: null
    };
    storage.saveState(fresh);
    return fresh;
  }

  let controllerState = buildInitialState();
  let pendingSaveTimer = null;

  function persistNow() {
    if (pendingSaveTimer) {
      clearTimeout(pendingSaveTimer);
      pendingSaveTimer = null;
    }
    const ok = storage.saveState(controllerState);
    if (!ok) {
      io.to('controller-only').emit('autosave_error', {
        message: 'Error al guardar en disco. Revisa espacio y permisos de la carpeta de datos.'
      });
    }
    return ok;
  }

  function scheduleSave() {
    if (pendingSaveTimer) clearTimeout(pendingSaveTimer);
    pendingSaveTimer = setTimeout(persistNow, 180);
  }

  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, { cors: { origin: '*' } });
  const buzzerManager = new BuzzerManager(io, () => controllerState);
  buzzerManager.applyConfig(controllerState.cfg);

  app.use(express.json({ limit: '60mb' }));

  function isLocalRequest(req) {
    const addr = String(req.socket.remoteAddress || '');
    const isLoopback = addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
    const host = String(req.headers.host || '').toLowerCase();
    const safeHost =
      host === `localhost:${activePort}` ||
      host === `127.0.0.1:${activePort}` ||
      host === `[::1]:${activePort}`;
    const origin = req.headers.origin;
    return isLoopback && safeHost && (!origin || origin.toLowerCase() === `http://${host}`);
  }

  function isAuthorizedControllerReq(req) {
    const authHeader = String(req.headers['x-controller-token'] || '');
    if (authHeader && authHeader === controllerToken) return true;
    return isLocalRequest(req);
  }

  function sameOriginReq(req) {
    const origin = req.headers.origin;
    const host = String(req.headers.host || '').toLowerCase();
    return !origin || origin.toLowerCase() === `http://${host}`;
  }

  function pinMatches(candidate) {
    const a = crypto.createHash('sha256').update(String(candidate || '')).digest();
    const b = crypto.createHash('sha256').update(controllerPin).digest();
    return crypto.timingSafeEqual(a, b);
  }

  // ===== AUTH =====
  app.get('/api/controller-session', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isLocalRequest(req)) {
      return res.status(403).json({
        needsPin: true,
        error: 'Escribe el código de acceso de 6 dígitos que aparece en la computadora principal.'
      });
    }
    res.json({ token: controllerToken, pin: controllerPin });
  });

  app.post('/api/controller-login', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!sameOriginReq(req)) return res.status(403).json({ error: 'Origen no permitido.' });
    const ip = String(req.socket.remoteAddress || 'unknown');
    const now = Date.now();
    const rec = pinFailures.get(ip) || { count: 0, lockedUntil: 0 };
    if (rec.lockedUntil > now) {
      return res.status(429).json({
        error: `Demasiados intentos. Espera ${Math.ceil((rec.lockedUntil - now) / 1000)} s.`
      });
    }
    const pin = req.body && typeof req.body.pin === 'string' ? req.body.pin.trim() : '';
    if (!/^\d{6}$/.test(pin) || !pinMatches(pin)) {
      rec.count += 1;
      if (rec.count >= PIN_MAX_FAILS) {
        rec.lockedUntil = now + PIN_LOCK_MS;
        rec.count = 0;
      }
      pinFailures.set(ip, rec);
      return res.status(401).json({ error: 'Código incorrecto.' });
    }
    pinFailures.delete(ip);
    res.json({ token: controllerToken });
  });

  // ===== ROUTES =====
  app.get('/equipo1', (_req, res) => res.redirect('/botonera.html?team=1'));
  app.get('/equipo2', (_req, res) => res.redirect('/botonera.html?team=2'));
  app.get('/boton1', (_req, res) => res.redirect('/botonera.html?team=1'));
  app.get('/boton2', (_req, res) => res.redirect('/botonera.html?team=2'));
  app.get(['/publico', '/public', '/pantalla-publica'], (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(publicDir, 'pantalla_publica.html'));
  });

  function redirectLegacy(req, res, next) {
    const q = req.query || {};
    if (q.buzzer === '1' || q.modo === 'botonera') {
      return res.redirect('/botonera.html?team=' + (Number(q.team || q.equipo) === 2 ? '2' : '1'));
    }
    if (q.public === '1' || q.view === 'public' || q.pantalla === 'publica') {
      return res.redirect('/publico');
    }
    next();
  }
  app.get(['/', '/index.html'], redirectLegacy);

  app.use(
    express.static(publicDir, {
      setHeaders(res, filePath) {
        if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-store, max-age=0');
      }
    })
  );

  // ===== SERVER INFO & QR =====
  app.get('/api/version', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const release = JSON.parse(fs.readFileSync(versionPath, 'utf8'));
      res.json({ ...release, internetRequired: false });
    } catch (_) {
      res.json({ version: '4.0.0', internetRequired: false });
    }
  });

  app.get('/server-info', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const preferredOverride = (controllerState && controllerState.cfg && controllerState.cfg.preferredIp) || '';
    const info = getNetworkInfo(activePort, preferredOverride);
    const response = { ...info };
    if (isAuthorizedControllerReq(req)) {
      response.pin = controllerPin;
    }
    res.json(response);
  });

  app.get('/qr', async (req, res) => {
    try {
      const url = String(req.query.url || '').slice(0, 500);
      if (!url || !/^https?:\/\//i.test(url)) return res.status(400).send('URL inválida');
      const png = await QRCode.toBuffer(url, {
        type: 'png',
        width: 320,
        margin: 1,
        color: { dark: '#0f172a', light: '#ffffff' }
      });
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'no-store');
      res.send(png);
    } catch (_) {
      res.status(500).send('No se pudo generar QR');
    }
  });

  // ===== BUZZER HTTP =====
  app.get(['/buzzer-devices', '/api/devices'], (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(buzzerManager.getDeviceStatus());
  });

  app.post('/api/buzzer/ping', (req, res) => {
    const result = buzzerManager.handleHttpPing(req.body && req.body.team, req.body && req.body.clientId);
    if (!result.ok) return res.status(403).json(result);
    res.json(result);
  });

  // ===== DISK-BACKED CUSTOM AUDIO API =====
  app.get('/api/audio', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, manifest: storage.readAudioManifest() });
  });

  app.get('/api/audio/:slot', (req, res) => {
    const file = storage.getAudioFile(req.params.slot);
    if (!file) return res.status(404).send('Not found');
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(file.fullPath);
  });

  app.post('/api/audio/:slot', (req, res) => {
    if (!isAuthorizedControllerReq(req)) return res.status(403).json({ ok: false, error: 'No autorizado' });
    const slot = String(req.params.slot || '');
    if (!ALLOWED_AUDIO_SLOTS.has(slot)) return res.status(400).json({ ok: false, error: 'Slot inválido' });
    try {
      const { name, data } = req.body || {};
      const m = /^data:(audio\/[a-z0-9.+-]+|application\/octet-stream);base64,([a-zA-Z0-9+/=]+)$/i.exec(String(data || ''));
      if (!m) return res.status(400).json({ ok: false, error: 'Formato de audio no válido.' });
      const buf = Buffer.from(m[2], 'base64');
      const entry = storage.saveAudioSlot(slot, buf, name || `${slot}.mp3`, m[1]);
      if (slot === 'bg_music') {
        controllerState.cfg.bgMusic = {
          ...controllerState.cfg.bgMusic,
          hasFile: true,
          name: entry.name
        };
      } else {
        controllerState.cfg.customAudio = {
          ...(controllerState.cfg.customAudio || {}),
          [slot]: entry.name
        };
      }
      persistNow();
      io.to('public-screen').emit('controller_state', buildPublicState(controllerState));
      io.to('public-screen').emit('audio_updated', { slot, updatedAt: entry.updatedAt });
      res.json({ ok: true, entry });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.delete('/api/audio/:slot', (req, res) => {
    if (!isAuthorizedControllerReq(req)) return res.status(403).json({ ok: false, error: 'No autorizado' });
    const slot = String(req.params.slot || '');
    storage.deleteAudioSlot(slot);
    if (slot === 'bg_music') {
      controllerState.cfg.bgMusic = { ...controllerState.cfg.bgMusic, enabled: false, hasFile: false, name: '' };
    } else if (controllerState.cfg.customAudio) {
      delete controllerState.cfg.customAudio[slot];
    }
    persistNow();
    io.to('public-screen').emit('controller_state', buildPublicState(controllerState));
    io.to('public-screen').emit('audio_updated', { slot, deleted: true });
    res.json({ ok: true });
  });

  // ===== BACKUP / RESTORE API (CON AUDIOS EN DISCO) =====
  app.get('/api/backup/export', (req, res) => {
    if (!isAuthorizedControllerReq(req)) return res.status(403).json({ ok: false, error: 'No autorizado' });
    try {
      const audios = storage.exportAudiosAsDataUrls();
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        format: '100ad-backup-v3',
        exportedAt: new Date().toISOString(),
        state: controllerState,
        audios
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/backup/import', (req, res) => {
    if (!isAuthorizedControllerReq(req)) return res.status(403).json({ ok: false, error: 'No autorizado' });
    try {
      const payload = req.body;
      if (
        !payload ||
        !['100ad-backup-v1', '100ad-backup-v2', '100ad-backup-v3'].includes(payload.format) ||
        !payload.state ||
        !Array.isArray(payload.state.qs)
      ) {
        return res.status(400).json({ ok: false, error: 'El archivo no es un respaldo compatible.' });
      }
      if (Array.isArray(payload.audios)) {
        storage.restoreAudiosFromDataUrls(payload.audios);
      }
      const manifest = storage.readAudioManifest();
      const customAudio = {};
      for (const s of Object.keys(manifest)) {
        if (s !== 'bg_music') customAudio[s] = manifest[s].name;
      }
      const bgEntry = manifest.bg_music;
      const cfg = normalizeConfig(payload.state.cfg || {});
      cfg.customAudio = customAudio;
      cfg.bgMusic = { ...cfg.bgMusic, hasFile: !!bgEntry, name: bgEntry ? bgEntry.name : '' };
      controllerState = {
        qs: payload.state.qs,
        cfg,
        g: { ...createIdleGame(), ...(payload.state.g || {}) },
        pendingOrder: payload.state.pendingOrder || null
      };
      buzzerManager.applyConfig(controllerState.cfg);
      persistNow();
      io.to('controller-only').emit('controller_state', controllerState);
      io.to('public-screen').emit('controller_state', buildPublicState(controllerState));
      io.to('phones').emit('controller_state', { cfg: buildPhoneConfig(controllerState) });
      res.json({ ok: true, state: controllerState });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  // ===== SOCKET.IO =====
  io.on('connection', (socket) => {
    const auth = socket.handshake.auth || {};
    const hasToken = auth.controllerToken === controllerToken;
    if (activeControllerSocketId && !io.sockets.sockets.has(activeControllerSocketId)) {
      activeControllerSocketId = null;
    }

    if (hasToken && auth.takeover === true && activeControllerSocketId) {
      const prev = io.sockets.sockets.get(activeControllerSocketId);
      if (prev) {
        prev.data.isController = false;
        prev.data.role = 'controller-standby';
        prev.leave('controller-only');
        prev.emit('controller_replaced', { message: 'El control del juego pasó a otro dispositivo.' });
      }
      activeControllerSocketId = null;
    }

    socket.data.isController = hasToken && !activeControllerSocketId;
    if (socket.data.isController) activeControllerSocketId = socket.id;
    socket.data.role = socket.data.isController
      ? 'controller'
      : hasToken
        ? 'controller-standby'
        : auth.role === 'public'
          ? 'public'
          : auth.role === 'buzzer'
            ? 'buzzer'
            : 'unknown';

    if (socket.data.isController) socket.join('controller-only');
    if (socket.data.role === 'public') socket.join('public-screen');
    if (socket.data.role === 'buzzer') socket.join('phones');

    const netInfo = getNetworkInfo(activePort, controllerState.cfg.preferredIp);
    socket.emit('server_info', netInfo);

    if (socket.data.role === 'controller-standby') {
      socket.emit('controller_denied', {
        reason: 'another_controller',
        message: 'Ya existe un panel de conductor abierto en otra ventana o dispositivo.'
      });
    }

    if (socket.data.isController) {
      socket.emit('controller_state', controllerState);
    } else if (socket.data.role === 'public') {
      socket.emit('controller_state', buildPublicState(controllerState));
    } else if (socket.data.role === 'buzzer') {
      socket.emit('controller_state', { cfg: buildPhoneConfig(controllerState) });
    }

    const devices = buzzerManager.getDeviceStatus();
    socket.emit('buzzer_devices', devices);
    if (buzzerManager.gameMode === 'manual') {
      socket.emit('buzzer_locked', { reason: 'manual_mode', manual: true, devices });
    } else if (!devices.bothOnline) {
      socket.emit('buzzer_waiting_devices', {
        reason: 'connect_requires_both',
        message: 'La botonera requiere que ambos equipos estén conectados.',
        devices
      });
    } else if (!buzzerManager.buzzer.winner && buzzerManager.buzzer.active && !buzzerManager.buzzer.locked) {
      socket.emit('buzzer_ready', { devices });
    } else {
      socket.emit('buzzer_locked', { devices });
    }

    socket.on('controller_state', (incoming) => {
      if (!socket.data.isController) {
        return socket.emit('controller_denied', { message: 'No autorizado para modificar la partida.' });
      }
      if (!incoming || typeof incoming !== 'object' || !incoming.cfg || !Array.isArray(incoming.qs) || !incoming.g) {
        return;
      }
      const nextCfg = normalizeConfig(incoming.cfg);
      // Preserve disk-backed audio truth
      const manifest = storage.readAudioManifest();
      const customAudio = {};
      for (const s of Object.keys(manifest)) {
        if (s !== 'bg_music') customAudio[s] = manifest[s].name;
      }
      nextCfg.customAudio = customAudio;
      nextCfg.bgMusic = {
        ...nextCfg.bgMusic,
        hasFile: !!manifest.bg_music,
        name: manifest.bg_music ? manifest.bg_music.name : ''
      };

      controllerState = {
        qs: incoming.qs,
        cfg: nextCfg,
        g: { ...createIdleGame(), ...incoming.g },
        pendingOrder: incoming.pendingOrder || null
      };
      buzzerManager.applyConfig(nextCfg);
      scheduleSave();

      io.to('public-screen').emit('controller_state', buildPublicState(controllerState));
      io.to('phones').emit('controller_state', { cfg: buildPhoneConfig(controllerState) });
    });

    // Canal ligero dedicado para efectos visuales y sonoros instantáneos (X gigante, sonidos, volado, alertas)
    socket.on('fx_event', (fx) => {
      if (!socket.data.isController || !fx || typeof fx !== 'object') return;
      io.to('public-screen').emit('fx_event', {
        ...fx,
        id: fx.id || `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        t: Date.now()
      });
    });

    socket.on('buzzer_join', (data) => {
      if (socket.data.role !== 'buzzer') {
        return socket.emit('buzzer_rejected', { reason: 'not_registered', message: 'Abre la botonera desde su QR.' });
      }
      const team = Number(data && data.team) === 2 ? 2 : 1;
      const clientId = buzzerManager.normalizeClientId(data && data.clientId);
      if (!clientId) {
        return socket.emit('buzzer_rejected', { team, reason: 'not_registered', message: 'Falta identificar la botonera.' });
      }
      const check = buzzerManager.canRegisterTeam(team, socket.id, clientId);
      if (!check.ok) {
        socket.emit('buzzer_rejected', { team, reason: check.reason, message: check.message });
        socket.emit('controller_state', { cfg: buildPhoneConfig(controllerState) });
        return;
      }
      buzzerManager.markTeamOnline(team, socket.id, clientId);
      const devStatus = buzzerManager.getDeviceStatus();
      socket.emit('buzzer_accepted', { team, devices: devStatus });
      socket.emit('controller_state', { cfg: buildPhoneConfig(controllerState) });

      if (buzzerManager.gameMode === 'manual') {
        socket.emit('buzzer_locked', { reason: 'manual_mode', manual: true, devices: devStatus });
      } else if (!devStatus.bothOnline) {
        socket.emit('buzzer_waiting_devices', {
          reason: 'join_requires_both',
          message: 'La botonera requiere que ambos equipos estén conectados.',
          devices: devStatus
        });
      } else if (buzzerManager.buzzer.active && !buzzerManager.buzzer.locked && !buzzerManager.buzzer.winner) {
        socket.emit('buzzer_ready', { devices: devStatus });
      } else {
        socket.emit('buzzer_locked', { devices: devStatus });
      }
    });

    socket.on('buzzer_ping', (data) => {
      const team = Number(data && data.team) === 2 ? 2 : 1;
      const clientId = buzzerManager.normalizeClientId(data && data.clientId);
      const reg = buzzerManager.clients.get(socket.id);
      if (!reg || reg.team !== team || reg.clientId !== clientId || buzzerManager.presence[team].socketId !== socket.id) {
        return socket.emit('buzzer_rejected', {
          team,
          reason: 'not_registered',
          message: 'Esta botonera no está registrada para este equipo.'
        });
      }
      buzzerManager.refreshClient(socket.id, clientId);
      socket.emit('buzzer_accepted', { team, devices: buzzerManager.getDeviceStatusSafe() });
    });

    socket.on('buzzer_reset', () => {
      if (!socket.data.isController) {
        return socket.emit('controller_denied', { message: 'No autorizado para activar la botonera.' });
      }
      buzzerManager.resetBuzzer();
    });

    socket.on('buzzer_lock', () => {
      if (!socket.data.isController) {
        return socket.emit('controller_denied', { message: 'No autorizado para bloquear la botonera.' });
      }
      buzzerManager.lockBuzzer();
    });

    socket.on('buzzer_press', (data) => buzzerManager.handlePress(socket, data));

    socket.on('disconnect', () => {
      if (activeControllerSocketId === socket.id) activeControllerSocketId = null;
      buzzerManager.handleDisconnect(socket.id);
    });
  });

  async function start(portStart = requestedPort, maxTries = 10) {
    let port = portStart;
    for (let attempt = 0; attempt < maxTries; attempt++) {
      try {
        await new Promise((resolve, reject) => {
          const onError = (err) => {
            server.off('listening', onListening);
            reject(err);
          };
          const onListening = () => {
            server.off('error', onError);
            resolve();
          };
          server.once('error', onError);
          server.once('listening', onListening);
          server.listen(port, '0.0.0.0');
        });
        activePort = port;
        return {
          port: activePort,
          pin: controllerPin,
          network: getNetworkInfo(activePort, controllerState.cfg.preferredIp)
        };
      } catch (err) {
        if (err && err.code === 'EADDRINUSE' && attempt < maxTries - 1) {
          port += 1;
          continue;
        }
        throw err;
      }
    }
    throw new Error('No se encontró un puerto disponible.');
  }

  async function stop() {
    persistNow();
    buzzerManager.destroy();
    io.close();
    await new Promise((resolve) => {
      server.close(() => resolve());
      setTimeout(resolve, 800).unref();
    });
  }

  return {
    app,
    server,
    io,
    start,
    stop,
    persistNow,
    getPin: () => controllerPin,
    getPort: () => activePort,
    getNetwork: () => getNetworkInfo(activePort, controllerState.cfg.preferredIp)
  };
}

module.exports = { createGameServer };
