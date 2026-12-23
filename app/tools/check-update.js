'use strict';

// Offers a packaged Windows copy of the app a newer version from a local server.
//   node tools/check-update.js <path of the program> <screenshot.png> [folder with a newer installer and latest.yml]
// With the folder it updates for real, which replaces the copy installed on this computer, so that
// is for GitHub's machines. Without it, it checks the notice and what happens when a download fails.

const { execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { withApp, robotProject, check, until, sleep } = require('./driver');

const [exe, shot, next] = process.argv.slice(2);
if (next && !process.env.CI) { console.error('A real update is only tested on GitHub.'); process.exit(1); }
const NEW = '99.0.0';
const fake = `version: ${NEW}\nfiles:\n  - url: missing.exe\n    sha512: AAAA\n    size: 1\npath: missing.exe\nsha512: AAAA\nreleaseDate: '2026-01-01T00:00:00.000Z'\n`;

const server = http.createServer((req, res) => {
  const name = path.basename(new URL(req.url, 'http://x').pathname);
  if (!next && name === 'latest.yml') return res.end(fake);
  const file = next && path.join(next, name);
  if (!file || !fs.existsSync(file)) { res.statusCode = 404; return res.end(); }
  res.setHeader('Content-Length', fs.statSync(file).size);
  return fs.createReadStream(file).pipe(res);
}).listen(0, '127.0.0.1', () => {
  // The address the installed copy asks for updates.
  const yml = path.join(path.dirname(exe), 'resources', 'app-update.yml');
  const original = fs.readFileSync(yml, 'utf8');
  check(original.includes('https://github.com/paipathan/PathVisualizer/releases/latest/download'), 'asks GitHub for updates');
  fs.writeFileSync(yml, original.replace(/^url:.*$/m, `url: http://127.0.0.1:${server.address().port}`));
  process.on('exit', () => { if (!next) fs.writeFileSync(yml, original); });

  withApp(exe, async ({ tmp, run, api, reload, screenshot, exited }) => {
    const card = (text) => () => run(`!document.querySelector('#update').hidden && document.querySelector('#update').innerText.includes(${JSON.stringify(text)})`);
    const click = (text) => run(`[...document.querySelectorAll('#update button')].find((b) => b.innerText === ${JSON.stringify(text)}).click()`);
    const project = path.join(tmp, 'Robot Code');
    robotProject(project);
    await api('POST', '/project', { folder: project });
    await reload();
    await until(card(`Path Visualizer ${NEW} is available`), 'the notice shows');
    await screenshot(shot);
    await click('Later');
    check(await run(`document.querySelector('#update').hidden && !document.querySelector('#update-open').hidden`), 'Later leaves a button in the top bar');
    await screenshot(shot.replace('.png', '-later.png'));
    await run(`document.querySelector('#update-open').click()`);
    await until(card('is available'), 'the button brings the notice back');
    await click('Update');
    if (!next) { await until(card("The update didn't work"), 'a failed download says so'); return; }
    await until(exited, 'the app closes to update', 60);
    const version = () => { try { return execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item '${exe}').VersionInfo.ProductVersion`]).toString().trim(); } catch { return ''; } };
    await until(() => version().startsWith(NEW), `version ${NEW} is installed`, 90);
    await until(() => execFileSync('tasklist', ['/FI', 'IMAGENAME eq Path Visualizer.exe']).toString().includes('Path Visualizer.exe'), 'the new version opens by itself', 60);
    await sleep(3000);
    check(execFileSync('tasklist', ['/FI', 'IMAGENAME eq Path Visualizer.exe']).toString().includes('Path Visualizer.exe'), 'and stays open');
    execFileSync('taskkill', ['/F', '/T', '/IM', 'Path Visualizer.exe']);
  });
});
