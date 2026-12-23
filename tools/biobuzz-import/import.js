'use strict';

// Converts the BioBuzz autos written by the old in-repo editor (Java files with a nested
// <Name>Paths class and a routine()) to Path Visualizer JSON. The Java files are left alone.
//
//   node tools/biobuzz-import/import.js <project folder> [--write]

const fs = require('fs');
const path = require('path');
const { parse } = require('./javaPaths');
const { parseRoutine } = require('./routine');
const P = require('../../app/lib/project');
const F = require('../../app/lib/format');

const args = process.argv.slice(2);
const writing = args.includes('--write');
const folder = args.find((a) => !a.startsWith('--'));
const project = folder && P.findProject(folder);
if (!project) { console.error('Usage: node import.js <FTC project folder> [--write]'); process.exit(1); }

const words = (s) => s.toLowerCase().split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
const commandName = (c) => (c.type === 'bar' ? `Flower Bar ${words(c.value)}` : words(c.value));
const used = new Set();
const command = (c) => { const n = commandName(c); used.add(n); return n; };

const out = P.dataDir(project);
const autoDir = path.join(project.module, 'src/main/java/org/firstinspires/ftc/teamcode/auto');
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
let failed = 0;

for (const file of fs.readdirSync(autoDir).filter((f) => f.endsWith('.java'))) {
  const source = fs.readFileSync(path.join(autoDir, file), 'utf8');
  const model = parse(source, { nested: true });
  if (!model.className) continue;
  const name = file.replace(/\.java$/, '');
  const target = path.join(out, 'autos', `${name}.json`);
  const routine = parseRoutine(source);
  const issues = [...model.issues, ...(routine ? routine.issues : ['no routine()'])];
  if (!issues.length && fs.existsSync(target)) issues.push('already converted; delete the JSON file to convert it again');
  if (issues.length) { failed++; console.log(`SKIP ${name}: ${issues.join('; ')}`); continue; }
  const auto = F.readAuto({
    version: F.VERSION,
    points: model.points.map((p) => ({ name: p.name, x: p.x, y: p.y, heading: p.h })),
    paths: model.paths.map((p) => ({
      name: p.name, points: p.pts, heading: p.heading, headingTargets: (p.headings || []).map((t) => ({ at: t.at, degrees: t.deg })),
    })),
    steps: routine.steps.map((s) => (s.type === 'wait' ? s
      : s.type !== 'path' ? { type: 'command', name: command(s) }
        : { type: 'path', name: s.path, events: s.events.map((e) => (e.type === 'marker' ? { type: 'marker', at: e.at, command: command(e.command) } : e)) })),
  }, name);
  if (writing) write(target, F.stringifyAuto(auto));
  console.log(`${writing ? 'wrote' : 'ok   '} ${name}: ${auto.paths.length} paths, ${auto.steps.length} steps`);
}

const settingsFile = path.join(out, 'settings.json');
if (writing && !fs.existsSync(settingsFile)) {
  const src = fs.readFileSync(path.join(project.module, 'src/main/java/org/firstinspires/ftc/teamcode/util/Constants.java'), 'utf8');
  const num = (re, d) => { const m = re.exec(src); return m ? parseFloat(m[1]) : d; };
  write(settingsFile, `${JSON.stringify(F.readSettings({
    version: F.VERSION,
    fieldSize: num(/fieldSize\s*=\s*([\d.]+)/, 144),
    drawnAlliance: (/drawnAlliance\s*=\s*Alliance\.(\w+)/.exec(src) || [0, 'RED'])[1].toLowerCase(),
    symmetry: 'rotate', // Alliance.poseFactory() mirrors around the field's center point
    eventLeadSeconds: num(/eventLeadSeconds\s*=\s*([\d.]+)/, 0.1),
    robot: { width: 16, length: 16, rearExtension: 3.88 },
  }), null, 2)}\n`);
}
console.log(`\nCommands to register: ${[...used].sort().join(', ')}`);
if (!writing) console.log('Nothing written. Add --write to write the files.');
process.exitCode = failed ? 1 : 0;
