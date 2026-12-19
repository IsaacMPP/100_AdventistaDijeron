const assert = require('assert');
const {
  normalizeConfig,
  createIdleGame,
  applyRevealAnswer,
  applyAddStrike,
  confirmFaceoffOwner,
  passBoardToOpponent,
  buildPublicState
} = require('../src/server/gameEngine');

function makeTestState(overrides = {}) {
  const cfg = normalizeConfig({
    t1: 'Águilas',
    t2: 'Leones',
    maxErr: 3,
    dbl: 0,
    rounds: 3,
    gameMode: 'manual',
    faceoffRebuttal: true,
    ...overrides
  });
  const qs = [
    {
      id: 1,
      q: 'Personaje bíblico de fe',
      a: [
        { t: 'Moisés', v: 35 },
        { t: 'José', v: 25 },
        { t: 'Daniel', v: 20 },
        { t: 'Ester', v: 12 },
        { t: 'David', v: 8 }
      ]
    }
  ];
  const g = {
    ...createIdleGame(),
    qi: 0,
    pos: 0,
    order: [0],
    maxRounds: 1,
    phase: 'faceoff',
    startedAt: Date.now(),
    roundStartedAt: Date.now(),
    activeTeam: 1,
    stealTeam: 2,
    faceoff: { starter: 1, challenger: 2, step: 1, starterBestIndex: null, misses: [] }
  };
  return { cfg, qs, g };
}

console.log('Ejecutando pruebas de reglas oficiales de 100 Mexicanos / Adventistas Dijeron...');

// TEST 1: Cara a cara - acierto #1 toma control inmediato
{
  const st = makeTestState();
  const r = applyRevealAnswer(st, 0);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(st.g.phase, 'playing');
  assert.strictEqual(st.g.roundOwner, 1);
  assert.strictEqual(st.g.pts, 35);
  console.log('  OK 1. Cara a cara: respuesta #1 da control inmediato');
}

// TEST 2: Cara a cara - acierto #3 permite rebote del rival y el rival gana con #2
{
  const st = makeTestState();
  const r1 = applyRevealAnswer(st, 2); // Daniel (20)
  assert.strictEqual(r1.mode, 'faceoff_rebuttal');
  assert.strictEqual(st.g.phase, 'faceoff');
  assert.strictEqual(st.g.activeTeam, 2);

  const r2 = applyRevealAnswer(st, 1); // José (25) > Daniel (20)
  assert.strictEqual(r2.ok, true);
  assert.strictEqual(st.g.phase, 'playing');
  assert.strictEqual(st.g.roundOwner, 2);
  assert.strictEqual(st.g.pts, 45);
  console.log('  OK 2. Cara a cara: respuesta superior del rival gana control');
}

// TEST 3: Cara a cara - acierto #2, rival falla -> equipo 1 toma control sin tachas
{
  const st = makeTestState();
  applyRevealAnswer(st, 1); // Equipo 1 acierta #2
  const r2 = applyAddStrike(st); // Equipo 2 falla
  assert.strictEqual(r2.mode, 'faceoff_rebuttal_missed');
  assert.strictEqual(st.g.phase, 'playing');
  assert.strictEqual(st.g.roundOwner, 1);
  assert.strictEqual(st.g.err, 0);
  console.log('  OK 3. Cara a cara: fallo del rival confirma turno sin sumar tachas');
}

// TEST 4: 3 tachas -> Modo Robo -> Robo FALLIDO -> revelar respuestas faltantes SIN sumar puntos
{
  const st = makeTestState();
  applyRevealAnswer(st, 0); // 35 pts, Equipo 1 juega
  assert.strictEqual(st.g.phase, 'playing');

  const x1 = applyAddStrike(st);
  assert.strictEqual(x1.bigXCount, 1);
  assert.strictEqual(st.g.err, 1);

  const x2 = applyAddStrike(st);
  assert.strictEqual(x2.bigXCount, 2);
  assert.strictEqual(st.g.err, 2);

  const x3 = applyAddStrike(st);
  assert.strictEqual(x3.mode, 'max_strikes_steal');
  assert.strictEqual(x3.bigXCount, 3);
  assert.strictEqual(st.g.phase, 'steal');
  assert.strictEqual(st.g.stealTeam, 2);

  // Equipo 2 falla el robo -> puntos (35) regresan a Equipo 1
  const xSteal = applyAddStrike(st);
  assert.strictEqual(xSteal.mode, 'steal_failed');
  assert.strictEqual(st.g.phase, 'awarded');
  assert.strictEqual(st.g.s1, 35);
  assert.strictEqual(st.g.s2, 0);
  assert.strictEqual(st.g.pts, 0);

  // REGLA CLAVE: Ahora revelar las 4 respuestas faltantes MANUALMENTE SIN SUMAR PUNTOS
  for (const idx of [1, 2, 3, 4]) {
    const rev = applyRevealAnswer(st, idx);
    assert.strictEqual(rev.ok, true, `Debe poder revelar respuesta ${idx} tras cerrar ronda`);
    assert.strictEqual(rev.mode, 'post_round_reveal');
    assert.strictEqual(rev.pointsAdded, 0);
    assert.strictEqual(st.g.s1, 35, 'No debe modificar marcador Equipo 1');
    assert.strictEqual(st.g.s2, 0, 'No debe modificar marcador Equipo 2');
    assert.strictEqual(st.g.pts, 0, 'No debe sumar al banco');
  }
  assert.strictEqual(st.g.rev.length, 5);
  assert.deepStrictEqual(st.g.revPostRound, [1, 2, 3, 4]);
  console.log('  OK 4. 3 tachas + robo fallido + revelado manual de TODAS las faltantes SIN sumar puntos');
}

// TEST 5: 3 tachas -> Robo EXITOSO -> revelar faltantes SIN sumar puntos
{
  const st = makeTestState();
  applyRevealAnswer(st, 0); // 35 pts
  applyAddStrike(st);
  applyAddStrike(st);
  applyAddStrike(st);
  assert.strictEqual(st.g.phase, 'steal');

  // Equipo 2 roba acertando respuesta #2 (25 pts -> banco total 60 pts para Equipo 2)
  const stealWin = applyRevealAnswer(st, 1);
  assert.strictEqual(stealWin.mode, 'steal_won');
  assert.strictEqual(st.g.phase, 'awarded');
  assert.strictEqual(st.g.s1, 0);
  assert.strictEqual(st.g.s2, 60);

  // Revelar las 3 faltantes sin sumar puntos
  const rev3 = applyRevealAnswer(st, 2);
  const rev4 = applyRevealAnswer(st, 3);
  const rev5 = applyRevealAnswer(st, 4);
  assert.strictEqual(rev3.mode, 'post_round_reveal');
  assert.strictEqual(rev4.mode, 'post_round_reveal');
  assert.strictEqual(rev5.allRevealed, true);
  assert.strictEqual(st.g.s2, 60);
  assert.strictEqual(st.g.pts, 0);
  console.log('  OK 5. 3 tachas + robo exitoso + revelado manual de faltantes SIN sumar puntos');
}

// TEST 6: Ronda doble multiplica los puntos correctamente y pasar tablero funciona
{
  const st = makeTestState({ dbl: 1 });
  applyRevealAnswer(st, 0); // 35 pts
  const passRes = passBoardToOpponent(st);
  assert.strictEqual(passRes.ok, true);
  assert.strictEqual(st.g.roundOwner, 2);
  applyRevealAnswer(st, 1);
  applyRevealAnswer(st, 2);
  applyRevealAnswer(st, 3);
  const last = applyRevealAnswer(st, 4); // completa tablero (100 * 2 = 200)
  assert.strictEqual(last.mode, 'board_completed');
  assert.strictEqual(st.g.s2, 200);
  console.log('  OK 6. Ronda doble (x2) y regla Jugar/Pasar verificadas');
}

// TEST 7: Estado público nunca filtra respuestas ocultas y conserva clave de animación estable
{
  const st = makeTestState();
  applyRevealAnswer(st, 0);
  const pub = buildPublicState(st);
  assert.strictEqual(pub.question.a[0].t, 'Moisés');
  assert.strictEqual(pub.question.a[1].t, '');
  assert.strictEqual(pub.question.a[1].v, 0);
  assert.strictEqual(pub.g.lastRevealFx.key, `r${st.g.roundStartedAt}_p0`);
  console.log('  OK 7. Seguridad de pantalla pública y clave de animación estable verificadas');
}

// TEST 8: Confirmación manual de cara a cara y rebote continuo cuando ambos fallan
{
  const st = makeTestState();
  const m1 = applyAddStrike(st);
  assert.strictEqual(m1.mode, 'faceoff_rebound');
  assert.strictEqual(st.g.activeTeam, 2);
  const m2 = applyAddStrike(st);
  assert.strictEqual(m2.mode, 'faceoff_both_missed_continue');
  assert.strictEqual(st.g.phase, 'faceoff');
  assert.strictEqual(st.g.activeTeam, 1);
  confirmFaceoffOwner(st, 2);
  assert.strictEqual(st.g.phase, 'playing');
  assert.strictEqual(st.g.roundOwner, 2);
  console.log('  OK 8. Rebote continuo en cara a cara y confirmación manual verificados');
}

console.log('\nTODAS LAS PRUEBAS DEL MOTOR DE REGLAS PASARON (8/8).');
