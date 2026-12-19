# 100 Adventistas Dijeron v4.0

Aplicación de escritorio (Windows y macOS) con servidor Wi-Fi integrado para jugar **100 Adventistas Dijeron** con las **reglas oficiales de 100 Mexicanos Dijeron**, tanto **con botonera en celulares** como **sin botonera (manual / volado 3D)**.

## Reglas implementadas
- **Cara a cara (Face-off)**:
  - Respuesta #1 da control inmediato del tablero.
  - Respuestas #2–#8 permiten rebote del equipo rival para superarla (configurable en Configuración).
  - Los fallos en cara a cara muestran X gigante sin sumar tachas al contador de 3.
  - Botón **⇄ Pasar tablero al rival** (regla *Jugar o Pasar*).
- **3 Tachas y Robo**:
  - Cada error muestra **1 X, 2 X o 3 X gigantes animadas** en la Pantalla Pública.
  - Al llegar a 3 tachas se activa automáticamente **Modo Robo** para el equipo contrario.
  - Si el rival acierta, roba todo el banco; si falla, los puntos regresan al equipo dueño.
- **Revelado post-ronda SIN puntos (como en el programa real)**:
  - Al cerrarse una ronda (tras 3 tachas + robo o premio manual), **todas las respuestas faltantes permanecen habilitadas** para revelarlas manualmente una por una (o con **👁 Revelar todas las faltantes**) con animación y sonido **sin sumar puntos** antes de pasar a **▶ Siguiente Pregunta**.

## Comandos de desarrollo y compilación

```bash
# Instalar dependencias
npm install

# Ejecutar pruebas automatizadas de reglas
npm test

# Ejecutar aplicación de escritorio en desarrollo
npm start

# Ejecutar solo el servidor web local (sin Electron)
npm run server

# Compilar instalador de Windows (.exe NSIS + Portable .exe)
npm run dist:win

# Compilar instalador de macOS (.dmg Apple Silicon + Intel) — ejecutar en Mac o vía GitHub Actions
npm run dist:mac
```

## Compilación automática para macOS y Windows
El archivo `.github/workflows/build-installers.yml` compila en paralelo los instaladores de **Windows (`.exe`)** y **macOS (`.dmg` arm64 + x64)** al subir el repositorio a GitHub y ejecutar el workflow.

> **Nota sobre seguridad en primera ejecución (sin certificado comercial):**
> - **Windows SmartScreen**: clic en *Más información* → *Ejecutar de todas formas*.
> - **macOS Gatekeeper**: clic derecho sobre la app en *Aplicaciones* → *Abrir* (o *Configuración del Sistema → Privacidad y Seguridad → Abrir de todos modos*).
