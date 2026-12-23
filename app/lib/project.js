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

// The names passed to NamedCommands.register("..."), and the Foresight numbers playback needs.
function scan(project) {
  const commands = new Set();
  const robot = {};
  let usesLibrary = false;
  for (const file of sources(project)) {
    const raw = read(file);
    if (!raw || !/NamedCommands|AutoBuilder|maxAchievableForwardVelocity/.test(raw)) continue;
    const src = stripComments(raw);
    if (/import\s+pathviz\./.test(src)) {
      if (/AutoBuilder\s*\.\s*configure\s*\(/.test(src)) usesLibrary = true;
      for (const m of src.matchAll(/\bregister\s*\(\s*"((?:\\.|[^"\\])*)"\s*,/g)) {
        const before = src.slice(0, m.index);
        if (/NamedCommands\s*\.\s*$/.test(before) || /import\s+static\s+pathviz\.NamedCommands/.test(src)) commands.add(unescape(m[1]));
      }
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

const JAR = 'pathviz.jar';
const jarPath = (project) => path.join(project.module, 'libs', JAR);
const DEPENDENCY = /files\s*\(\s*['"]libs\/pathviz\.jar['"]\s*\)/;

function libraryStatus(project, bundled) {
  const jar = jarPath(project);
  const installed = fs.existsSync(jar) && DEPENDENCY.test(read(gradleOf(project.module)) || '');
  const current = installed && fs.existsSync(bundled) && fs.readFileSync(jar).equals(fs.readFileSync(bundled));
  return { installed, current };
}

// Copies the jar in and adds one line to the module's dependencies.
function installLibrary(project, bundled) {
  if (!fs.existsSync(bundled)) throw new Error('This copy of the app has no library in it. Run "gradlew vendor" in library/.');
  const gradle = gradleOf(project.module);
  const src = read(gradle);
  let next = src;
  if (!DEPENDENCY.test(src)) {
    const eol = src.includes('\r\n') ? '\r\n' : '\n';
    const line = gradle.endsWith('.kts') ? `    implementation(files("libs/${JAR}"))` : `    implementation files('libs/${JAR}')`;
    // Only a top-level block: buildscript { dependencies { } } is something else.
    const block = /^dependencies\s*\{[^\n]*\n/m.exec(src);
    next = block
      ? src.slice(0, block.index + block[0].length) + line + eol + src.slice(block.index + block[0].length)
      : `${src.replace(/\s*$/, '')}${eol}${eol}dependencies {${eol}${line}${eol}}${eol}`;
  }
  fs.mkdirSync(path.dirname(jarPath(project)), { recursive: true });
  fs.copyFileSync(bundled, jarPath(project));
  if (next !== src) fs.writeFileSync(gradle, next);
}

module.exports = { findProject, dataDir, scan, libraryStatus, installLibrary, stripComments };
