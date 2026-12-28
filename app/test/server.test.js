'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createApp } = require('../server');
const P = require('../lib/project');
const F = require('../lib/format');

function robotProject(t, gradle = "apply from: '../build.common.gradle'\n\ndependencies {\n    implementation project(':FtcRobotController')\n}\n") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pathviz-'));
  const put = (f, text) => { const full = path.join(root, f); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, text); return full; };
  put('settings.gradle', "include ':TeamCode'");
  put('TeamCode/build.gradle', gradle);
  put('TeamCode/src/main/java/a/Auto.java', `package a; import pathviz.PathVisualizer;
    class Auto { String url = "http://x"; void i() {
      PathVisualizer.registerNamedCommand("Shoot", x); // PathVisualizer.registerNamedCommand("Commented", null)
      PathVisualizer
          .registerNamedCommand( "Say \\"hi\\"", y); other.register("Other", 1); } }`);
  put('TeamCode/src/main/java/a/Constants.java', 'c.maxAchievableForwardVelocity.set(76.2); c.linearBrakeCoefficients.set(Matrix.diag(0.05, 0.06));');
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  return { root, put, file: (f) => path.join(root, f) };
}

async function running(t, proj) {
  const app = createApp({ stateDir: path.join(proj.root, 'state') });
  const port = await app.listen(0);
  t.after(() => app.close());
  const call = async (method, url, body, headers = { 'x-pathviz': '1' }) => {
    const res = await fetch(`http://127.0.0.1:${port}/api${url}`, { method, headers, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { app, port, call };
}

const ALL = ['Pedro Pathing', 'Ivy', 'NextFTC', 'Sloth'];
const DATA = 'TeamCode/src/main/resources/pathviz';

test('finds the project from the root, the module or a folder inside', (t) => {
  const p = robotProject(t);
  for (const f of ['.', 'TeamCode', 'TeamCode/src/main/java/a']) {
    const found = P.findProject(p.file(f));
    assert.equal(found.root, p.root);
    assert.equal(found.module, p.file('TeamCode'));
  }
  assert.equal(P.findProject(os.tmpdir()), null);
});

test('reads command names and robot numbers from code, not comments', (t) => {
  const s = P.scan(P.findProject(robotProject(t).root));
  assert.deepEqual(s.commands, ['Say "hi"', 'Shoot']);
  assert.deepEqual(s.robot, { maxVelocity: 76.2, brakeLinear: 0.05 });
});

test('installs the library once, whatever the build file looks like', (t) => {
  const jar = path.join(__dirname, '../vendor/pathviz.jar');
  for (const gradle of [undefined, "apply from: '../build.common.gradle'\n", "buildscript {\n    dependencies {\n    }\n}\napply from: '../build.common.gradle'\r\n"]) {
    const p = robotProject(t, gradle);
    const project = P.findProject(p.root);
    assert.deepEqual(P.libraryStatus(project, jar), { installed: false, current: false, missing: ALL, outdated: [] });
    P.installLibrary(project, jar);
    P.installLibrary(project, jar);
    assert.deepEqual(P.libraryStatus(project, jar), { installed: true, current: true, missing: [], outdated: [] });
    const text = fs.readFileSync(p.file('TeamCode/build.gradle'), 'utf8');
    for (const once of ['pathviz:pathviz:local', "url = 'libs'", 'pedropathing:revhub', 'ivy:pedro', 'v2:robot', 'sinister:Sloth', 'repo.dairy.foundation']) assert.equal(text.split(once).length, 2, once);
    assert.ok(text.search(/^repositories \{/m) < text.search(/^dependencies \{/m));
    assert.match(text, /^dependencies \{\r?\n {4}implementation 'pathviz:pathviz:local'/m);
    // Android Studio shows the docs from the sources.
    for (const end of ['.jar', '-sources.jar', '.pom']) assert.ok(fs.existsSync(p.file(`TeamCode/libs/pathviz/pathviz/local/pathviz-local${end}`)), end);
  }
});

test('moves a project over from the plain jar of older versions', (t) => {
  const jar = path.join(__dirname, '../vendor/pathviz.jar');
  const p = robotProject(t);
  const project = P.findProject(p.root);
  P.installLibrary(project, jar);
  const gradle = p.file('TeamCode/build.gradle');
  const now = fs.readFileSync(gradle, 'utf8');
  fs.writeFileSync(gradle, now.replace("'pathviz:pathviz:local'", "files('libs/pathviz.jar')").replace("    maven { url = 'libs' }\n", ''));
  fs.rmSync(p.file('TeamCode/libs/pathviz'), { recursive: true });
  p.put('TeamCode/libs/pathviz.jar', 'old');
  p.put('TeamCode/libs/other.jar', 'theirs');
  assert.deepEqual(P.libraryStatus(project, jar), { installed: true, current: false, missing: [], outdated: [] });
  P.installLibrary(project, jar);
  assert.deepEqual(P.libraryStatus(project, jar), { installed: true, current: true, missing: [], outdated: [] });
  assert.doesNotMatch(fs.readFileSync(gradle, 'utf8'), /pathviz\.jar/);
  assert.deepEqual(fs.readdirSync(p.file('TeamCode/libs')).sort(), ['other.jar', 'pathviz']);
});

test('adds only what the project does not have yet, and leaves old versions alone', (t) => {
  const jar = path.join(__dirname, '../vendor/pathviz.jar');
  const p = robotProject(t);
  const project = P.findProject(p.root);
  const gradle = () => fs.readFileSync(p.file('TeamCode/build.gradle'), 'utf8');
  p.put('build.dependencies.gradle', "repositories { maven { url 'https://repo.dairy.foundation/releases' } }\ndependencies {\n    implementation 'com.pedropathing:revhub:3.0.1'\n    // implementation 'dev.nextftc.v2:robot:0.2.1'\n}\n");
  p.put('gradle/libs.versions.toml', 'ivy = { group = "com.pedropathing.ivy", name = "pedro", version = "1.1.1" }\n');
  assert.deepEqual(P.libraryStatus(project, jar).missing, ['NextFTC', 'Sloth']);
  P.installLibrary(project, jar);
  assert.doesNotMatch(gradle(), /pedropathing|dairy/);
  assert.match(gradle(), /dev\.nextftc\.v2:robot/);

  for (const old of ['com.pedropathing:ftc:2.0.4', 'dev.nextftc:ftc:1.0.1']) {
    const q = robotProject(t, `dependencies {\n    implementation '${old}'\n}\n// com.android.application\n`);
    const before = fs.readFileSync(q.file('TeamCode/build.gradle'), 'utf8');
    assert.throws(() => P.installLibrary(P.findProject(q.root), jar), /old version/);
    assert.equal(fs.readFileSync(q.file('TeamCode/build.gradle'), 'utf8'), before);
    assert.ok(!fs.existsSync(q.file('TeamCode/libs')));
  }
});

test('creates, edits, copies and deletes autos', async (t) => {
  const p = robotProject(t);
  const { call } = await running(t, p);
  assert.equal((await call('GET', '/autos')).status, 409);
  assert.equal((await call('POST', '/project', { folder: os.tmpdir() })).status, 400);
  assert.equal((await call('POST', '/project', { folder: p.root })).status, 200);
  assert.equal((await call('POST', '/autos', { name: 'Two Tip' })).status, 200);
  assert.ok(fs.existsSync(p.file(`${DATA}/settings.json`)));
  assert.equal((await call('POST', '/autos', { name: 'two tip' })).status, 409);
  for (const name of ['', '../x', 'a/b', 'CON', 'x.']) assert.equal((await call('POST', '/autos', { name })).status, 400, name);

  const auto = {
    points: [{ name: 'start', x: 10, y: 10, heading: 0 }, { name: 'a', x: 50.123, y: 10, heading: 90 }],
    paths: [{ name: 'go', points: ['start', 'a'], heading: { mode: 'linear', from: 'start', to: 'a' }, headingTargets: [{ at: 0.5, degrees: 45 }] }],
    steps: [{ type: 'command', name: 'Shoot' }, { type: 'path', name: 'go', events: [{ type: 'marker', at: 0.2, command: 'Shoot' }, { type: 'zone', from: 0.1, to: 0.5, speed: 0.5 }] }, { type: 'wait', seconds: 1 }],
  };
  assert.equal((await call('PUT', '/autos/Two%20Tip', { ...auto, root: p.root })).status, 200);
  assert.equal((await call('PUT', '/autos/Two%20Tip', { ...auto, root: 'elsewhere' })).status, 409);
  const saved = (await call('GET', '/autos/Two%20Tip')).body;
  assert.equal(saved.points[1].x, 50.12);
  assert.deepEqual(saved.steps, auto.steps);
  assert.deepEqual(saved.paths, auto.paths);
  const spaced = JSON.parse(JSON.stringify(auto).replaceAll('"go"', '"Path 2"'));
  assert.equal((await call('PUT', '/autos/Two%20Tip', spaced)).status, 200, 'names can have spaces');
  assert.equal((await call('PUT', '/autos/Two%20Tip', JSON.parse(JSON.stringify(auto).replaceAll('"go"', '"go "')))).status, 400);
  assert.equal((await call('PUT', '/autos/Two%20Tip', auto)).status, 200);
  for (const bad of [{ ...auto, paths: [{ ...auto.paths[0], points: ['start', 'gone'] }] }, { ...auto, steps: [{ type: 'path', name: 'gone' }] },
    { ...auto, points: [{ name: 'start', x: null, y: 0, heading: 0 }] }]) assert.equal((await call('PUT', '/autos/Two%20Tip', bad)).status, 400);
  assert.deepEqual((await call('GET', '/autos/Two%20Tip')).body, saved);

  assert.equal((await call('POST', '/autos', { name: 'Copy', copyOf: 'Two Tip' })).status, 200);
  assert.deepEqual((await call('GET', '/autos/Copy')).body.steps, auto.steps);
  assert.equal((await call('DELETE', '/autos/Copy')).status, 200);
  assert.deepEqual((await call('GET', '/autos')).body.map((x) => x.name), ['Two Tip']);
  assert.ok(Array.isArray((await call('GET', '/autos')).body[0].paths));

  const before = (await call('GET', '/autos/Two%20Tip')).body;
  await call('POST', '/autos', { name: 'Other' });
  const order = async () => (await call('GET', '/autos')).body.map((x) => x.name);
  const age = (name, seconds) => fs.utimesSync(path.join(p.root, DATA, 'autos', `${name}.json`), seconds, seconds);
  age('Other', 1000); age('Two Tip', 2000);
  assert.deepEqual(await order(), ['Two Tip', 'Other'], 'the last edited is first');
  const { settings } = (await call('GET', '/config')).body;
  for (const drawnAlliance of ['blue', 'red']) await call('PUT', '/settings', { ...settings, drawnAlliance });
  assert.deepEqual(await order(), ['Two Tip', 'Other'], 'redrawing for the other alliance keeps the order');
  await call('PUT', '/autos/Other', auto);
  assert.deepEqual(await order(), ['Other', 'Two Tip']);
  assert.equal((await call('POST', '/autos/Two%20Tip', { name: 'other' })).status, 409);
  assert.equal((await call('POST', '/autos/Two%20Tip', { name: '../x' })).status, 400);
  assert.equal((await call('POST', '/autos/Nope', { name: 'Yes' })).status, 404);
  assert.equal((await call('POST', '/autos/Two%20Tip', { name: 'two tip' })).status, 200, 'only the case changes');
  assert.equal((await call('POST', '/autos/two%20tip', { name: 'Two Tip' })).status, 200);
  assert.deepEqual((await call('GET', '/autos/Two%20Tip')).body, before);
  await call('DELETE', '/autos/Other');
});

test('never overwrites files it cannot read', async (t) => {
  const p = robotProject(t);
  const { call } = await running(t, p);
  const auto = p.put(`${DATA}/autos/New.json`, '{"version": 2}');
  const settings = p.put(`${DATA}/settings.json`, '{"version": 9}');
  await call('POST', '/project', { folder: p.root });
  assert.equal((await call('GET', '/autos/New')).body.locked, true);
  assert.equal((await call('PUT', '/autos/New', { points: [], paths: [], steps: [] })).status, 409);
  assert.match((await call('GET', '/config')).body.problem, /version 9/);
  assert.notEqual((await call('PUT', '/settings', F.DEFAULT_SETTINGS)).status, 200);
  assert.equal(fs.readFileSync(auto, 'utf8'), '{"version": 2}');
  assert.equal(fs.readFileSync(settings, 'utf8'), '{"version": 9}');
});

test('refuses writes from other web pages', async (t) => {
  const p = robotProject(t);
  const { call, port } = await running(t, p);
  assert.equal((await call('POST', '/project', { folder: p.root }, {})).status, 403);
  const status = await new Promise((resolve) => http.get({ port, host: '127.0.0.1', path: '/api/project', headers: { host: 'evil.example' } }, (r) => { r.resume(); resolve(r.statusCode); }));
  assert.equal(status, 403);
});

test('notices edits made elsewhere', async (t) => {
  const p = robotProject(t);
  const { call, port } = await running(t, p);
  await call('POST', '/project', { folder: p.root });
  await call('POST', '/autos', { name: 'A' });
  const events = [];
  const req = http.get(`http://127.0.0.1:${port}/api/events`, (r) => r.on('data', (d) => events.push(String(d))));
  t.after(() => req.destroy());
  await new Promise((r) => { setTimeout(r, 700); });
  events.length = 0;
  p.put(`${DATA}/autos/B.json`, F.stringifyAuto(F.newAuto(F.DEFAULT_SETTINGS)));
  p.put('TeamCode/src/main/java/a/More.java', 'import pathviz.*; class M { { PathVisualizer.registerNamedCommand("Climb", z); } }');
  for (let i = 0; i < 40 && !(/"autos"/.test(events.join('')) && /"config"/.test(events.join(''))); i++) await new Promise((r) => { setTimeout(r, 100); });
  assert.match(events.join(''), /"type":"autos","names":\["B"\]/);
  assert.match(events.join(''), /"type":"config"/);
  assert.ok((await call('GET', '/config')).body.commands.includes('Climb'));
});

test('settings written by older versions still open, and keep what this one does not use', () => {
  const teleops = { red: 'Red', blue: '' };
  assert.deepEqual(F.readSettings({ ...F.DEFAULT_SETTINGS, teleops }).teleops, teleops);
});

test('drawing for the other alliance redraws the autos', () => {
  const auto = F.readAuto({
    version: 1,
    points: [{ name: 'Start', x: 10, y: 20.5, heading: 90 }, { name: 'Point 1', x: 100, y: 50, heading: 270 }],
    paths: [{ name: 'Path 1', points: ['Start', 'Point 1'], heading: { mode: 'linear', from: 'Start', to: 'Point 1' }, headingTargets: [{ at: 0.5, degrees: 45 }] }],
    steps: [{ type: 'path', name: 'Path 1', events: [] }],
  });
  const at = (symmetry) => {
    const s = { symmetry, fieldSize: 144 }, m = F.mirrorAuto(auto, s);
    assert.deepEqual(F.mirrorAuto(m, s), auto, `${symmetry} twice changes nothing`);
    return [m.points[0].x, m.points[0].y, m.points[0].heading, m.paths[0].headingTargets[0].degrees];
  };
  assert.deepEqual(at('rotate'), [134, 123.5, 270, 225]);
  assert.deepEqual(at('mirrorX'), [134, 20.5, 90, 135]);
  assert.deepEqual(at('mirrorY'), [10, 123.5, 270, 315]);
});

test('collision boxes are kept in the settings', () => {
  const box = { x: 10, y: 20, width: 30.5, height: 4 };
  const read = (collisions) => F.readSettings({ version: 1, collisions }).collisions;
  assert.deepEqual(read(undefined), { on: true, boxes: null });
  assert.deepEqual(read({ on: false, boxes: [box] }), { on: false, boxes: [box] });
  assert.throws(() => read({ boxes: [{ ...box, width: 0 }] }), F.FormatError);
  assert.throws(() => read({ boxes: [{ ...box, x: '10' }] }), F.FormatError);
  assert.doesNotThrow(() => F.readSettings({ version: 1, collisions: { boxes: F.DEFAULT_COLLISIONS } }));
});
