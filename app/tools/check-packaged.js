'use strict';

// Starts a packaged copy of the app and uses it: opens a project, installs the library, makes an auto.
//   node tools/check-packaged.js <path of the program> [screenshot.png]

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const [exe, shot] = process.argv.slice(2);
const PORT = 9344;
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pathviz-check-')));
const project = path.join(tmp, 'Robot Code');
const module_ = path.join(project, 'TeamCode');
fs.mkdirSync(path.join(module_, 'src', 'main', 'java'), { recursive: true });
fs.writeFileSync(path.join(project, 'settings.gradle'), "include ':TeamCode'\n");
fs.writeFileSync(path.join(module_, 'build.gradle'), "apply from: '../build.common.gradle'\n\ndependencies {\n}\n");
fs.writeFileSync(path.join(module_, 'src', 'main', 'java', 'Robot.java'), 'import pathviz.NamedCommands; class Robot { void a() { NamedCommands.register("Shoot", () -> x); } }');

const child = spawn(exe, [`--user-data-dir=${path.join(tmp, 'profile')}`, `--remote-debugging-port=${PORT}`], { stdio: 'inherit' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function findPage() {
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null || child.signalCode) throw new Error(`the app quit (${child.exitCode ?? child.signalCode})`);
    try {
      const page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((x) => x.type === 'page' && x.url.startsWith('http://127.0.0.1'));
      if (page) return page;
    } catch { /* not up yet */ }
    await sleep(500);
  }
  throw new Error('the app did not open a window');
}

async function main() {
  const ws = new WebSocket((await findPage()).webSocketDebuggerUrl);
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
  const check = (ok, what) => { if (!ok) throw new Error(`failed: ${what}`); console.log(`ok: ${what}`); };

  for (let i = 0; i < 40 && !(await run('location.protocol === "http:" && document.readyState === "complete"')); i++) await sleep(250);
  check(await run('typeof window.pathvizDesktop.pickFolder === "function"'), 'the folder picker is connected');
  const config = await api('POST', '/project', { folder: project });
  check(config.commands.includes('Shoot'), 'opens a project and finds its commands');
  check((await api('POST', '/library', {})).library.installed, 'installs the library');
  check(fs.statSync(path.join(module_, 'libs', 'pathviz.jar')).size > 1000, 'the jar is in the project');
  await api('POST', '/autos', { name: 'Check' });
  check(fs.existsSync(path.join(module_, 'src', 'main', 'resources', 'pathviz', 'autos', 'Check.json')), 'saves an auto');
  await cdp('Page.reload');
  await sleep(3000);
  check(await run('document.body.innerText.includes("Shoot") && !document.querySelector("dialog[open]")'), 'shows the auto');
  if (shot) fs.writeFileSync(shot, Buffer.from((await cdp('Page.captureScreenshot')).result.data, 'base64'));
  ws.close();
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; }).finally(async () => {
  child.kill();
  for (let i = 0; i < 20 && child.exitCode === null && !child.signalCode; i++) await sleep(250);
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* the system clears it */ }
  process.exit();
});
