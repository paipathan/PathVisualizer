'use strict';

// Starts a packaged copy of the app with its own profile and a small robot project to open.

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 9344;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, what) => { if (!ok) throw new Error(`failed: ${what}`); console.log(`ok: ${what}`); };
async function until(fn, what, seconds = 20) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(250)) if (await fn()) { check(true, what); return; }
  check(false, what);
}

function robotProject(dir) {
  const module_ = path.join(dir, 'TeamCode');
  fs.mkdirSync(path.join(module_, 'src', 'main', 'java'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'settings.gradle'), "include ':TeamCode'\n");
  fs.writeFileSync(path.join(module_, 'build.gradle'), "apply from: '../build.common.gradle'\n\ndependencies {\n}\n");
  fs.writeFileSync(path.join(module_, 'src', 'main', 'java', 'Robot.java'), 'import pathviz.PathVisualizer; class Robot { void a() { PathVisualizer.registerNamedCommand("Shoot", x); } }');
  return module_;
}

async function launch(exe) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pathviz-check-')));
  const child = spawn(exe, [`--user-data-dir=${path.join(tmp, 'profile')}`, `--remote-debugging-port=${PORT}`], { stdio: 'inherit' });
  const exited = () => child.exitCode !== null || !!child.signalCode;
  const close = async () => {
    child.kill();
    for (let i = 0; i < 20 && !exited(); i++) await sleep(250);
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* the system clears it */ }
  };
  try {
    let page = null;
    for (let i = 0; i < 120 && !page; i++) {
      if (exited()) throw new Error(`the app quit (${child.exitCode ?? child.signalCode})`);
      try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((x) => x.type === 'page' && x.url.startsWith('http://127.0.0.1')); } catch { /* not up yet */ }
      if (!page) await sleep(500);
    }
    if (!page) throw new Error('the app did not open a window');

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0;
    const waiting = new Map();
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); } };
    const cdp = (method, params = {}) => new Promise((resolve) => { waiting.set(++id, resolve); ws.send(JSON.stringify({ id, method, params })); });
    const run = async (expression) => {
      const { result } = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    };
    const api = (method, url, body) => run(`fetch('/api${url}', { method: '${method}', headers: { 'x-pathviz': '1' }, body: ${JSON.stringify(JSON.stringify(body))} })
      .then(async (r) => { const b = await r.json(); if (!r.ok) throw new Error(b.error); return b; })`);
    const loaded = async () => { for (let i = 0; i < 80 && !(await run('location.protocol === "http:" && document.readyState === "complete"')); i++) await sleep(250); };
    const reload = async () => { await cdp('Page.reload'); await sleep(1500); await loaded(); };
    const screenshot = async (file) => fs.writeFileSync(file, Buffer.from((await cdp('Page.captureScreenshot')).result.data, 'base64'));
    await loaded();
    return { tmp, run, api, reload, screenshot, exited, close };
  } catch (e) { await close(); throw e; }
}

// Runs body with the app open, and sets the exit code.
async function withApp(exe, body) {
  let app = null;
  try { app = await launch(exe); await body(app); } catch (e) { console.error(e.message); process.exitCode = 1; }
  if (app) await app.close();
  process.exit();
}

module.exports = { withApp, robotProject, check, until, sleep };
