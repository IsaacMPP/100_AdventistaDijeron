/**
 * Motor de reglas oficial de "100 Adventistas Dijeron" (reglas reales de 100 Mexicanos Dijeron).
 * Funciona idéntico tanto en modo Con Botonera como Sin Botonera (Manual).
 */

const VALID_ANIMATIONS = ['classic', 'soft', 'fade', 'slide', 'scale', 'flip', 'glow', 'none'];
const ALLOWED_AUTO_NEXT = [0, 3000, 5000, 8000, 10000, 15000];

function getDefaultBrand(lang = 'es') {
  if (lang === 'en') {
    return {
      short: '100AS',
      title: '100 Adventists Said',
      kicker: 'Adventist Youth Ministry',
      subtitle: 'Dynamic · youth · AY style',
      logo: '/assets/logo-ja.png'
    };
  }
  return {
    short: '100AD',
    title: '100 Adventistas Dijeron',
    kicker: 'Ministerio Joven Adventista',
    subtitle: 'Dinámico · juvenil · estilo JA',
    logo: '/assets/logo-ja.png'
  };
}

function normalizeAutoNextDelay(value) {
  const n = Number(value);
  return ALLOWED_AUTO_NEXT.includes(n) ? n : 0;
}

function clampRevealSpeed(v) {
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return 1.4;
  return Math.max(0.3, Math.min(6, Math.round(n * 20) / 20));
}

function normalizeConfig(raw = {}) {
  const lang = raw.lang === 'en' ? 'en' : 'es';
  const defBrand = getDefaultBrand(lang);
  const rawBrand = raw.brand && typeof raw.brand === 'object' ? raw.brand : {};
  let logo = typeof rawBrand.logo === 'string' ? rawBrand.logo : defBrand.logo;
  // Migrate old huge inline base64 default JA logo or empty string cleanly
  if (logo === '' || logo === null) logo = '';
  else if (logo.startsWith('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAPoAAACl')) logo = '/assets/logo-ja.png';

  const bgRaw = raw.bgMusic && typeof raw.bgMusic === 'object' ? raw.bgMusic : {};

  return {
    t1: String(raw.t1 || 'Equipo 1').slice(0, 60),
    t2: String(raw.t2 || 'Equipo 2').slice(0, 60),
    c1: /^#[0-9a-f]{3,8}$/i.test(String(raw.c1 || '')) ? raw.c1 : '#1e40af',
    c2: /^#[0-9a-f]{3,8}$/i.test(String(raw.c2 || '')) ? raw.c2 : '#991b1b',
    maxErr: Math.max(1, Math.min(5, parseInt(raw.maxErr, 10) || 3)),
    dbl: Math.max(0, Math.min(99, parseInt(raw.dbl, 10) || 0)),
    rounds: Math.max(1, Math.min(500, parseInt(raw.rounds, 10) || 10)),
    randomize: raw.randomize !== false,
    gameMode: raw.gameMode === 'manual' ? 'manual' : 'buzzer',
    autoNextDelay: normalizeAutoNextDelay(raw.autoNextDelay),
    faceoffRebuttal: raw.faceoffRebuttal !== false,
    buzzerTieMs: Math.max(0, Math.min(500, Number.isFinite(Number(raw.buzzerTieMs)) ? Number(raw.buzzerTieMs) : 120)),
    buzzerTieMode: raw.buzzerTieMode === 'first' ? 'first' : 'random',
    revealSpeed: clampRevealSpeed(raw.revealSpeed),
    revealAnim: VALID_ANIMATIONS.includes(raw.revealAnim) ? raw.revealAnim : 'classic',
    soundOn: raw.soundOn !== false,
    vol: Number.isFinite(Number(raw.vol)) ? Math.max(0, Math.min(1, Number(raw.vol))) : 0.85,
    customAudio: raw.customAudio && typeof raw.customAudio === 'object' ? { ...raw.customAudio } : {},
    bgMusic: {
      enabled: !!bgRaw.enabled,
      name: String(bgRaw.name || ''),
      vol: Number.isFinite(Number(bgRaw.vol)) ? Math.max(0, Math.min(1, Number(bgRaw.vol))) : 0.35,
      hasFile: !!bgRaw.hasFile
    },
    preferredIp: String(raw.preferredIp || ''),
    lang,
    brand: {
      short: String(rawBrand.short || defBrand.short).slice(0, 24),
      title: String(rawBrand.title || defBrand.title).slice(0, 80),
      kicker: String(rawBrand.kicker || defBrand.kicker).slice(0, 80),
      subtitle: String(rawBrand.subtitle || defBrand.subtitle).slice(0, 100),
      logo
    }
  };
}

function createIdleGame() {
  return {
    qi: 0,
    pos: 0,
    order: [],
    maxRounds: 0,
    s1: 0,
    s2: 0,
    err: 0,
    pts: 0,
    rev: [],
    revPostRound: [],
    phase: 'idle', // idle | faceoff | playing | steal | awarded | finished
    paused: false,
    winner: null,
    winnerMode: 'auto',
    startedAt: null,
    roundStartedAt: null,
    roundOwner: null,
    activeTeam: null,
    stealTeam: null,
    awardedThisRound: false,
    lastAward: null,
    faceoff: null, // { starter, challenger, step: 1|2|'won', starterBestIndex: null|number, misses: [] }
    manualCoin: null,
    lastRevealFx: null
  };
}

function getOppTeam(team) {
  return Number(team) === 1 ? 2 : 1;
}

function getMultiplier(state) {
  const dbl = Number(state.cfg && state.cfg.dbl) || 0;
  const roundNum = (Number(state.g && state.g.pos) || 0) + 1;
  return dbl > 0 && roundNum === dbl ? 2 : 1;
}

function getRoundPot(state) {
  return (parseInt(state.g && state.g.pts, 10) || 0) * getMultiplier(state);
}

function getCurrentQuestion(state) {
  const g = state.g || {};
  if (!g.startedAt || g.phase === 'idle') return null;
  const qs = Array.isArray(state.qs) ? state.qs : [];
  if (!qs.length) return null;
  const order = Array.isArray(g.order) ? g.order : [];
  const pos = Math.max(0, Math.min(Number(g.pos) || 0, Math.max(0, order.length - 1)));
  const idx = order.length ? order[pos] : (Number(g.qi) || 0);
  return qs[idx] || null;
}

function getStableBoardKey(g) {
  return `r${g.roundStartedAt || 0}_p${Number(g.pos) || 0}`;
}

/**
 * Revela una respuesta según las reglas auténticas de 100 Mexicanos Dijeron.
 * Devuelve un objeto de resultado con efectos a disparar (`fxEvents`, `pointsAwarded`, etc.).
 */
function applyRevealAnswer(state, answerIndex) {
  const g = state.g;
  const q = getCurrentQuestion(state);
  if (!q || !Array.isArray(q.a) || answerIndex < 0 || answerIndex >= q.a.length) {
    return { ok: false, reason: 'invalid_answer' };
  }
  if (g.phase === 'idle' || g.phase === 'finished') {
    return { ok: false, reason: 'not_playing' };
  }
  if (!Array.isArray(g.rev)) g.rev = [];
  if (!Array.isArray(g.revPostRound)) g.revPostRound = [];
  if (g.rev.includes(answerIndex)) {
    return { ok: false, reason: 'already_revealed' };
  }

  const ans = q.a[answerIndex];
  const ansPts = parseInt(ans.v, 10) || 0;
  const boardKey = getStableBoardKey(g);
  const fxId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  g.rev.push(answerIndex);
  g.lastRevealFx = {
    id: fxId,
    index: answerIndex,
    key: boardKey,
    revealAnim: state.cfg.revealAnim || 'classic',
    revealSpeed: clampRevealSpeed(state.cfg.revealSpeed),
    postRound: g.phase === 'awarded',
    at: Date.now()
  };

  // === CASO CLAVE: RONDA YA CERRADA (post 3 tachas / robo / premio) ===
  // Regla real de 100 Mexicanos: se revelan manualmente las faltantes SIN sumar puntos.
  if (g.phase === 'awarded') {
    if (!g.revPostRound.includes(answerIndex)) g.revPostRound.push(answerIndex);
    return {
      ok: true,
      mode: 'post_round_reveal',
      answerIndex,
      pointsAdded: 0,
      allRevealed: g.rev.length >= q.a.length,
      sfx: 'correct'
    };
  }

  // En rondas activas (faceoff / playing / steal), sí suma al banco
  g.pts = (parseInt(g.pts, 10) || 0) + ansPts;

  // === FASE CARA A CARA (FACEOFF) ===
  if (g.phase === 'faceoff') {
    const active = Number(g.activeTeam) === 2 ? 2 : 1;
    const opp = getOppTeam(active);
    if (!g.faceoff) {
      g.faceoff = { starter: active, challenger: opp, step: 1, starterBestIndex: null, misses: [] };
    }
    const useRebuttal = state.cfg.faceoffRebuttal !== false;

    if (g.faceoff.step === 1) {
      // Si acierta la respuesta #1 (la más popular) o el modo rebote está desactivado, toma el control inmediato
      if (answerIndex === 0 || !useRebuttal || g.rev.length >= q.a.length) {
        g.roundOwner = active;
        g.activeTeam = active;
        g.stealTeam = opp;
        g.phase = 'playing';
        g.faceoff.step = 'won';
        g.faceoff.starterBestIndex = answerIndex;
      } else {
        // Acertó una respuesta (#2-#8): el rival tiene oportunidad de superarla
        g.faceoff.step = 2;
        g.faceoff.starterBestIndex = answerIndex;
        g.activeTeam = opp;
        g.stealTeam = opp;
        return {
          ok: true,
          mode: 'faceoff_rebuttal',
          answerIndex,
          pointsAdded: ansPts,
          starter: active,
          challenger: opp,
          sfx: 'correct'
        };
      }
    } else if (g.faceoff.step === 2) {
      // Turno del retador en el cara a cara
      const starter = Number(g.faceoff.starter) === 2 ? 2 : 1;
      const challenger = Number(g.faceoff.challenger) === 2 ? 2 : getOppTeam(starter);
      const starterBest = g.faceoff.starterBestIndex;
      // Si el primero falló (starterBest === null) o el retador saca una respuesta de MAYOR rango (menor índice)
      const winner = starterBest === null || answerIndex < starterBest ? challenger : starter;
      g.roundOwner = winner;
      g.activeTeam = winner;
      g.stealTeam = getOppTeam(winner);
      g.phase = 'playing';
      g.faceoff.step = 'won';
    }
  }

  // === FASE DE ROBO (STEAL) ===
  if (g.phase === 'steal') {
    const thief = Number(g.stealTeam || g.activeTeam) === 2 ? 2 : 1;
    const awarded = awardRoundPot(state, thief, 'stealCorrect');
    return {
      ok: true,
      mode: 'steal_won',
      answerIndex,
      pointsAdded: ansPts,
      awarded,
      sfx: 'stealPoints'
    };
  }

  // === TABLERO COMPLETADO ===
  if (g.rev.length >= q.a.length) {
    const owner = Number(g.roundOwner || g.activeTeam);
    if (owner === 1 || owner === 2) {
      const awarded = awardRoundPot(state, owner, 'completeBoard');
      return {
        ok: true,
        mode: 'board_completed',
        answerIndex,
        pointsAdded: ansPts,
        awarded,
        sfx: 'points'
      };
    }
  }

  return {
    ok: true,
    mode: 'revealed',
    answerIndex,
    pointsAdded: ansPts,
    sfx: 'correct'
  };
}

/**
 * Permite al moderador confirmar directamente que el equipo actual toma el tablero durante el cara a cara.
 */
function confirmFaceoffOwner(state, team) {
  const g = state.g;
  const chosen = Number(team) === 2 ? 2 : 1;
  g.roundOwner = chosen;
  g.activeTeam = chosen;
  g.stealTeam = getOppTeam(chosen);
  g.phase = 'playing';
  if (g.faceoff) g.faceoff.step = 'won';
  return { ok: true, owner: chosen };
}

/**
 * Regla clásica "Jugar o Pasar": permite ceder el tablero al otro equipo antes de acumular errores.
 */
function passBoardToOpponent(state) {
  const g = state.g;
  if (g.phase !== 'playing' || !g.roundOwner) return { ok: false, reason: 'not_playing' };
  const nextOwner = getOppTeam(g.roundOwner);
  g.roundOwner = nextOwner;
  g.activeTeam = nextOwner;
  g.stealTeam = getOppTeam(nextOwner);
  return { ok: true, owner: nextOwner };
}

function awardRoundPot(state, team, reason) {
  const g = state.g;
  const winnerTeam = Number(team) === 2 ? 2 : 1;
  if (g.awardedThisRound) return null;
  const pot = getRoundPot(state);
  if (pot > 0) {
    if (winnerTeam === 1) g.s1 += pot;
    else g.s2 += pot;
  }
  g.lastAward = {
    team: pot > 0 ? winnerTeam : null,
    pts: pot,
    reason: reason || 'auto',
    at: Date.now()
  };
  g.pts = 0;
  g.phase = 'awarded';
  g.activeTeam = null;
  g.awardedThisRound = true;
  return g.lastAward;
}

/**
 * Registra una tacha (X) según las reglas reales de 100 Mexicanos Dijeron.
 */
function applyAddStrike(state) {
  const g = state.g;
  if (g.phase === 'idle' || g.phase === 'awarded' || g.phase === 'finished') {
    return { ok: false, reason: 'round_closed' };
  }

  // === CARA A CARA (X no suma al contador de 3 tachas) ===
  if (g.phase === 'faceoff') {
    const active = Number(g.activeTeam) === 2 ? 2 : 1;
    const opp = getOppTeam(active);
    if (!g.faceoff) {
      g.faceoff = { starter: active, challenger: opp, step: 1, starterBestIndex: null, misses: [] };
    }
    if (!Array.isArray(g.faceoff.misses)) g.faceoff.misses = [];
    g.faceoff.misses.push(active);

    // Si el equipo 1 ya acertó una respuesta y el equipo 2 falla el intento de superarla -> gana el 1 y juega
    if (g.faceoff.step === 2 && g.faceoff.starterBestIndex !== null) {
      const winner = Number(g.faceoff.starter) === 2 ? 2 : 1;
      g.roundOwner = winner;
      g.activeTeam = winner;
      g.stealTeam = getOppTeam(winner);
      g.phase = 'playing';
      g.faceoff.step = 'won';
      return {
        ok: true,
        mode: 'faceoff_rebuttal_missed',
        bigXCount: 1,
        owner: winner,
        sfx: 'x'
      };
    }

    // Si el primero falló, rebota al rival; si ambos fallaron, rebota de regreso (como en el programa real)
    if (g.faceoff.step === 1) {
      g.faceoff.step = 2;
      g.activeTeam = opp;
      return {
        ok: true,
        mode: 'faceoff_rebound',
        bigXCount: 1,
        nextTeam: opp,
        sfx: 'x'
      };
    }

    // Ambos fallaron en cara a cara -> rebote continuo al siguiente turno (no cierra la ronda a la fuerza)
    g.faceoff.step = 1;
    g.faceoff.starter = opp;
    g.faceoff.challenger = active;
    g.activeTeam = opp;
    return {
      ok: true,
      mode: 'faceoff_both_missed_continue',
      bigXCount: 1,
      nextTeam: opp,
      sfx: 'x'
    };
  }

  // === MODO ROBO: 1 fallo devuelve los puntos al equipo dueño original ===
  if (g.phase === 'steal') {
    const owner = Number(g.roundOwner || getOppTeam(g.stealTeam || g.activeTeam || 1)) === 2 ? 2 : 1;
    const awarded = awardRoundPot(state, owner, 'stealFailed');
    return {
      ok: true,
      mode: 'steal_failed',
      bigXCount: 1,
      awarded,
      sfx: 'maxX'
    };
  }

  // === RONDA NORMAL (PLAYING): suma 1 tacha hasta maxErr (3) ===
  const maxErr = Math.max(1, parseInt(state.cfg.maxErr, 10) || 3);
  if (g.err >= maxErr) {
    return { ok: false, reason: 'max_errors_reached' };
  }

  g.err = (parseInt(g.err, 10) || 0) + 1;
  const reachedMax = g.err >= maxErr;

  if (reachedMax) {
    const owner = Number(g.roundOwner || g.activeTeam) || null;
    const thief = owner ? getOppTeam(owner) : null;
    g.roundOwner = owner;
    g.stealTeam = thief;
    g.activeTeam = thief;
    g.phase = 'steal';
    return {
      ok: true,
      mode: 'max_strikes_steal',
      bigXCount: g.err,
      owner,
      thief,
      sfx: 'maxX'
    };
  }

  return {
    ok: true,
    mode: 'strike',
    bigXCount: g.err,
    sfx: 'x'
  };
}

/**
 * Genera el estado seguro para la Pantalla Pública (sin filtrar respuestas ocultas ni banco completo).
 */
function buildPublicState(state) {
  const cfg = normalizeConfig(state.cfg || {});
  const g = state.g || createIdleGame();
  const questions = Array.isArray(state.qs) ? state.qs : [];
  const order = Array.isArray(g.order) ? g.order : [];
  const pos = Math.max(0, Math.min(Number(g.pos) || 0, Math.max(0, order.length - 1)));
  const selectedIdx = order.length ? order[pos] : (Number(g.qi) || 0);
  const active = g.startedAt && g.phase !== 'idle' && questions[selectedIdx] ? questions[selectedIdx] : null;
  const revSet = new Set(Array.isArray(g.rev) ? g.rev : []);
  const postSet = new Set(Array.isArray(g.revPostRound) ? g.revPostRound : []);

  const visibleQuestion = active
    ? {
        q: active.q,
        a: Array.isArray(active.a)
          ? active.a.map((ans, idx) =>
              revSet.has(idx)
                ? { t: ans.t, v: ans.v, postRound: postSet.has(idx) }
                : { t: '', v: 0, postRound: false }
            )
          : []
      }
    : null;

  return {
    cfg: {
      t1: cfg.t1,
      t2: cfg.t2,
      c1: cfg.c1,
      c2: cfg.c2,
      maxErr: cfg.maxErr,
      dbl: cfg.dbl,
      rounds: cfg.rounds,
      gameMode: cfg.gameMode,
      autoNextDelay: cfg.autoNextDelay,
      revealSpeed: cfg.revealSpeed,
      revealAnim: cfg.revealAnim,
      soundOn: cfg.soundOn,
      vol: cfg.vol,
      customAudio: cfg.customAudio,
      bgMusic: cfg.bgMusic,
      lang: cfg.lang,
      brand: cfg.brand
    },
    question: visibleQuestion,
    totalRounds: order.length || Math.min(cfg.rounds, questions.length) || 0,
    g: {
      pos,
      maxRounds: g.maxRounds || order.length,
      s1: g.s1 || 0,
      s2: g.s2 || 0,
      err: g.err || 0,
      pts: g.pts || 0,
      rev: Array.from(revSet),
      revPostRound: Array.from(postSet),
      phase: g.phase || 'idle',
      paused: !!g.paused,
      winner: g.winner || null,
      winnerMode: g.winnerMode || 'auto',
      startedAt: g.startedAt || null,
      roundStartedAt: g.roundStartedAt || null,
      roundOwner: g.roundOwner || null,
      activeTeam: g.activeTeam || null,
      stealTeam: g.stealTeam || null,
      awardedThisRound: !!g.awardedThisRound,
      lastAward: g.lastAward || null,
      faceoff: g.faceoff || null,
      manualCoin: g.manualCoin || null,
      lastRevealFx: g.lastRevealFx || null
    },
    syncAt: Date.now()
  };
}

function buildPhoneConfig(state) {
  const cfg = normalizeConfig((state && state.cfg) || {});
  return {
    t1: cfg.t1,
    t2: cfg.t2,
    c1: cfg.c1,
    c2: cfg.c2,
    lang: cfg.lang,
    brand: cfg.brand
  };
}

module.exports = {
  VALID_ANIMATIONS,
  ALLOWED_AUTO_NEXT,
  getDefaultBrand,
  normalizeAutoNextDelay,
  clampRevealSpeed,
  normalizeConfig,
  createIdleGame,
  getOppTeam,
  getMultiplier,
  getRoundPot,
  getCurrentQuestion,
  getStableBoardKey,
  applyRevealAnswer,
  confirmFaceoffOwner,
  passBoardToOpponent,
  awardRoundPot,
  applyAddStrike,
  buildPublicState,
  buildPhoneConfig
};
