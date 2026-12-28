'use strict';

// The app's backend: serves the UI and reads and writes the open project's autos. The desktop app
// (main.js) runs it inside itself; `node server.js [project folder]` runs it for a browser.

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const F = require('./lib/format');
const { pickFolder } = require('./lib/pick-folder');
const P = require('./lib/project');

const PUBLIC = path.join(__dirname, 'public');
const JAR = path.join(__dirname, 'vendor', 'pathviz.jar').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};
const DEFAULT_MOTION = { maxVelocity: 60, naturalDecel: 40, brakeLinear: 0.06, brakeQuadratic: 0.002, accelTimeConstant: 0.4 };

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const hash = (s) => crypto.createHash('sha1').update(s).digest('hex');

function createApp({ stateDir = path.join(os.homedir(), '.pathviz') } = {}) {
  let project = null;
  let watchers = [];
  const known = new Map(); // auto name -> hash of the content last seen or written
  let codeKey = ''; // what the last source scan found, to notice when it changes

  // ---- recent projects ----------------------------------------------------

  const stateFile = path.join(stateDir, 'recent.json');
  const recent = () => {
    try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')).filter((x) => typeof x === 'string' && fs.existsSync(x)); } catch { return []; }
  };
  function remember(root) {
    const list = [root, ...recent().filter((x) => x !== root)].slice(0, 8);
    try { fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(stateFile, JSON.stringify(list, null, 2)); } catch { /* only a convenience */ }
  }

  // ---- project files ------------------------------------------------------

  const dir = () => { if (!project) throw new HttpError(409, 'No project is open'); return P.dataDir(project); };
  const autosDir = () => path.join(dir(), 'autos');
  const settingsFile = () => path.join(dir(), 'settings.json');
  const autoFile = (name) => {
    if (!F.isAutoName(name)) throw new HttpError(400, 'Use letters, digits, spaces, - and _ (up to 60), starting and ending with a letter, digit or _.');
    return path.join(autosDir(), `${name}.json`);
  };
  // Write next to the file, then swap, so a crash can't leave half an auto.
  function write(file, text) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  }

  function settings() {
    let text;
    try { text = fs.readFileSync(settingsFile(), 'utf8'); } catch { return F.readSettings(F.DEFAULT_SETTINGS); }
    return F.readSettings(JSON.parse(text));
  }

  function config() {
    const code = P.scan(project);
    let s, problem = null;
    try { s = settings(); } catch (e) { s = F.readSettings(F.DEFAULT_SETTINGS); problem = `settings.json can't be used: ${e.message}`; }
    return {
      project: { name: project.name, root: project.root },
      dir: path.relative(project.root, dir()).split(path.sep).join('/'),
      settings: s,
      defaultCollisions: F.DEFAULT_COLLISIONS,
      problem,
      motion: { ...DEFAULT_MOTION, ...code.robot, ...s.motion },
      codeMotion: { ...DEFAULT_MOTION, ...code.robot },
      commands: [...new Set([...code.commands, ...s.commands])],
      codeCommands: code.commands,
      library: { ...P.libraryStatus(project, JAR), configured: code.usesLibrary },
    };
  }

  const names = () => {
    const folder = autosDir();
    try {
      return fs.readdirSync(folder).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter(F.isAutoName)
        .sort((a, b) => a.localeCompare(b));
    } catch { return []; }
  };

  const editedAt = (name) => { try { return fs.statSync(autoFile(name)).mtimeMs; } catch { return 0; } };
  // The last edited first.
  const newestFirst = () => names().map((name) => [name, editedAt(name)]).sort((a, b) => b[1] - a[1]).map(([name]) => name);

  function readAuto(name) {
    let text;
    try { text = fs.readFileSync(autoFile(name), 'utf8'); } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(404, `There is no auto named ${name}`); }
    known.set(name, hash(text));
    // A file that can't be read is shown as locked, and never overwritten.
    try { return { name, locked: false, issues: [], ...F.readAuto(JSON.parse(text), `${name}.json`) }; } catch (e) {
      return { name, locked: true, issues: [e.message], points: [], paths: [], steps: [] };
    }
  }

  // ---- change notifications -----------------------------------------------

  const clients = new Set();
  const broadcast = (event) => { for (const res of clients) res.write(`data: ${JSON.stringify(event)}\n\n`); };

  let autosTimer = null, codeTimer = null;
  const scanAutos = () => {
    clearTimeout(autosTimer);
    autosTimer = setTimeout(() => {
      if (!project) return;
      const now = names(), changed = [];
      for (const n of now) {
        let h;
        try { h = hash(fs.readFileSync(autoFile(n), 'utf8')); } catch { continue; }
        if (known.get(n) !== h) { known.set(n, h); changed.push(n); }
      }
      for (const n of [...known.keys()]) if (!now.includes(n)) { known.delete(n); changed.push(n); }
      if (changed.length) broadcast({ type: 'autos', names: changed });
      scanCode();
    }, 120);
  };
  const scanCode = () => {
    clearTimeout(codeTimer);
    codeTimer = setTimeout(() => {
      if (!project) return;
      const key = JSON.stringify(config());
      if (key !== codeKey) { codeKey = key; broadcast({ type: 'config' }); }
    }, 400);
  };

  function unwatch() { for (const w of watchers) w.close(); watchers = []; clearTimeout(autosTimer); clearTimeout(codeTimer); }
  function watch() {
    unwatch();
    const add = (d, fn) => {
      if (!fs.existsSync(d)) return;
      try { const w = fs.watch(d, { recursive: true }, fn); w.on('error', () => {}); watchers.push(w); } catch { /* edits elsewhere show after a reload */ }
    };
    // src/main covers the autos and the code, and exists before the first auto does.
    add(path.join(project.module, 'src', 'main'), (_, f) => {
      if (!f || /pathviz/.test(f)) scanAutos();
      if (!f || /\.(java|kt)$/.test(f)) scanCode();
    });
  }

  function open(folder) {
    if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new HttpError(400, 'Give the full path of a project folder.');
    const found = P.findProject(folder);
    if (!found) throw new HttpError(400, 'No FTC project there. Pick the folder that has TeamCode in it.');
    project = found;
    known.clear();
    for (const n of names()) { try { known.set(n, hash(fs.readFileSync(autoFile(n), 'utf8'))); } catch { /* gone again */ } }
    codeKey = JSON.stringify(config());
    remember(project.root);
    watch();
    broadcast({ type: 'project' });
    return config();
  }

  // ---- http ---------------------------------------------------------------

  function send(res, status, body, type = 'application/json; charset=utf-8') {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  }

  const readBody = (req) => new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 2e6) { reject(new HttpError(413, 'Too large')); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch { reject(new HttpError(400, 'Bad request')); } });
    req.on('error', reject);
  });

  async function api(req, res, url) {
    const [what, rawName] = url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent);
    const route = `${req.method} ${what}${rawName === undefined ? '' : '/:name'}`;
    const ok = (body) => send(res, 200, body);

    switch (route) {
      case 'GET events':
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(': connected\n\n');
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return undefined;
      case 'GET project': return ok({ open: !!project, recent: recent() });
      case 'POST project': return ok(open((await readBody(req)).folder));
      case 'POST folder': return ok({ folder: await pickFolder() });
      case 'GET config': dir(); return ok(config());
      case 'PUT settings': {
        const before = settings(); // throws if the file on disk is one we don't understand, so it is not overwritten
        const s = F.readSettings({ ...(await readBody(req)), version: F.VERSION });
        // Drawing for the other alliance redraws every auto, so each still does the same on the robot.
        const redrawn = before.drawnAlliance === s.drawnAlliance || s.symmetry === 'none' ? [] : names().map(readAuto);
        const locked = redrawn.find((a) => a.locked);
        if (locked) throw new HttpError(409, `The alliance can't change while ${locked.name} can't be read.`);
        const texts = redrawn.map((a) => [a.name, F.stringifyAuto(F.mirrorAuto({ ...a, version: F.VERSION }, s))]);
        write(settingsFile(), `${JSON.stringify(s, null, 2)}\n`);
        for (const [name, text] of texts) {
          const file = autoFile(name), edited = fs.statSync(file).mtime;
          known.set(name, hash(text));
          write(file, text);
          fs.utimesSync(file, edited, edited); // redrawing isn't editing, so they stay in the same order
        }
        if (texts.length) broadcast({ type: 'autos', names: texts.map(([name]) => name) });
        codeKey = JSON.stringify(config());
        return ok(config());
      }
      case 'POST library':
        dir();
        P.installLibrary(project, JAR);
        return ok(config());
      case 'GET autos': return ok(newestFirst().map(readAuto));
      case 'POST autos': {
        const body = await readBody(req);
        const name = String(body.name || '').trim();
        const file = autoFile(name);
        if (names().some((n) => n.toLowerCase() === name.toLowerCase())) throw new HttpError(409, `There is already an auto named ${name}.`);
        const s = settings();
        let auto = F.newAuto(s);
        if (body.copyOf) {
          const from = readAuto(body.copyOf);
          if (from.locked) throw new HttpError(409, from.issues[0]);
          auto = F.readAuto({ ...from, version: F.VERSION });
        }
        // The library needs the settings too, so they exist as soon as there is an auto.
        if (!fs.existsSync(settingsFile())) write(settingsFile(), `${JSON.stringify(s, null, 2)}\n`);
        const text = F.stringifyAuto(auto);
        known.set(name, hash(text));
        write(file, text);
        return ok({ name });
      }
      case 'GET autos/:name': return ok(readAuto(rawName));
      case 'PUT autos/:name': {
        const file = autoFile(rawName);
        const body = await readBody(req);
        // The page says which project it is editing, so a late save can't land in another one.
        if (body.root !== undefined && body.root !== (project && project.root)) throw new HttpError(409, 'Another project was opened.');
        if (readAuto(rawName).locked) throw new HttpError(409, `${rawName}.json can't be read, so it is not overwritten.`);
        const text = F.stringifyAuto(F.readAuto({ ...body, version: F.VERSION }));
        if (hash(text) !== known.get(rawName)) { known.set(rawName, hash(text)); write(file, text); }
        return ok({ ok: true });
      }
      case 'POST autos/:name': { // rename
        const from = autoFile(rawName);
        const name = String((await readBody(req)).name || '').trim();
        const to = autoFile(name);
        if (!fs.existsSync(from)) throw new HttpError(404, `There is no auto named ${rawName}`);
        if (names().some((n) => n !== rawName && n.toLowerCase() === name.toLowerCase())) throw new HttpError(409, `There is already an auto named ${name}.`);
        const seen = known.get(rawName);
        known.delete(rawName);
        known.set(name, seen);
        fs.renameSync(from, to);
        return ok({ name });
      }
      case 'DELETE autos/:name': {
        const file = autoFile(rawName);
        if (!fs.existsSync(file)) throw new HttpError(404, `There is no auto named ${rawName}`);
        known.delete(rawName);
        fs.rmSync(file);
        return ok({ ok: true });
      }
      default: throw new HttpError(404, 'not found');
    }
  }

  function serveStatic(res, url) {
    const full = path.join(PUBLIC, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!full.startsWith(PUBLIC + path.sep)) return send(res, 403, 'forbidden', 'text/plain');
    return fs.readFile(full, (err, data) => (err ? send(res, 404, 'not found', 'text/plain')
      : send(res, 200, data, MIME[path.extname(full)] || 'application/octet-stream')));
  }

  const server = http.createServer(async (req, res) => {
    try {
      // It writes files, so only answer requests addressed to this machine, and require a custom
      // header on writes, which other web pages can't send.
      const host = (req.headers.host || '').replace(/:\d+$/, '');
      if (host !== 'localhost' && host !== '127.0.0.1') return send(res, 403, 'forbidden', 'text/plain');
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (!url.pathname.startsWith('/api/')) return serveStatic(res, url);
      if (req.method !== 'GET' && req.headers['x-pathviz'] !== '1') return send(res, 403, { error: 'forbidden' });
      return await api(req, res, url);
    } catch (e) {
      return send(res, e.status || (e instanceof F.FormatError ? 400 : 500), { error: e.message });
    }
  });

  return {
    open,
    openLast() { const [last] = recent(); if (last) try { open(last); } catch { /* moved or deleted: the page asks */ } },
    listen: (port) => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => resolve(server.address().port));
    }),
    close: () => { unwatch(); for (const c of clients) c.end(); server.close(); },
  };
}

module.exports = { createApp };

if (require.main === module) {
  const app = createApp();
  const folder = process.argv[2];
  if (folder) {
    try { app.open(path.resolve(folder)); } catch (e) { console.error(e.message); process.exit(1); }
  }
  app.listen(Number(process.env.PORT) || 4141).then(
    (port) => console.log(`Path Visualizer: http://localhost:${port}`),
    (e) => { console.error(e.code === 'EADDRINUSE' ? 'That port is in use. Set PORT to another one.' : e.message); process.exit(1); });
}
