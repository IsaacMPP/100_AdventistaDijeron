const { app, BrowserWindow, Menu, ipcMain, screen, shell } = require('electron');
const path = require('path');
const { createGameServer } = require('../src/server');

let mainWindow = null;
let publicWindow = null;
let gameServer = null;
let serverInfo = null;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function getAppIconPath() {
  const ext = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  return path.join(__dirname, '..', 'build', ext);
}

function openOrFocusPublicWindow(preferExternalDisplay = true) {
  if (!serverInfo) return;
  if (publicWindow && !publicWindow.isDestroyed()) {
    if (publicWindow.isMinimized()) publicWindow.restore();
    publicWindow.focus();
    return;
  }

  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  const external = preferExternalDisplay
    ? displays.find((d) => d.id !== primary.id)
    : null;

  const bounds = external
    ? {
        x: external.bounds.x,
        y: external.bounds.y,
        width: external.bounds.width,
        height: external.bounds.height,
        fullscreen: true
      }
    : {
        width: 1280,
        height: 760,
        fullscreen: false
      };

  publicWindow = new BrowserWindow({
    ...bounds,
    title: 'Pantalla Pública — 100 Adventistas Dijeron',
    icon: getAppIconPath(),
    backgroundColor: '#060d19',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  publicWindow.loadURL(`http://localhost:${serverInfo.port}/publico`);
  publicWindow.on('closed', () => {
    publicWindow = null;
  });
}

function buildAppMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ label: app.name, submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'quit' }] }] : []),
    {
      label: 'Juego',
      submenu: [
        {
          label: 'Abrir Pantalla Pública (auto-proyector)',
          accelerator: 'CmdOrCtrl+P',
          click: () => openOrFocusPublicWindow(true)
        },
        {
          label: 'Abrir Pantalla Pública en ventana',
          click: () => openOrFocusPublicWindow(false)
        },
        { type: 'separator' },
        {
          label: 'Abrir carpeta de datos y respaldos',
          click: () => shell.openPath(path.join(app.getPath('userData'), 'datos'))
        },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit', label: 'Salir' }
      ]
    },
    {
      label: 'Ver',
      submenu: [
        { role: 'reload', label: 'Recargar' },
        { role: 'togglefullscreen', label: 'Pantalla completa' },
        { type: 'separator' },
        { role: 'zoomIn', label: 'Acercar' },
        { role: 'zoomOut', label: 'Alejar' },
        { role: 'resetZoom', label: 'Zoom 100%' }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createMainWindow() {
  const rootDir = path.join(__dirname, '..');
  const dataDir = path.join(app.getPath('userData'), 'datos');

  gameServer = createGameServer({
    rootDir,
    dataDir,
    defaultQuestionsPath: path.join(rootDir, 'datos', 'default-questions.json'),
    versionPath: path.join(rootDir, 'version.json'),
    port: Number(process.env.PORT) || 3000
  });

  serverInfo = await gameServer.start(Number(process.env.PORT) || 3000, 10);

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 680,
    title: '100 Adventistas Dijeron — Panel de Control',
    icon: getAppIconPath(),
    backgroundColor: '#060d19',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  buildAppMenu();
  mainWindow.loadURL(`http://localhost:${serverInfo.port}/`);

  mainWindow.on('closed', () => {
    mainWindow = null;
    if (publicWindow && !publicWindow.isDestroyed()) {
      publicWindow.close();
    }
  });
}

ipcMain.on('open-public-window', () => {
  openOrFocusPublicWindow(true);
});

app.whenReady().then(createMainWindow).catch((err) => {
  console.error('Error iniciando aplicación:', err);
  app.quit();
});

app.on('window-all-closed', () => {
  app.quit();
});

let shuttingDown = false;
app.on('before-quit', async (e) => {
  if (shuttingDown || !gameServer) return;
  shuttingDown = true;
  e.preventDefault();
  try {
    await gameServer.stop();
  } catch (_) {}
  app.exit(0);
});
