'use strict';

// Finds and reads an FTC project: where its autos live, which commands its code registers, and
// the robot numbers it is tuned with. Nothing here depends on how a team lays out its own code.

const fs = require('fs');
const path = require('path');

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };

const gradleOf = (dir) => ['build.gradle', 'build.gradle.kts'].map((f) => path.join(dir, f)).find((f) => fs.existsSync(f)) || null;
const isAppModule = (dir) => {
  const g = gradleOf(dir);
  return !!g && isDir(path.join(dir, 'src', 'main')) && /com\.android\.application|build\.common\.gradle/.test(read(g) || '');
};

// Any folder of the project will do: the root, TeamCode, or something inside them.
// -> { root, module, name } or null.
function findProject(folder) {
  let dir = path.resolve(folder);
  if (!isDir(dir)) return null;
  for (;;) {
    if (isAppModule(dir)) {
      const up = path.dirname(dir);
      const root = ['settings.gradle', 'settings.gradle.kts'].some((f) => fs.existsSync(path.join(up, f))) ? up : dir;
      return { root, module: dir, name: path.basename(root) };
    }
    const team = path.join(dir, 'TeamCode');
    if (isAppModule(team)) return { root: dir, module: team, name: path.basename(dir) };
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

const dataDir = (project) => path.join(project.module, 'src', 'main', 'resources', 'pathviz');

// ---- source scan ------------------------------------------------------------

function sources(project) {
  const out = [];
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\.(java|kt)$/.test(e.name)) out.push(full);
    }
  };
  for (const d of ['java', 'kotlin']) walk(path.join(project.module, 'src', 'main', d));
  return out;
}

// Blanks comments but leaves strings alone ("http://..." is not a comment).
const stripComments = (src) => src.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => (m[0] === '/' ? ' ' : m));

const unescape = (s) => { try { return JSON.parse(`"${s}"`); } catch { return s; } };

// The names passed to PathVisualizer.registerNamedCommand("...", command), and the Foresight numbers playback needs.
function scan(project) {
  const commands = new Set();
  const robot = {};
  let usesLibrary = false;
  for (const file of sources(project)) {
    const raw = read(file);
    if (!raw || !/PathVisualizer|maxAchievableForwardVelocity/.test(raw)) continue;
    const src = stripComments(raw);
    if (/import\s+pathviz\./.test(src)) {
      if (/PathVisualizer\s*\.\s*configure\s*\(/.test(src)) usesLibrary = true;
      for (const m of src.matchAll(/\bregisterNamedCommand\s*\(\s*"((?:\\.|[^"\\])*)"\s*,/g)) commands.add(unescape(m[1]));
    }
    const N = String.raw`\(?\s*(-?[\d.]+(?:[eE]-?\d+)?)`;
    const num = (key, re) => { const m = re.exec(src); const v = m ? parseFloat(m[1]) : NaN; if (Number.isFinite(v)) robot[key] = v; };
    num('maxVelocity', new RegExp(String.raw`maxAchievableForwardVelocity\s*\.\s*set\s*${N}`));
    num('naturalDecel', new RegExp(String.raw`naturalForwardDeceleration\s*\.\s*set\s*${N}`));
    num('brakeLinear', new RegExp(String.raw`linearBrakeCoefficients\s*\.\s*set\s*\(\s*Matrix\s*\.\s*diag\s*${N}`));
    num('brakeQuadratic', new RegExp(String.raw`quadraticBrakeCoefficients\s*\.\s*set\s*\(\s*Matrix\s*\.\s*diag\s*${N}`));
  }
  return { commands: [...commands].sort((a, b) => a.localeCompare(b)), robot, usesLibrary };
}

// ---- installing the library ---------------------------------------------------

// It goes in as a small Maven repository in the module's libs folder. Android Studio only shows the
// library's docs if it knows the source, and it doesn't look for the source of a plain jar.
const LIBRARY = 'pathviz:pathviz:local';
const libraryFile = (project, end) => path.join(project.module, 'libs', 'pathviz', 'pathviz', 'local', `pathviz-local${end}`);
const DEPENDENCY = /['"]pathviz:pathviz:local['"]/;
const REPOSITORY = /url\s*=?\s*(uri\s*\(\s*)?['"]libs['"]/;
const POM = `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>pathviz</groupId>
  <artifactId>pathviz</artifactId>
  <version>local</version>
</project>
`;
// How versions up to 0.1.4 installed it.
const OLD_JAR = (project) => path.join(project.module, 'libs', 'pathviz.jar');
const OLD_DEPENDENCY = /files\s*\(\s*['"]libs\/pathviz\.jar['"]\s*\)/;

// The library's files: [where the app has it, where the project gets it].
const libraryFiles = (project, bundled) => ['.jar', '-sources.jar'].map((end) => [bundled.replace(/\.jar$/, end), libraryFile(project, end)]);
const sameFile = (a, b) => fs.existsSync(a) && fs.existsSync(b) && fs.readFileSync(a).equals(fs.readFileSync(b));

// What the library runs on. Fresh FTC projects have none of it. `old` matches versions it can't use.
const NEEDS = [
  {
    name: 'Pedro Pathing', has: /com\.pedropathing(:|["'])/, old: /com\.pedropathing:(ftc\b|(core|revhub):[012]\.)/,
    add: ['com.pedropathing:revhub:3.0.2', 'com.pedropathing:tuning:1.0.3'],
  },
  { name: 'Ivy', has: /com\.pedropathing\.ivy/, add: ['com.pedropathing.ivy:pedro:1.1.1'] },
  {
    name: 'NextFTC', has: /dev\.nextftc\.v2(:robot|["'])/, old: /dev\.nextftc(:|["'])/,
    add: ['dev.nextftc.v2:hardware:0.3.0', 'dev.nextftc.v2:robot:0.3.0'],
  },
  // NextFTC only brings Sloth along at runtime, but code that uses NextFTC needs it to compile.
  { name: 'Sloth', has: /dev\.frozenmilk\.sinister(:Sloth|["'])/, add: ['dev.frozenmilk.sinister:Sloth:0.3.2'] },
];
const DAIRY = 'https://repo.dairy.foundation/releases/'; // has Sloth

// Unlike in Java, single quotes hold whole strings ('https://...').
const stripGradle = (src) => src.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => (m[0] === '/' ? ' ' : m));

// Everything the module's build can get dependencies from, without comments.
function buildFiles(project) {
  let out = '';
  for (const dir of new Set([project.module, project.root, path.join(project.root, 'gradle')])) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const f of names) {
      if (/\.gradle(\.kts)?$/.test(f)) out += `${stripGradle(read(path.join(dir, f)) || '')}\n`;
      else if (f.endsWith('.toml')) out += `${(read(path.join(dir, f)) || '').replace(/^\s*#.*$/gm, '')}\n`;
    }
  }
  return out;
}

// -> missing: names of what the build lacks; outdated: names of what is there but too old to use.
function libraryStatus(project, bundled) {
  const build = buildFiles(project);
  const outdated = NEEDS.filter((n) => n.old && n.old.test(build)).map((n) => n.name);
  const missing = NEEDS.filter((n) => !n.has.test(build) && !outdated.includes(n.name)).map((n) => n.name);
  const gradle = stripGradle(read(gradleOf(project.module)) || '');
  const isNew = fs.existsSync(libraryFile(project, '.jar')) && DEPENDENCY.test(gradle) && REPOSITORY.test(gradle);
  const installed = isNew || (fs.existsSync(OLD_JAR(project)) && OLD_DEPENDENCY.test(gradle));
  const current = isNew && fs.existsSync(libraryFile(project, '.pom')) && libraryFiles(project, bundled).every(([from, to]) => sameFile(from, to));
  return { installed, current, missing, outdated };
}

// Copies the library in, and adds it and whatever it needs to the module's dependencies.
function installLibrary(project, bundled) {
  if (!libraryFiles(project, bundled).every(([from]) => fs.existsSync(from))) throw new Error('This copy of the app has no library in it. Run "gradlew vendor" in library/.');
  const { missing, outdated } = libraryStatus(project, bundled);
  if (outdated.length) throw new Error(`This project uses an old version of ${outdated.join(' and ')}. Update it to Pedro Pathing 3 and NextFTC v2 first; nothing was changed.`);
  const gradle = gradleOf(project.module);
  const src = read(gradle);
  const kts = gradle.endsWith('.kts');
  const eol = src.includes('\r\n') ? '\r\n' : '\n';
  const lines = [];
  const upgraded = src.replace(OLD_DEPENDENCY, kts ? `"${LIBRARY}"` : `'${LIBRARY}'`);
  if (!DEPENDENCY.test(stripGradle(upgraded))) lines.push(kts ? `implementation("${LIBRARY}")` : `implementation '${LIBRARY}'`);
  for (const n of NEEDS) if (missing.includes(n.name)) for (const d of n.add) lines.push(kts ? `implementation("${d}")` : `implementation '${d}'`);
  let next = upgraded;
  if (lines.length) {
    const added = lines.map((l) => `    ${l}${eol}`).join('');
    // Only a top-level block: buildscript { dependencies { } } is something else.
    const block = /^dependencies\s*\{[^\n]*\n/m.exec(next);
    next = block
      ? next.slice(0, block.index + block[0].length) + added + next.slice(block.index + block[0].length)
      : `${next.replace(/\s*$/, '')}${eol}${eol}dependencies {${eol}${added}}${eol}`;
  }
  const repositories = [];
  if (!REPOSITORY.test(stripGradle(src))) repositories.push('libs');
  if (missing.includes('Sloth') && !buildFiles(project).includes('repo.dairy.foundation/releases')) repositories.push(DAIRY);
  if (repositories.length) {
    const block = /^dependencies\s*\{/m.exec(next);
    const at = block ? block.index : next.length;
    const added = repositories.map((url) => `    maven { url = ${kts ? `uri("${url}")` : `'${url}'`} }${eol}`).join('');
    next = `${next.slice(0, at)}repositories {${eol}${added}}${eol}${eol}${next.slice(at)}`;
  }
  fs.mkdirSync(path.dirname(libraryFile(project, '')), { recursive: true });
  for (const [from, to] of libraryFiles(project, bundled)) fs.copyFileSync(from, to);
  fs.writeFileSync(libraryFile(project, '.pom'), POM);
  if (next !== src) fs.writeFileSync(gradle, next);
  fs.rmSync(OLD_JAR(project), { force: true });
}

module.exports = { findProject, dataDir, scan, libraryStatus, installLibrary, stripComments };
