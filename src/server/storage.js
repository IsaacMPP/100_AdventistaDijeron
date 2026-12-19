const fs = require('fs');
const path = require('path');

const ALLOWED_AUDIO_SLOTS = new Set([
  'correct',
  'x',
  'maxX',
  'win',
  'steal',
  'points',
  'stealPoints',
  'buzzerReady',
  'buzzerLock',
  'buzzerWinner',
  'buzzerDisconnect',
  'roundStart',
  'bg_music'
]);

const MIME_TO_EXT = {
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/wave': '.wav',
  'audio/ogg': '.ogg',
  'audio/webm': '.webm',
  'audio/mp4': '.m4a',
  'audio/aac': '.aac'
};

const EXT_TO_MIME = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.webm': 'audio/webm',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac'
};

class GameStorage {
  constructor(dataDir, defaultQuestionsPath) {
    this.dataDir = dataDir;
    this.defaultQuestionsPath = defaultQuestionsPath;
    this.stateFile = path.join(dataDir, 'partida.json');
    this.backupFile = path.join(dataDir, 'partida.anterior.json');
    this.audioDir = path.join(dataDir, 'audio');
    this.audioManifestFile = path.join(this.audioDir, 'manifest.json');
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.audioDir, { recursive: true });
  }

  loadDefaultQuestions() {
    try {
      const raw = fs.readFileSync(this.defaultQuestionsPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length) return parsed;
    } catch (_) {}
    return [
      {
        id: 1,
        q: 'Menciona un personaje bíblico que inspire fe',
        a: [
          { t: 'Moisés', v: 35 },
          { t: 'José', v: 25 },
          { t: 'Daniel', v: 18 },
          { t: 'Ester', v: 12 },
          { t: 'David', v: 10 }
        ]
      }
    ];
  }

  readStateFile(filePath) {
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      if (raw.length > 15 * 1024 * 1024) return null;
      const data = JSON.parse(raw);
      if (
        data &&
        (data.format === '100ad-server-v1' || data.format === '100ad-server-v2') &&
        data.state &&
        Array.isArray(data.state.qs) &&
        data.state.cfg &&
        data.state.g
      ) {
        return data.state;
      }
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn('No se pudo leer estado guardado:', err.message);
    }
    return null;
  }

  loadState() {
    return this.readStateFile(this.stateFile) || this.readStateFile(this.backupFile);
  }

  saveState(state) {
    if (!state) return false;
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      const temp = `${this.stateFile}.tmp`;
      const payload = JSON.stringify({
        format: '100ad-server-v2',
        savedAt: new Date().toISOString(),
        state
      });
      fs.writeFileSync(temp, payload, { encoding: 'utf8', mode: 0o600 });
      if (fs.existsSync(this.stateFile)) {
        try {
          fs.copyFileSync(this.stateFile, this.backupFile);
        } catch (_) {}
      }
      fs.renameSync(temp, this.stateFile);
      return true;
    } catch (err) {
      console.error('Error guardando partida.json:', err.message);
      return false;
    }
  }

  readAudioManifest() {
    try {
      const raw = fs.readFileSync(this.audioManifestFile, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const clean = {};
        for (const slot of Object.keys(parsed)) {
          if (!ALLOWED_AUDIO_SLOTS.has(slot)) continue;
          const entry = parsed[slot];
          if (entry && entry.file && fs.existsSync(path.join(this.audioDir, entry.file))) {
            clean[slot] = entry;
          }
        }
        return clean;
      }
    } catch (_) {}
    return {};
  }

  saveAudioManifest(manifest) {
    fs.mkdirSync(this.audioDir, { recursive: true });
    const temp = `${this.audioManifestFile}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(manifest, null, 2), 'utf8');
    fs.renameSync(temp, this.audioManifestFile);
  }

  saveAudioSlot(slot, buffer, originalName, mimeType) {
    if (!ALLOWED_AUDIO_SLOTS.has(slot)) throw new Error('Slot de audio no permitido.');
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new Error('Archivo de audio vacío.');
    if (buffer.length > 20 * 1024 * 1024) throw new Error('El archivo de audio supera el límite de 20 MB.');

    const manifest = this.readAudioManifest();
    // Remove previous file for this slot if different
    if (manifest[slot] && manifest[slot].file) {
      const oldPath = path.join(this.audioDir, manifest[slot].file);
      try { if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath); } catch (_) {}
    }

    const rawExt = path.extname(String(originalName || '')).toLowerCase();
    const ext = EXT_TO_MIME[rawExt] ? rawExt : (MIME_TO_EXT[String(mimeType || '').toLowerCase()] || '.mp3');
    const safeMime = EXT_TO_MIME[ext] || 'audio/mpeg';
    const fileName = `${slot}${ext}`;
    fs.writeFileSync(path.join(this.audioDir, fileName), buffer);

    manifest[slot] = {
      slot,
      file: fileName,
      name: String(originalName || fileName).slice(0, 180),
      mime: safeMime,
      size: buffer.length,
      updatedAt: Date.now()
    };
    this.saveAudioManifest(manifest);
    return manifest[slot];
  }

  deleteAudioSlot(slot) {
    if (!ALLOWED_AUDIO_SLOTS.has(slot)) return false;
    const manifest = this.readAudioManifest();
    if (manifest[slot] && manifest[slot].file) {
      const p = path.join(this.audioDir, manifest[slot].file);
      try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch (_) {}
      delete manifest[slot];
      this.saveAudioManifest(manifest);
      return true;
    }
    return false;
  }

  getAudioFile(slot) {
    if (!ALLOWED_AUDIO_SLOTS.has(slot)) return null;
    const manifest = this.readAudioManifest();
    const entry = manifest[slot];
    if (!entry || !entry.file) return null;
    const fullPath = path.join(this.audioDir, entry.file);
    if (!fs.existsSync(fullPath)) return null;
    return { ...entry, fullPath };
  }

  exportAudiosAsDataUrls(maxTotalBytes = 30 * 1024 * 1024) {
    const manifest = this.readAudioManifest();
    let total = 0;
    const out = [];
    for (const slot of Object.keys(manifest)) {
      const entry = manifest[slot];
      const fullPath = path.join(this.audioDir, entry.file);
      if (!fs.existsSync(fullPath)) continue;
      const buf = fs.readFileSync(fullPath);
      total += buf.length;
      if (total > maxTotalBytes) {
        throw new Error('Los audios personalizados superan 30 MB en total.');
      }
      out.push({
        key: slot === 'bg_music' ? 'bg_music' : `sfx_${slot}`,
        slot,
        name: entry.name,
        type: entry.mime,
        data: `data:${entry.mime};base64,${buf.toString('base64')}`
      });
    }
    return out;
  }

  restoreAudiosFromDataUrls(items, maxTotalBytes = 30 * 1024 * 1024) {
    if (!Array.isArray(items)) return [];
    const prepared = [];
    let total = 0;
    for (const item of items) {
      if (!item || typeof item.data !== 'string') continue;
      const slot = item.slot || (item.key === 'bg_music' ? 'bg_music' : String(item.key || '').replace(/^sfx_/, ''));
      if (!ALLOWED_AUDIO_SLOTS.has(slot)) continue;
      const m = /^data:(audio\/[a-z0-9.+-]+|application\/octet-stream);base64,([a-zA-Z0-9+/=]+)$/i.exec(item.data);
      if (!m) continue;
      const buf = Buffer.from(m[2], 'base64');
      total += buf.length;
      if (total > maxTotalBytes) throw new Error('Los audios del respaldo exceden 30 MB.');
      prepared.push({ slot, buf, name: item.name || `${slot}.mp3`, mime: m[1] });
    }
    // Clear old audio slots then write validated ones
    const existing = this.readAudioManifest();
    for (const slot of Object.keys(existing)) this.deleteAudioSlot(slot);
    const saved = [];
    for (const p of prepared) {
      saved.push(this.saveAudioSlot(p.slot, p.buf, p.name, p.mime));
    }
    return saved;
  }
}

module.exports = { GameStorage, ALLOWED_AUDIO_SLOTS };
