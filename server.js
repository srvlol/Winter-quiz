'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

// ---------- Einstellungen (per Umgebungsvariablen änderbar) ----------
const PORT = process.env.PORT || 3000;
const ACCESS_KEY = process.env.ACCESS_KEY || ''; // optional: Zugangsschlüssel
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');

const LIMITS = {
  channel: 50,        // max. Länge Kanalname
  key: 100,           // max. Länge Schlüssel
  value: 5000,        // max. Länge Wert
  savedKeys: 500,     // max. gespeicherte Schlüssel pro Kanal
  liveKeys: 200,      // max. Live-Daten-Schlüssel pro Kanal
  msgPerSecond: 30,   // max. Nachrichten pro Sekunde pro Client
  payload: 16 * 1024  // max. Nachrichtengröße in Bytes
};

// ---------- Persistenter Speicher (data.json) ----------
let store = {}; // { kanal: { schlüssel: wert } }
try {
  store = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  console.log('Gespeicherte Daten geladen.');
} catch {
  store = {};
}

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const tmp = DATA_FILE + '.tmp';
    fs.writeFile(tmp, JSON.stringify(store), (err) => {
      if (err) return console.error('Speichern fehlgeschlagen:', err.message);
      fs.rename(tmp, DATA_FILE, (e) => e && console.error('Umbenennen fehlgeschlagen:', e.message));
    });
  }, 1000);
}

function saveNow() {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(store));
  } catch (e) {
    console.error('Speichern fehlgeschlagen:', e.message);
  }
}

// ---------- Kanäle ----------
const channels = new Map(); // name -> { clients:Set, live:{} }

function send(ws, obj) {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj));
}

function broadcast(channelName, obj, except) {
  const ch = channels.get(channelName);
  if (!ch) return;
  const text = JSON.stringify(obj);
  for (const client of ch.clients) {
    if (client !== except && client.readyState === 1) client.send(text);
  }
}

function leaveChannel(ws) {
  if (!ws.channel) return;
  const name = ws.channel;
  const ch = channels.get(name);
  ws.channel = null;
  if (!ch) return;
  ch.clients.delete(ws);
  if (ch.clients.size === 0) {
    channels.delete(name);
  } else {
    broadcast(name, { type: 'users', count: ch.clients.size });
  }
}

function joinChannel(ws, name) {
  leaveChannel(ws);
  if (!channels.has(name)) channels.set(name, { clients: new Set(), live: {} });
  const ch = channels.get(name);
  ch.clients.add(ws);
  ws.channel = name;
  send(ws, { type: 'joined', channel: name, users: ch.clients.size, data: ch.live });
  broadcast(name, { type: 'users', count: ch.clients.size }, ws);
}

const clean = (v, max) => String(v === undefined || v === null ? '' : v).slice(0, max);

// ---------- Server ----------
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Kanal-Server läuft.');
});

const wss = new WebSocketServer({ server, maxPayload: LIMITS.payload });

wss.on('connection', (ws, req) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    ws.close(1008, 'Ungültige URL');
    return;
  }

  if (ACCESS_KEY && url.searchParams.get('key') !== ACCESS_KEY) {
    ws.close(4001, 'Falscher Zugangsschlüssel');
    return;
  }

  ws.id = crypto.randomBytes(4).toString('hex');
  ws.channel = null;
  ws.isAlive = true;
  ws.windowStart = Date.now();
  ws.windowCount = 0;

  send(ws, { type: 'welcome', id: ws.id });

  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (raw) => {
    // Rate-Limit
    const now = Date.now();
    if (now - ws.windowStart > 1000) {
      ws.windowStart = now;
      ws.windowCount = 0;
    }
    if (++ws.windowCount > LIMITS.msgPerSecond) {
      return send(ws, { type: 'error', message: 'Zu viele Nachrichten' });
    }

    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return send(ws, { type: 'error', message: 'Ungültiges JSON' });
    }
    if (!msg || typeof msg.type !== 'string') return;
    const reqId = msg.reqId;
    const fail = (message) => send(ws, { type: 'error', message, reqId });

    // --- Kanal beitreten / verlassen ---
    if (msg.type === 'join') {
      const name = clean(msg.channel, LIMITS.channel).trim();
      if (!name || !/^[\p{L}\p{N}_\- ]+$/u.test(name)) {
        return fail('Ungültiger Kanalname (erlaubt: Buchstaben, Zahlen, _ - Leerzeichen)');
      }
      return joinChannel(ws, name);
    }
    if (msg.type === 'leave') {
      return leaveChannel(ws);
    }

    // Ab hier ist ein Kanal nötig
    if (!ws.channel) return fail('Kanal benötigt');
    const channel = ws.channel;

    switch (msg.type) {
      // --- Signal: kurzer Impuls an alle anderen im Kanal ---
      case 'signal': {
        const name = clean(msg.name, LIMITS.key);
        if (!name) return fail('Signalname fehlt');
        broadcast(channel, { type: 'signal', name, value: clean(msg.value, LIMITS.value), from: ws.id }, ws);
        return;
      }

      // --- Live-Daten: an alle senden und für neue Nutzer merken (nur im RAM) ---
      case 'data': {
        const key = clean(msg.key, LIMITS.key);
        if (!key) return fail('Schlüssel fehlt');
        const ch = channels.get(channel);
        if (!(key in ch.live) && Object.keys(ch.live).length >= LIMITS.liveKeys) {
          return fail('Zu viele Live-Daten im Kanal');
        }
        const value = clean(msg.value, LIMITS.value);
        ch.live[key] = value;
        broadcast(channel, { type: 'data', key, value, from: ws.id }, ws);
        return;
      }

      // --- Dauerhaft speichern ---
      case 'save': {
        const key = clean(msg.key, LIMITS.key);
        if (!key) return fail('Schlüssel fehlt');
        if (!store[channel]) store[channel] = {};
        if (!(key in store[channel]) && Object.keys(store[channel]).length >= LIMITS.savedKeys) {
          return fail('Zu viele gespeicherte Schlüssel im Kanal');
        }
        store[channel][key] = clean(msg.value, LIMITS.value);
        scheduleSave();
        return send(ws, { type: 'saved', key, reqId });
      }

      case 'load': {
        const key = clean(msg.key, LIMITS.key);
        const has = !!store[channel] && Object.prototype.hasOwnProperty.call(store[channel], key);
        return send(ws, { type: 'loaded', key, found: has, value: has ? store[channel][key] : '', reqId });
      }

      case 'delete': {
        const key = clean(msg.key, LIMITS.key);
        if (store[channel]) {
          delete store[channel][key];
          if (Object.keys(store[channel]).length === 0) delete store[channel];
          scheduleSave();
        }
        return send(ws, { type: 'deleted', key, reqId });
      }

      case 'keys': {
        return send(ws, { type: 'keys', keys: Object.keys(store[channel] || {}), reqId });
      }

      default:
        return fail('Unbekannter Nachrichtentyp');
    }
  });

  ws.on('close', () => leaveChannel(ws));
  ws.on('error', () => {});
});

// Heartbeat: tote Verbindungen aufräumen
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);

wss.on('close', () => clearInterval(heartbeat));

server.listen(PORT, () => {
  console.log(`Kanal-Server läuft auf Port ${PORT}`);
  if (ACCESS_KEY) console.log('Zugangsschlüssel ist aktiv.');
});

function shutdown() {
  console.log('Server wird beendet, speichere Daten...');
  saveNow();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
