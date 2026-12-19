const assert = require('assert');
const { BuzzerManager } = require('../src/server/buzzerManager');

function createHarness(tieMode = 'random', tieMs = 80) {
  const broadcasts = [];
  const fakeSockets = new Map();
  const fakeIo = {
    emit: (ev, payload) => broadcasts.push({ ev, payload }),
    sockets: { sockets: fakeSockets }
  };
  const makeSocket = (id, role = 'buzzer') => {
    const s = { id, data: { role }, events: [], emit(ev, p) { this.events.push({ ev, p }); } };
    fakeSockets.set(id, s);
    return s;
  };
  const bm = new BuzzerManager(fakeIo, () => ({
    cfg: { t1: 'Equipo 1', t2: 'Equipo 2', c1: '#1e40af', c2: '#991b1b', gameMode: 'buzzer', buzzerTieMode: tieMode, buzzerTieMs: tieMs }
  }));
  bm.applyConfig({ gameMode: 'buzzer', buzzerTieMode: tieMode, buzzerTieMs: tieMs });
  const s1 = makeSocket('sock1');
  const s2 = makeSocket('sock2');
  bm.markTeamOnline(1, 'sock1', 'cid_1');
  bm.markTeamOnline(2, 'sock2', 'cid_2');
  return { bm, s1, s2, broadcasts };
}

async function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function run() {
  console.log('Ejecutando pruebas de BuzzerManager (Equipo 1 vs Equipo 2 + Empate Justo)...');

  // TEST 1: Equipo 2 gana limpiamente en múltiples rondas cuando presiona primero
  {
    const { bm, s1, s2, broadcasts } = createHarness('random', 50);
    await wait(20);
    for (let round = 1; round <= 5; round++) {
      bm.resetBuzzer();
      broadcasts.length = 0;
      s1.events.length = 0;
      s2.events.length = 0;

      bm.handlePress(s2, { team: 2, clientId: 'cid_2' });
      // Verificar que NO se bloqueó globalmente a Equipo 1 durante la ventana justa
      const globalLock = broadcasts.find((e) => e.ev === 'buzzer_locked');
      assert.strictEqual(globalLock, undefined, 'No debe bloquear globalmente al rival durante la ventana tieMs');
      assert.ok(s2.events.some((e) => e.ev === 'buzzer_locked'), 'Sí debe bloquear localmente al equipo que ya presionó');

      await wait(80);
      const winEv = broadcasts.find((e) => e.ev === 'buzzer_winner');
      assert.ok(winEv, `Ronda ${round}: debe emitir buzzer_winner`);
      assert.strictEqual(winEv.payload.team, 2, `Ronda ${round}: Equipo 2 debe ganar cuando presiona primero`);
    }
    bm.destroy();
    console.log('  OK 1. Equipo 2 gana 5/5 rondas al presionar primero y no bloquea prematuramente al rival');
  }

  // TEST 2: Alternancia de ganadores entre Equipo 1 y Equipo 2 por ronda
  {
    const { bm, s1, s2, broadcasts } = createHarness('first', 0);
    await wait(20);
    const sequence = [2, 1, 2, 2, 1, 2];
    for (const expectedTeam of sequence) {
      bm.resetBuzzer();
      broadcasts.length = 0;
      const sock = expectedTeam === 2 ? s2 : s1;
      bm.handlePress(sock, { team: expectedTeam, clientId: `cid_${expectedTeam}` });
      const winEv = broadcasts.find((e) => e.ev === 'buzzer_winner');
      assert.ok(winEv);
      assert.strictEqual(winEv.payload.team, expectedTeam);
    }
    bm.destroy();
    console.log('  OK 2. Alternancia exacta [2,1,2,2,1,2] en modo primero inmediato (0 ms)');
  }

  // TEST 3: Empate técnico justo (Equipo 1 t=0, Equipo 2 t=10ms dentro de ventana 60ms) -> distribución balanceada
  {
    const { bm, s1, s2, broadcasts } = createHarness('random', 40);
    await wait(15);
    let wins1 = 0;
    let wins2 = 0;
    const trials = 40;
    for (let i = 0; i < trials; i++) {
      bm.resetBuzzer();
      broadcasts.length = 0;
      bm.handlePress(s1, { team: 1, clientId: 'cid_1' });
      bm.handlePress(s2, { team: 2, clientId: 'cid_2' });
      await wait(55);
      const winEv = broadcasts.find((e) => e.ev === 'buzzer_winner');
      assert.ok(winEv && winEv.payload.tie === true, 'Debe marcar tie: true cuando ambos entran en la ventana');
      if (winEv.payload.team === 1) wins1++;
      else if (winEv.payload.team === 2) wins2++;
    }
    assert.ok(wins1 > 5 && wins2 > 5, `Empate justo debe repartir victorias entre ambos equipos (obtenido Eq1=${wins1}, Eq2=${wins2})`);
    bm.destroy();
    console.log(`  OK 3. Empate justo balanceado en ${trials} rondas (Equipo 1: ${wins1}, Equipo 2: ${wins2})`);
  }

  console.log('\nTODAS LAS PRUEBAS DE BOTONERAS PASARON (3/3).');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
