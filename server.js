const path = require('path');
const { createGameServer } = require('./src/server');

const instance = createGameServer({
  rootDir: __dirname,
  port: Number(process.env.PORT) || 3000
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.once(sig, async () => {
    await instance.stop();
    process.exit(0);
  });
}

instance
  .start()
  .then(({ port, pin, network }) => {
    const local = `http://localhost:${port}`;
    const lan = network.preferred || local;
    console.log('');
    console.log('==================================================================');
    console.log('  100 Adventistas Dijeron v4.0  |  Servidor local listo');
    console.log('==================================================================');
    console.log(`  Panel Principal : ${local}`);
    console.log(`  Pantalla Pública: ${local}/publico`);
    console.log(`  Red local Wi-Fi : ${lan}`);
    console.log(`  PIN Tableta/iPad: ${pin}`);
    console.log(`  Botonera Eq. 1  : ${lan}/equipo1`);
    console.log(`  Botonera Eq. 2  : ${lan}/equipo2`);
    console.log('==================================================================');
    console.log('');
  })
  .catch((err) => {
    console.error('Error al iniciar el servidor:', err.message);
    process.exit(1);
  });
