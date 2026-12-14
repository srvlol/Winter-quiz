// Kanal-Server – PenguinMod-Erweiterung (unsandboxed)
// Verbindet sich per WebSocket mit server.js

(function (Scratch) {
  'use strict';

  if (!Scratch.extensions.unsandboxed) {
    throw new Error('Kanal-Server muss "unsandboxed" geladen werden.');
  }

  const Cast = Scratch.Cast;

  const S = {
    OFFLINE: 'nicht verbunden',
    STARTING: 'startet',
    NEED_CHANNEL: 'Kanal benötigt',
    CONNECTED: 'verbunden'
  };

  class KanalServer {
    constructor() {
      this.url = 'ws://localhost:3000';
      this.key = '';
      this.channel = '';
      this.ws = null;
      this.wantConnected = false;
      this.status = S.OFFLINE;
      this.myId = '';
      this.users = 0;
      this.lastError = '';
      this.lastSignal = { name: '', value: '' };
      this.liveData = {};
      this.pending = {};
      this.reqCounter = 0;
      this.attempts = 0;
      this.reconnectTimer = null;
      // Ereignis-Warteschlange für Hat-Blöcke
      this.events = [];
      this.seq = 0;
      this.seen = {};
    }

    getInfo() {
      const A = Scratch.ArgumentType;
      const B = Scratch.BlockType;
      return {
        id: 'kanalserver',
        name: 'Kanal-Server',
        color1: '#2a9d8f',
        color2: '#21867a',
        color3: '#1b6e64',
        blocks: [
          // ---------- Status ----------
          { blockType: B.LABEL, text: 'Status' },
          { opcode: 'getStatus', blockType: B.REPORTER, text: 'Status' },
          {
            opcode: 'statusIs', blockType: B.BOOLEAN, text: 'Status ist [STATUS]?',
            arguments: { STATUS: { type: A.STRING, menu: 'statusMenu', defaultValue: S.CONNECTED } }
          },
          {
            opcode: 'whenStatus', blockType: B.HAT, isEdgeActivated: true, text: 'wenn Status [STATUS] wird',
            arguments: { STATUS: { type: A.STRING, menu: 'statusMenu', defaultValue: S.CONNECTED } }
          },
          { opcode: 'getError', blockType: B.REPORTER, text: 'letzter Fehler' },

          // ---------- Verbindung & Kanal ----------
          '---',
          { blockType: B.LABEL, text: 'Verbindung & Kanal' },
          {
            opcode: 'setUrl', blockType: B.COMMAND, text: 'Server-Adresse auf [URL] setzen',
            arguments: { URL: { type: A.STRING, defaultValue: 'ws://localhost:3000' } }
          },
          {
            opcode: 'setKey', blockType: B.COMMAND, text: 'Zugangsschlüssel auf [KEY] setzen',
            arguments: { KEY: { type: A.STRING, defaultValue: '' } }
          },
          { opcode: 'connectServer', blockType: B.COMMAND, text: 'mit Server verbinden' },
          { opcode: 'disconnectServer', blockType: B.COMMAND, text: 'Verbindung trennen' },
          {
            opcode: 'setChannel', blockType: B.COMMAND, text: 'Kanal auf [CHANNEL] einstellen',
            arguments: { CHANNEL: { type: A.STRING, defaultValue: 'raum1' } }
          },
          { opcode: 'getChannel', blockType: B.REPORTER, text: 'Kanal' },
          { opcode: 'getUsers', blockType: B.REPORTER, text: 'Nutzer im Kanal' },
          { opcode: 'getMyId', blockType: B.REPORTER, text: 'meine ID' },

          // ---------- Signale ----------
          '---',
          { blockType: B.LABEL, text: 'Signale' },
          {
            opcode: 'sendSignal', blockType: B.COMMAND, text: 'Signal [NAME] senden',
            arguments: { NAME: { type: A.STRING, defaultValue: 'hallo' } }
          },
          {
            opcode: 'sendSignalValue', blockType: B.COMMAND, text: 'Signal [NAME] mit Wert [VALUE] senden',
            arguments: {
              NAME: { type: A.STRING, defaultValue: 'hallo' },
              VALUE: { type: A.STRING, defaultValue: '123' }
            }
          },
          {
            opcode: 'whenSignal', blockType: B.HAT, isEdgeActivated: true, text: 'wenn Signal [NAME] empfangen',
            arguments: { NAME: { type: A.STRING, defaultValue: 'hallo' } }
          },
          { opcode: 'lastSignalName', blockType: B.REPORTER, text: 'letztes Signal' },
          { opcode: 'lastSignalValue', blockType: B.REPORTER, text: 'Wert des letzten Signals' },

          // ---------- Live-Daten ----------
          '---',
          { blockType: B.LABEL, text: 'Live-Daten (an alle im Kanal)' },
          {
            opcode: 'sendData', blockType: B.COMMAND, text: 'setze Daten [KEY] auf [VALUE] für alle',
            arguments: {
              KEY: { type: A.STRING, defaultValue: 'punkte' },
              VALUE: { type: A.STRING, defaultValue: '10' }
            }
          },
          {
            opcode: 'getData', blockType: B.REPORTER, text: 'Daten [KEY]',
            arguments: { KEY: { type: A.STRING, defaultValue: 'punkte' } }
          },
          {
            opcode: 'whenData', blockType: B.HAT, isEdgeActivated: true, text: 'wenn Daten [KEY] geändert wurden',
            arguments: { KEY: { type: A.STRING, defaultValue: 'punkte' } }
          },

          // ---------- Dauerhaft speichern ----------
          '---',
          { blockType: B.LABEL, text: 'Speichern auf dem Server' },
          {
            opcode: 'saveValue', blockType: B.COMMAND, text: 'speichere [KEY] = [VALUE] auf dem Server',
            arguments: {
              KEY: { type: A.STRING, defaultValue: 'highscore' },
              VALUE: { type: A.STRING, defaultValue: '100' }
            }
          },
          {
            opcode: 'loadValue', blockType: B.REPORTER, text: 'gespeicherter Wert [KEY] vom Server',
            arguments: { KEY: { type: A.STRING, defaultValue: 'highscore' } }
          },
          {
            opcode: 'deleteValue', blockType: B.COMMAND, text: 'lösche gespeicherten Wert [KEY]',
            arguments: { KEY: { type: A.STRING, defaultValue: 'highscore' } }
          },
          { opcode: 'listKeys', blockType: B.REPORTER, text: 'alle gespeicherten Schlüssel (Liste als JSON)' }
        ],
        menus: {
          statusMenu: { acceptReporters: false, items: Object.values(S) }
        }
      };
    }

    // ================= Interne Hilfsfunktionen =================

    _pushEvent(type, name) {
      this.events.push({ seq: ++this.seq, type, name: String(name) });
      if (this.events.length > 300) this.events.splice(0, this.events.length - 300);
    }

    _setStatus(status) {
      if (this.status === status) return;
      this.status = status;
      this._pushEvent('status', status);
    }

    _hat(util, type, name) {
      const id = util.thread.peekStack();
      if (this.seen[id] === undefined) {
        this.seen[id] = this.seq;
        return false;
      }
      for (const ev of this.events) {
        if (ev.seq > this.seen[id] && ev.type === type && (name === '' || ev.name === name)) {
          this.seen[id] = ev.seq;
          return true;
        }
      }
      this.seen[id] = this.seq;
      return false;
    }

    _sendRaw(obj) {
      if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
    }

    _ready() {
      if (this.status === S.CONNECTED && this.ws && this.ws.readyState === 1) return true;
      this.lastError = this.status === S.NEED_CHANNEL ? 'Kanal benötigt' : 'Nicht verbunden';
      return false;
    }

    _resolveAllPending() {
      for (const id of Object.keys(this.pending)) this.pending[id](null);
      this.pending = {};
    }

    _request(msg) {
      return new Promise((resolve) => {
        if (!this._ready()) return resolve(null);
        const reqId = ++this.reqCounter;
        const timer = setTimeout(() => {
          delete this.pending[reqId];
          this.lastError = 'Zeitüberschreitung';
          resolve(null);
        }, 5000);
        this.pending[reqId] = (res) => {
          clearTimeout(timer);
          resolve(res);
        };
        this._sendRaw(Object.assign({}, msg, { reqId }));
      });
    }

    _drop() {
      clearTimeout(this.reconnectTimer);
      const w = this.ws;
      this.ws = null;
      this.users = 0;
      this.myId = '';
      this.liveData = {};
      this._resolveAllPending();
      if (w) {
        try { w.close(); } catch (e) { /* ignorieren */ }
      }
      this._setStatus(S.OFFLINE);
    }

    _connect() {
      clearTimeout(this.reconnectTimer);
      if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
      this.wantConnected = true;
      this._setStatus(S.STARTING);

      let target;
      try {
        const u = new URL(this.url.replace(/^http/i, 'ws'));
        if (this.key) u.searchParams.set('key', this.key);
        target = u.toString();
      } catch (e) {
        this.lastError = 'Ungültige Server-Adresse';
        this.wantConnected = false;
        this._setStatus(S.OFFLINE);
        return;
      }

      let ws;
      try {
        ws = new WebSocket(target);
      } catch (e) {
        this.lastError = 'Verbindung nicht möglich';
        this.wantConnected = false;
        this._setStatus(S.OFFLINE);
        return;
      }
      this.ws = ws;

      ws.onopen = () => {
        if (this.ws !== ws) return;
        this.attempts = 0;
        if (this.channel) {
          this._sendRaw({ type: 'join', channel: this.channel });
        } else {
          this._setStatus(S.NEED_CHANNEL);
        }
      };

      ws.onmessage = (e) => {
        if (this.ws !== ws) return;
        this._handle(e.data);
      };

      ws.onerror = () => {
        if (this.ws !== ws) return;
        this.lastError = 'Verbindungsfehler';
      };

      ws.onclose = (e) => {
        if (this.ws !== ws) return;
        this.ws = null;
        this.users = 0;
        this.myId = '';
        this.liveData = {};
        this._resolveAllPending();
        this._setStatus(S.OFFLINE);
        if (e.code === 4001) {
          this.lastError = 'Falscher Zugangsschlüssel';
          this.wantConnected = false;
          return;
        }
        if (this.wantConnected) {
          const delay = Math.min(1000 * Math.pow(2, this.attempts++), 15000);
          this.reconnectTimer = setTimeout(() => this._connect(), delay);
        }
      };
    }

    _handle(raw) {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch (e) {
        return;
      }

      switch (msg.type) {
        case 'welcome':
          this.myId = msg.id;
          break;
        case 'joined':
          this.channel = msg.channel;
          this.users = msg.users;
          this.liveData = Object.assign({}, msg.data || {});
          this._setStatus(S.CONNECTED);
          break;
        case 'users':
          this.users = msg.count;
          break;
        case 'signal':
          this.lastSignal = { name: msg.name, value: msg.value };
          this._pushEvent('signal', msg.name);
          break;
        case 'data':
          this.liveData[msg.key] = msg.value;
          this._pushEvent('data', msg.key);
          break;
        case 'saved':
        case 'deleted':
        case 'loaded':
        case 'keys':
          if (msg.reqId && this.pending[msg.reqId]) {
            const done = this.pending[msg.reqId];
            delete this.pending[msg.reqId];
            done(msg);
          }
          break;
        case 'error':
          this.lastError = msg.message || 'Unbekannter Fehler';
          if (msg.reqId && this.pending[msg.reqId]) {
            const done = this.pending[msg.reqId];
            delete this.pending[msg.reqId];
            done(null);
          } else if (this.status === S.STARTING && this.ws && this.ws.readyState === 1) {
            // Beitritt abgelehnt (z. B. ungültiger Kanalname)
            this.channel = '';
            this._setStatus(S.NEED_CHANNEL);
          }
          break;
      }
    }

    // ================= Blöcke: Status =================

    getStatus() { return this.status; }
    statusIs(args) { return this.status === Cast.toString(args.STATUS); }
    whenStatus(args, util) { return this._hat(util, 'status', Cast.toString(args.STATUS)); }
    getError() { return this.lastError; }

    // ================= Blöcke: Verbindung & Kanal =================

    setUrl(args) {
      this.url = Cast.toString(args.URL).trim();
      if (this.wantConnected) {
        this._drop();
        this._connect();
      }
    }

    setKey(args) {
      this.key = Cast.toString(args.KEY);
      if (this.wantConnected) {
        this._drop();
        this._connect();
      }
    }

    connectServer() { this._connect(); }

    disconnectServer() {
      this.wantConnected = false;
      this._drop();
    }

    setChannel(args) {
      const ch = Cast.toString(args.CHANNEL).trim();
      if (ch === this.channel && this.status === S.CONNECTED) return;
      this.channel = ch;
      this.liveData = {};
      const open = this.ws && this.ws.readyState === 1;

      if (!ch) {
        this._sendRaw({ type: 'leave' });
        this.users = 0;
        if (open) this._setStatus(S.NEED_CHANNEL);
        return;
      }
      if (open) {
        this._setStatus(S.STARTING);
        this._sendRaw({ type: 'join', channel: ch });
      } else {
        this._connect();
      }
    }

    getChannel() { return this.channel; }
    getUsers() { return this.users; }
    getMyId() { return this.myId; }

    // ================= Blöcke: Signale =================

    sendSignal(args) {
      if (!this._ready()) return;
      this._sendRaw({ type: 'signal', name: Cast.toString(args.NAME), value: '' });
    }

    sendSignalValue(args) {
      if (!this._ready()) return;
      this._sendRaw({ type: 'signal', name: Cast.toString(args.NAME), value: Cast.toString(args.VALUE) });
    }

    whenSignal(args, util) { return this._hat(util, 'signal', Cast.toString(args.NAME)); }
    lastSignalName() { return this.lastSignal.name; }
    lastSignalValue() { return this.lastSignal.value; }

    // ================= Blöcke: Live-Daten =================

    sendData(args) {
      if (!this._ready()) return;
      const key = Cast.toString(args.KEY);
      const value = Cast.toString(args.VALUE);
      this.liveData[key] = value;
      this._sendRaw({ type: 'data', key, value });
    }

    getData(args) {
      const key = Cast.toString(args.KEY);
      return Object.prototype.hasOwnProperty.call(this.liveData, key) ? this.liveData[key] : '';
    }

    whenData(args, util) { return this._hat(util, 'data', Cast.toString(args.KEY)); }

    // ================= Blöcke: Speichern =================

    async saveValue(args) {
      await this._request({ type: 'save', key: Cast.toString(args.KEY), value: Cast.toString(args.VALUE) });
    }

    async loadValue(args) {
      const res = await this._request({ type: 'load', key: Cast.toString(args.KEY) });
      return res && res.found ? res.value : '';
    }

    async deleteValue(args) {
      await this._request({ type: 'delete', key: Cast.toString(args.KEY) });
    }

    async listKeys() {
      const res = await this._request({ type: 'keys' });
      return JSON.stringify(res ? res.keys : []);
    }
  }

  Scratch.extensions.register(new KanalServer());
})(Scratch);
