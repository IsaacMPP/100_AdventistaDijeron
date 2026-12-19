const crypto = require('crypto');

/**
 * Gestor de botoneras digitales Wi-Fi (1 celular por equipo, modo justo y presencia estable).
 */

class BuzzerManager {
  constructor(io, getControllerState) {
    this.io = io;
    this.getControllerState = getControllerState;
    this.fairConfig = { tieMs: 120, mode: 'random' };
    this.gameMode = 'buzzer';
    this.buzzer = {
      active: false,
      locked: true,
      winner: null,
      pending: false,
      firstAt: 0,
      candidates: [],
      timer: null
    };
    this.clients = new Map(); // socketId -> { team, clientId, joinedAt, lastSeen }
    this.presence = {
      1: { online: false, socketId: null, clientId: null, joinedAt: 0, lastSeen: 0 },
      2: { online: false, socketId: null, clientId: null, joinedAt: 0, lastSeen: 0 }
    };
    this.lastStatusSignature = '';
    this.interval = setInterval(() => this.tick(), 600);
    if (this.interval.unref) this.interval.unref();
  }

  destroy() {
    this.clearTimer();
    if (this.interval) clearInterval(this.interval);
  }

  normalizeClientId(val) {
    return String(val || '').trim().slice(0, 120);
  }

  applyConfig(cfg = {}) {
    if (Number.isFinite(Number(cfg.buzzerTieMs))) {
      this.fairConfig.tieMs = Math.max(0, Math.min(500, Number(cfg.buzzerTieMs)));
    }
    if (cfg.buzzerTieMode === 'first' || cfg.buzzerTieMode === 'random') {
      this.fairConfig.mode = cfg.buzzerTieMode;
    }
    const nextMode = cfg.gameMode === 'manual' ? 'manual' : 'buzzer';
    if (this.gameMode !== nextMode) {
      this.gameMode = nextMode;
      if (nextMode === 'manual') {
        this.lockForManualMode('mode_changed_to_manual');
      } else {
        setTimeout(() => this.autoActivateIfBothOnline('mode_changed_to_buzzer'), 0);
      }
    }
  }

  clearTimer() {
    if (this.buzzer.timer) {
      clearTimeout(this.buzzer.timer);
      this.buzzer.timer = null;
    }
  }

  cleanupStale() {
    const now = Date.now();
    let changed = false;

    for (const team of [1, 2]) {
      const p = this.presence[team];
      const wasOnline = !!p.online;
      const alive = !!(p.clientId && p.lastSeen && now - p.lastSeen < 8500);
      if (p.online !== alive) {
        p.online = alive;
        changed = true;
      }
      if (!alive && p.clientId) {
        this.presence[team] = { online: false, socketId: null, clientId: null, joinedAt: 0, lastSeen: 0 };
        changed = true;
        if (wasOnline) {
          this.io.emit('device_disconnected', { team, devices: this.getDeviceStatusSafe() });
        }
      }
    }

    for (const [socketId, client] of this.clients.entries()) {
      if (!this.io.sockets.sockets.has(socketId) || (client.lastSeen && now - client.lastSeen > 8500)) {
        this.clients.delete(socketId);
        changed = true;
      }
    }

    return changed;
  }

  getDeviceStatusSafe() {
    const now = Date.now();
    const p1 = this.presence[1];
    const p2 = this.presence[2];
    return {
      team1: p1.online ? 1 : 0,
      team2: p2.online ? 1 : 0,
      total: (p1.online ? 1 : 0) + (p2.online ? 1 : 0),
      team1Online: !!p1.online,
      team2Online: !!p2.online,
      bothOnline: !!(p1.online && p2.online),
      team1Info: p1.online ? { joinedAt: p1.joinedAt, lastSeen: p1.lastSeen, ageMs: now - p1.lastSeen } : null,
      team2Info: p2.online ? { joinedAt: p2.joinedAt, lastSeen: p2.lastSeen, ageMs: now - p2.lastSeen } : null,
      serverTime: now
    };
  }

  getStableSignature(status) {
    return `${status.team1Online ? 1 : 0}_${status.team2Online ? 1 : 0}_${this.buzzer.active ? 1 : 0}_${this.buzzer.locked ? 1 : 0}_${this.gameMode}`;
  }

  getDeviceStatus() {
    this.cleanupStale();
    return this.getDeviceStatusSafe();
  }

  emitDeviceStatus(force = false) {
    const status = this.getDeviceStatus();
    const sig = this.getStableSignature(status);
    if (force || sig !== this.lastStatusSignature) {
      this.lastStatusSignature = sig;
      this.io.emit('buzzer_devices', status);
    }
  }

  bothOnline() {
    this.cleanupStale();
    return !!(this.presence[1].online && this.presence[2].online);
  }

  canRegisterTeam(team, socketId, clientId) {
    team = Number(team) === 2 ? 2 : 1;
    clientId = this.normalizeClientId(clientId);
    this.cleanupStale();
    const p = this.presence[team];
    if (!p || !p.online) return { ok: true };
    if ((socketId && p.socketId === socketId) || (clientId && p.clientId === clientId)) {
      return { ok: true };
    }
    return {
      ok: false,
      reason: 'occupied',
      message: 'Este equipo ya tiene una botonera conectada.'
    };
  }

  markTeamOnline(team, socketId, clientId) {
    team = Number(team) === 2 ? 2 : 1;
    clientId = this.normalizeClientId(clientId) || `socket_${socketId || Math.random().toString(36).slice(2)}`;
    const now = Date.now();
    const old = this.presence[team] || {};
    const wasOnline = !!old.online;
    const wasClient = old.clientId || null;
    const joinedAt = old.clientId === clientId && old.joinedAt ? old.joinedAt : now;

    this.presence[team] = {
      online: true,
      socketId: socketId || old.socketId || null,
      clientId,
      joinedAt,
      lastSeen: now
    };

    if (socketId) {
      this.clients.set(socketId, { team, clientId, joinedAt, lastSeen: now });
    }

    const changed = !wasOnline || wasClient !== clientId;
    if (changed) {
      this.io.emit('device_joined', { team, devices: this.getDeviceStatusSafe() });
      this.emitDeviceStatus(true);
      if (this.getDeviceStatusSafe().bothOnline && this.gameMode === 'buzzer') {
        setTimeout(() => this.autoActivateIfBothOnline('both_phones_online'), 0);
      }
    }
  }

  refreshClient(socketId, clientId) {
    const c = this.clients.get(socketId);
    if (!c) return;
    const now = Date.now();
    c.lastSeen = now;
    if (clientId) c.clientId = this.normalizeClientId(clientId);
    const p = this.presence[c.team];
    if (p && p.socketId === socketId) {
      p.online = true;
      p.lastSeen = now;
      if (clientId) p.clientId = c.clientId;
    }
  }

  handleHttpPing(team, clientId) {
    team = Number(team) === 2 ? 2 : 1;
    clientId = this.normalizeClientId(clientId);
    const p = this.presence[team];
    if (!clientId || !p.clientId || p.clientId !== clientId || !p.online) {
      return { ok: false, team, reason: 'not_registered', devices: this.getDeviceStatus() };
    }
    p.lastSeen = Date.now();
    return { ok: true, team, devices: this.getDeviceStatusSafe() };
  }

  handleDisconnect(socketId) {
    const client = this.clients.get(socketId);
    if (!client) return;
    this.clients.delete(socketId);
    const p = this.presence[client.team];
    if (p && p.socketId === socketId) {
      p.socketId = null;
    }
    this.emitDeviceStatus(true);
  }

  lockForManualMode(reason = 'manual_mode') {
    this.clearTimer();
    this.buzzer = { active: false, locked: true, winner: null, pending: false, firstAt: 0, candidates: [], timer: null };
    this.io.emit('buzzer_locked', { reason, manual: true, devices: this.getDeviceStatusSafe() });
    this.emitDeviceStatus(true);
  }

  lockUntilBoth(reason = 'waiting_devices') {
    this.clearTimer();
    this.buzzer = { active: false, locked: true, winner: null, pending: false, firstAt: 0, candidates: [], timer: null };
    const devices = this.getDeviceStatusSafe();
    this.io.emit('buzzer_locked', { reason, devices });
    this.io.emit('buzzer_waiting_devices', {
      reason,
      message: 'La botonera requiere que ambos equipos estén conectados.',
      devices
    });
    this.emitDeviceStatus(true);
  }

  autoActivateIfBothOnline(reason = 'both_online') {
    if (this.gameMode !== 'buzzer') {
      this.lockForManualMode('manual_mode_auto_block');
      return false;
    }
    const devices = this.getDeviceStatus();
    if (!devices.bothOnline) return false;
    if (this.buzzer.winner || this.buzzer.pending) return false;
    if (this.buzzer.active && !this.buzzer.locked) return true;

    this.clearTimer();
    this.buzzer = { active: true, locked: false, winner: null, pending: false, firstAt: 0, candidates: [], timer: null };
    this.io.emit('buzzer_ready', { devices, reason, auto: true });
    this.emitDeviceStatus(true);
    return true;
  }

  resetBuzzer() {
    if (this.gameMode !== 'buzzer') {
      this.lockForManualMode('reset_ignored_manual_mode');
      return false;
    }
    if (!this.bothOnline()) {
      this.lockUntilBoth('reset_requires_both');
      return false;
    }
    this.clearTimer();
    this.buzzer = { active: true, locked: false, winner: null, pending: false, firstAt: 0, candidates: [], timer: null };
    this.io.emit('buzzer_ready', { devices: this.getDeviceStatus() });
    this.emitDeviceStatus(true);
    return true;
  }

  lockBuzzer() {
    this.clearTimer();
    this.buzzer.active = false;
    this.buzzer.locked = true;
    this.buzzer.pending = false;
    this.io.emit('buzzer_locked', { devices: this.getDeviceStatusSafe() });
    this.emitDeviceStatus(true);
  }

  handlePress(socket, data) {
    const registered = this.clients.get(socket.id);
    const pressTeam = Number(data && data.team) === 2 ? 2 : 1;
    const clientId = this.normalizeClientId(data && data.clientId);
    if (
      socket.data.role !== 'buzzer' ||
      !registered ||
      registered.team !== pressTeam ||
      registered.clientId !== clientId ||
      this.presence[pressTeam].socketId !== socket.id
    ) {
      socket.emit('buzzer_rejected', {
        team: pressTeam,
        reason: 'not_registered',
        message: 'Esta botonera debe conectarse de nuevo.'
      });
      return;
    }
    if (this.gameMode !== 'buzzer') {
      this.lockForManualMode('press_ignored_manual_mode');
      return;
    }
    if (!this.bothOnline()) {
      this.lockUntilBoth('press_requires_both');
      return;
    }
    if (!this.buzzer.active || this.buzzer.locked || this.buzzer.winner) return;

    const state = this.getControllerState();
    const cfg = (state && state.cfg) || {};
    const press = {
      team: pressTeam,
      teamName: String(pressTeam === 2 ? (cfg.t2 || 'Equipo 2') : (cfg.t1 || 'Equipo 1')).slice(0, 80),
      color: pressTeam === 2 ? (cfg.c2 || '#991b1b') : (cfg.c1 || '#1e40af'),
      at: Date.now(),
      socketId: socket.id
    };
    this.refreshClient(socket.id, registered.clientId);

    if (this.fairConfig.mode === 'first' || this.fairConfig.tieMs <= 0) {
      this.buzzer.active = false;
      this.buzzer.locked = true;
      this.buzzer.winner = press;
      this.io.emit('buzzer_winner', this.buzzer.winner);
      return;
    }

    if (!this.buzzer.pending) {
      this.buzzer.pending = true;
      this.buzzer.firstAt = press.at;
      this.buzzer.candidates = [press];
      // IMPORTANTE: solo bloqueamos el celular que YA presionó.
      // NO enviamos buzzer_locked al otro equipo todavía para que su pulsación
      // pueda llegar durante la ventana justa (tieMs) y participar en el desempate.
      socket.emit('buzzer_locked', { pendingTie: true });
      this.buzzer.timer = setTimeout(() => this.finalizeWinner(), this.fairConfig.tieMs);
      return;
    }

    const delta = press.at - this.buzzer.firstAt;
    if (delta >= 0 && delta <= this.fairConfig.tieMs) {
      if (!this.buzzer.candidates.some((c) => c.team === press.team)) {
        this.buzzer.candidates.push(press);
        socket.emit('buzzer_locked', { pendingTie: true });
      }
    }
  }

  finalizeWinner() {
    if (this.buzzer.winner || this.buzzer.locked || !this.buzzer.pending) return;
    const candidates = this.buzzer.candidates.slice();
    if (!candidates.length) return;

    let winner = candidates[0];
    let isTie = false;
    let deltaMs = 0;
    const teams = [...new Set(candidates.map((c) => c.team))];
    if (this.fairConfig.mode === 'random' && teams.length > 1) {
      isTie = true;
      const byTeam = teams.map((t) => candidates.find((x) => x.team === t)).filter(Boolean);
      deltaMs = Math.abs((byTeam[1]?.at || 0) - (byTeam[0]?.at || 0));
      winner = byTeam[crypto.randomInt(0, byTeam.length)];
    }

    this.buzzer.active = false;
    this.buzzer.locked = true;
    this.buzzer.pending = false;
    this.buzzer.winner = {
      team: winner.team,
      teamName: winner.teamName,
      color: winner.color,
      tie: isTie,
      deltaMs,
      at: Date.now(),
      socketId: winner.socketId
    };
    this.io.emit('buzzer_winner', this.buzzer.winner);
  }

  tick() {
    const beforeBoth = !!(this.presence[1].online && this.presence[2].online);
    const changed = this.cleanupStale();
    const afterStatus = this.getDeviceStatusSafe();

    if (this.gameMode === 'buzzer') {
      if (!afterStatus.bothOnline && (this.buzzer.active || this.buzzer.pending || !this.buzzer.locked)) {
        this.lockUntilBoth('device_disconnected_requires_both');
        return;
      }
      if (afterStatus.bothOnline && !beforeBoth) {
        this.autoActivateIfBothOnline('both_phones_restored');
        return;
      }
    }

    if (changed) {
      this.emitDeviceStatus(true);
    }
  }
}

module.exports = { BuzzerManager };
