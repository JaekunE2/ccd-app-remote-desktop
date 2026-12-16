'use strict';
// Remote Desktop (SSH) plugin: one-click RDP over an SSH tunnel.
//
// For each registered host we spawn `ssh -N -L <localPort>:<rdpHost>:<rdpPort> <sshHost>`, wait until the local
// port accepts TCP, then (on Windows) launch mstsc against 127.0.0.1:<localPort> via a pre-filled .rdp file.
// The SSH client, config and keys are the hub host's own (e.g. a `Host myhost` alias with ProxyJump); this
// plugin never manages SSH keys and opens nothing to the internet — the tunnel rides the existing SSH connection.
//
//   Install settings: RDP_LOCAL_PORT_BASE (auto-assigned local ports start here), RDP_SCREEN_MODE, RDP_SIZE.
//   Hosts: data/plugins/remote-desktop/hosts.json { hosts:[{id,label,sshHost,rdpHost,rdpPort,localPort,rdpUser}] }.
const fs = require('fs');
const path = require('path');
const net = require('net');
const os = require('os');
const { spawn } = require('child_process');

const R = '/api/plugins/remote-desktop';
const clean = (s, n = 200) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n);
const slug = (s) => clean(s, 40).replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
const PORT_BASE_DEFAULT = 13389;

function createStore(dir) {
  const FILE = path.join(dir, 'hosts.json');
  fs.mkdirSync(dir, { recursive: true });
  const load = () => { try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); return { hosts: Array.isArray(j.hosts) ? j.hosts : [] }; } catch { return { hosts: [] }; } };
  let db = load();
  const save = () => { const tmp = `${FILE}.tmp`; fs.writeFileSync(tmp, JSON.stringify(db, null, 1)); fs.renameSync(tmp, FILE); };
  return {
    all: () => load().hosts,
    get(id) { return load().hosts.find((h) => h.id === id) || null; },
    add({ label, sshHost, rdpHost, rdpPort, localPort, rdpUser, id }) {
      db = load();
      const sh = clean(sshHost, 120);
      if (!sh) throw new Error('sshHost (ssh alias or user@host) required');
      let hid = slug(id || label || sh) || `host${db.hosts.length + 1}`;
      const base = hid; let n = 2;
      while (db.hosts.some((h) => h.id === hid && h.sshHost !== sh)) hid = `${base}-${n++}`;
      const host = {
        id: hid,
        label: clean(label) || hid,
        sshHost: sh,
        rdpHost: clean(rdpHost, 120) || 'localhost',
        rdpPort: Number(rdpPort) || 3389,
        localPort: Number(localPort) || 0,
        rdpUser: clean(rdpUser, 120) || '',
        addedAt: new Date().toISOString(),
      };
      const i = db.hosts.findIndex((h) => h.id === hid);
      if (i >= 0) { host.addedAt = db.hosts[i].addedAt; db.hosts[i] = host; } else db.hosts.push(host);
      save(); return host;
    },
    remove(id) { db = load(); db.hosts = db.hosts.filter((h) => h.id !== id); save(); return true; },
  };
}

// --- tunnel command + .rdp file (exported for tests) ---
function tunnelArgs(host, localPort) {
  return ['-N', '-o', 'BatchMode=yes', '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3',
    '-o', 'ExitOnForwardFailure=yes', '-L', `${localPort}:${host.rdpHost || 'localhost'}:${Number(host.rdpPort) || 3389}`,
    String(host.sshHost)];
}
function buildRdp(host, localPort, opt = {}) {
  const lines = [`full address:s:127.0.0.1:${localPort}`];
  if (host.rdpUser) lines.push(`username:s:${host.rdpUser}`);
  lines.push('prompt for credentials:i:1');
  lines.push(`screen mode id:i:${Number(opt.screenMode) === 2 ? 2 : 1}`);
  if (opt.size && /^\d+x\d+$/i.test(String(opt.size))) {
    const [w, h] = String(opt.size).toLowerCase().split('x');
    lines.push(`desktopwidth:i:${w}`, `desktopheight:i:${h}`, 'smart sizing:i:1');
  }
  lines.push('authentication level:i:0');
  return lines.join('\r\n') + '\r\n';
}

// --- TCP helpers ---
function portOpen(port, host = '127.0.0.1', timeout = 1000) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    let done = false;
    const fin = (v) => { if (done) return; done = true; try { s.destroy(); } catch {} resolve(v); };
    s.on('connect', () => fin(true));
    s.on('error', () => fin(false));
    s.setTimeout(timeout, () => fin(false));
  });
}
const portFree = (port) => portOpen(port).then((o) => !o);
async function waitPort(port, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await portOpen(port)) return true; await new Promise((r) => setTimeout(r, 400)); }
  return false;
}
async function pickPort(preferred, base, used) {
  if (preferred && !used.has(preferred) && await portFree(preferred)) return preferred;
  for (let p = base; p < base + 300; p++) { if (used.has(p)) continue; if (await portFree(p)) return p; }
  throw new Error('no free local port');
}

module.exports = function remoteDesktopPlugin(api) {
  const store = createStore(api.dataDir);
  const settings = api.settings || {};
  const tunnels = new Map(); // id -> { child, localPort, pid, startedAt }
  const statusCache = {};    // id -> { up, localPort, tracked }
  const portBase = () => Number(settings.RDP_LOCAL_PORT_BASE) || PORT_BASE_DEFAULT;
  const viewerOpt = () => ({ screenMode: Number(settings.RDP_SCREEN_MODE) || 1, size: clean(settings.RDP_SIZE, 12) });

  function setStatus(id, up, localPort, tracked) { statusCache[id] = { up: !!up, localPort: up ? localPort : 0, tracked: !!tracked }; }

  function launchViewer(host, localPort) {
    if (os.platform() !== 'win32') {
      return { launched: false, address: `127.0.0.1:${localPort}`, note: `Windows가 아니라 mstsc를 실행하지 않습니다. RDP 클라이언트로 127.0.0.1:${localPort} 에 접속하세요.` };
    }
    try {
      const file = path.join(api.dataDir, `${host.id}.rdp`);
      fs.writeFileSync(file, buildRdp(host, localPort, viewerOpt()));
      spawn('mstsc', [file], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
      return { launched: true, file, address: `127.0.0.1:${localPort}` };
    } catch (e) { return { launched: false, error: e.message, address: `127.0.0.1:${localPort}` }; }
  }

  async function connect(host) {
    const existing = tunnels.get(host.id);
    if (existing) {
      if (await portOpen(existing.localPort)) { setStatus(host.id, true, existing.localPort, true); const viewer = launchViewer(host, existing.localPort); return { ok: true, localPort: existing.localPort, already: true, viewer }; }
      try { existing.child.kill(); } catch {}
      tunnels.delete(host.id);
    }
    const used = new Set([...tunnels.values()].map((t) => t.localPort));
    const localPort = await pickPort(host.localPort, portBase(), used);
    const child = spawn('ssh', tunnelArgs(host, localPort), { windowsHide: true });
    let stderr = '';
    child.stderr && child.stderr.on('data', (d) => { stderr = (stderr + String(d)).slice(-2000); });
    child.on('exit', () => { const t = tunnels.get(host.id); if (t && t.child === child) { tunnels.delete(host.id); setStatus(host.id, false, 0, false); } });
    child.on('error', (e) => { stderr += `\nspawn error: ${e.message}`; });
    tunnels.set(host.id, { child, localPort, pid: child.pid, startedAt: Date.now() });
    const up = await waitPort(localPort, 15000);
    if (!up) {
      try { child.kill(); } catch {}
      tunnels.delete(host.id); setStatus(host.id, false, 0, false);
      const last = stderr.trim().split('\n').filter(Boolean).slice(-1)[0] || '';
      throw new Error(`터널 연결 실패 (ssh ${host.sshHost}). ${last}`.trim());
    }
    setStatus(host.id, true, localPort, true);
    const viewer = launchViewer(host, localPort);
    return { ok: true, localPort, viewer };
  }

  function disconnect(id) {
    const t = tunnels.get(id);
    if (t) { try { t.child.kill(); } catch {} tunnels.delete(id); }
    setStatus(id, false, 0, false);
    return { ok: true };
  }

  async function statusOf(host) {
    const t = tunnels.get(host.id);
    if (!t) return { id: host.id, up: false, localPort: 0, tracked: false };
    const up = await portOpen(t.localPort);
    return { id: host.id, up, localPort: up ? t.localPort : 0, tracked: true };
  }

  // keep statusCache honest for overview()/nav badge
  const timer = setInterval(async () => {
    for (const h of store.all()) {
      const t = tunnels.get(h.id);
      if (t) setStatus(h.id, await portOpen(t.localPort), t.localPort, true);
      else if (statusCache[h.id] && statusCache[h.id].up) setStatus(h.id, false, 0, false);
    }
  }, 4000);
  if (timer.unref) timer.unref();

  return {
    enabled: true,
    overview: () => ({ 'remote-desktop': { hosts: store.all(), status: { ...statusCache }, settings: { portBase: portBase(), platform: os.platform() } } }),

    async handleApi(p, url, req, res, body, send) {
      if (!p.startsWith(R)) return false;
      const fail = (e) => { send(res, e.code && e.code < 600 ? e.code : 500, { error: e.message }); return true; };
      try {
        if (p === R && req.method === 'GET') {
          const hosts = store.all();
          const status = {};
          for (const h of hosts) status[h.id] = await statusOf(h);
          send(res, 200, { hosts, status, settings: { portBase: portBase(), platform: os.platform() } });
          return true;
        }
        if (req.method !== 'POST') { send(res, 405, { error: 'use POST' }); return true; }
        // The hub passes `body` as a lazy reader function body(req); earlier code treated it as a parsed
        // object, so POST fields never arrived. Support both the hub (function) and a plain object (tests).
        const b = (typeof body === 'function' ? await body(req) : body) || {};
        if (p === `${R}/add`) { try { const h = store.add(b); send(res, 200, { ok: true, host: h }); } catch (e) { return fail(Object.assign(e, { code: 400 })); } return true; }
        if (p === `${R}/remove`) { const id = clean(b.id, 40); try { disconnect(id); } catch {} store.remove(id); send(res, 200, { ok: true }); return true; }
        if (p === `${R}/connect`) {
          const h = store.get(clean(b.id, 40));
          if (!h) return fail(Object.assign(new Error('no such host'), { code: 404 }));
          try { const r = await connect(h); try { api.hub?.publishEvent?.('remote-desktop', { connected: h.id }); } catch {} send(res, 200, r); } catch (e) { return fail(Object.assign(e, { code: 502 })); }
          return true;
        }
        if (p === `${R}/disconnect`) { const r = disconnect(clean(b.id, 40)); try { api.hub?.publishEvent?.('remote-desktop', { disconnected: 1 }); } catch {} send(res, 200, r); return true; }
        send(res, 404, { error: `no route ${p}` }); return true;
      } catch (e) { return fail(e); }
    },

    _store: store,
    _connect: connect,
    _disconnect: disconnect,
  };
};

module.exports.createStore = createStore;
module.exports.tunnelArgs = tunnelArgs;
module.exports.buildRdp = buildRdp;
module.exports.waitPort = waitPort;
module.exports.portOpen = portOpen;
module.exports.pickPort = pickPort;
