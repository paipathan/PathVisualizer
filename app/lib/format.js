'use strict';

// The files the app and the Java library share: settings.json and autos/<Name>.json.
// library/src/main/java/pathviz/{Settings,AutoFile}.java read exactly this.

const VERSION = 1;

// What the robot can run into on this season's field: { x, y, width, height } in inches, from the
// lower left corner. Projects that haven't drawn their own use these. The walls always count.
const DEFAULT_COLLISIONS = [ // the two bars of the structure in the middle
  { x: 46.5, y: 52, width: 2, height: 40 },
  { x: 95.5, y: 52, width: 2, height: 40 },
];

const DEFAULT_SETTINGS = {
  version: VERSION,
  fieldSize: 144,
  drawnAlliance: 'red',
  symmetry: 'rotate',
  eventLeadSeconds: 0.1,
  robot: { width: 18, length: 18 },
  // Driver Station names of the teleops to select after an auto; empty for none.
  teleops: { red: '', blue: '' },
  // Numbers left out here are read from the project's Pedro constants.
  motion: {},
  // Only the app reads these. boxes is null for DEFAULT_COLLISIONS.
  collisions: { on: true, boxes: null },
  // Names to offer besides the ones found in the code.
  commands: [],
};

const SYMMETRIES = ['rotate', 'mirrorX', 'mirrorY', 'none'];
const HEADING_POINTS = { default: [], linear: ['from', 'to'], constant: ['point'], tangent: [], reverseTangent: [], facing: ['point'] };
const MOTION = ['maxVelocity', 'naturalDecel', 'brakeLinear', 'brakeQuadratic', 'accelTimeConstant'];

// The name of a point or path.
const isName = (s) => typeof s === 'string' && /^[A-Za-z_](?:[A-Za-z0-9_ ]*[A-Za-z0-9_])?$/.test(s);
const isAutoName = (s) => typeof s === 'string' && /^[A-Za-z0-9_](?:[A-Za-z0-9_ -]{0,58}[A-Za-z0-9_])?$/.test(s)
  && !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s);
const isCommand = (s) => typeof s === 'string' && s.trim() === s && s.length > 0 && s.length <= 80;
const num = (v, lo = -Infinity, hi = Infinity) => Number.isFinite(v) && v >= lo && v <= hi;
const round = (v, places) => Number(v.toFixed(places));

class FormatError extends Error {}
const need = (ok, message) => { if (!ok) throw new FormatError(message); };

function checkVersion(json, what) {
  need(json && typeof json === 'object' && !Array.isArray(json), `${what} should hold a JSON object`);
  need(json.version === VERSION, `${what} is format version ${json.version}; this app reads version ${VERSION}. Update the app.`);
}

// -> a complete, checked settings object. Throws FormatError.
function readSettings(json) {
  checkVersion(json, 'settings.json');
  const robot = { ...DEFAULT_SETTINGS.robot, ...json.robot };
  const s = {
    ...DEFAULT_SETTINGS, ...json,
    robot: { width: robot.width, length: robot.length },
    teleops: { ...DEFAULT_SETTINGS.teleops, ...json.teleops },
    motion: { ...json.motion },
    collisions: { ...DEFAULT_SETTINGS.collisions, ...json.collisions },
    commands: json.commands || [],
  };
  need(num(s.fieldSize, 1, 1000), 'Field size must be a positive number');
  need(['red', 'blue'].includes(s.drawnAlliance), 'Drawn alliance must be red or blue');
  need(SYMMETRIES.includes(s.symmetry), 'Unknown field symmetry');
  need(num(s.eventLeadSeconds, 0, 5), 'Marker lead must be 0 to 5 seconds');
  need([s.teleops.red, s.teleops.blue].every((n) => n === '' || isCommand(n)), 'Teleop names must be up to 80 characters, without spaces at the ends');
  need(num(s.robot.width, 1, 60) && num(s.robot.length, 1, 60), 'Robot size must be 1 to 60 inches');
  for (const k of Object.keys(s.motion)) {
    need(MOTION.includes(k), `Unknown motion setting ${k}`);
    need(num(s.motion[k], 0) && (s.motion[k] > 0 || k.startsWith('brake')), `${k} must be a positive number`);
  }
  const { on, boxes } = s.collisions;
  need(typeof on === 'boolean', 'Collisions must be on or off');
  need(boxes === null || (Array.isArray(boxes) && boxes.length <= 500 && boxes.every((b) => b && num(b.x, 0, 1000) && num(b.y, 0, 1000)
    && num(b.width, 0.1, 1000) && num(b.height, 0.1, 1000))), 'Collision boxes must be on the field and at least 0.1 inches wide');
  s.collisions = { on, boxes: boxes && boxes.map((b) => ({ x: round(b.x, 2), y: round(b.y, 2), width: round(b.width, 2), height: round(b.height, 2) })) };
  need(Array.isArray(s.commands) && s.commands.every(isCommand), 'Command names must be 1 to 80 characters, without spaces at the ends');
  s.commands = [...new Set(s.commands)];
  return s;
}

// A checked auto, with only the fields the format has, in a fixed order so diffs stay small.
// Throws FormatError.
function readAuto(json, what = 'The auto') {
  checkVersion(json, what);
  const { points = [], paths = [], steps = [] } = json;
  need(Array.isArray(points) && Array.isArray(paths) && Array.isArray(steps), `${what}: points, paths and steps must be lists`);

  const pointNames = new Set();
  const outPoints = points.map((p) => {
    need(p && isName(p.name), `"${p && p.name}" is not a valid point name`);
    need(!pointNames.has(p.name), `There are two points named ${p.name}`);
    pointNames.add(p.name);
    need(num(p.x) && num(p.y) && num(p.heading), `${p.name} has a coordinate that is not a number`);
    return { name: p.name, x: round(p.x, 2), y: round(p.y, 2), heading: round(p.heading, 2) };
  });

  const pathNames = new Set();
  const outPaths = paths.map((p) => {
    need(p && isName(p.name), `"${p && p.name}" is not a valid path name`);
    need(!pathNames.has(p.name), `There are two paths named ${p.name}`);
    pathNames.add(p.name);
    need(Array.isArray(p.points) && p.points.length >= 2, `${p.name} needs at least two points`);
    for (const n of p.points) need(pointNames.has(n), `${p.name} uses a point that does not exist: ${n}`);
    const mode = p.heading && p.heading.mode;
    need(Object.hasOwn(HEADING_POINTS, mode || ''), `${p.name} has an unknown heading mode`);
    const heading = { mode };
    for (const k of HEADING_POINTS[mode]) {
      need(pointNames.has(p.heading[k]), `${p.name}: its heading uses a point that does not exist`);
      heading[k] = p.heading[k];
    }
    const out = { name: p.name, points: [...p.points], heading };
    const targets = p.headingTargets || [];
    need(Array.isArray(targets), `${p.name}: heading targets must be a list`);
    if (targets.length) {
      need(mode !== 'default', `${p.name}: heading targets need a heading mode`);
      out.headingTargets = targets.map((t) => {
        need(num(t.at) && t.at > 0 && t.at < 1 && num(t.degrees), `${p.name} has an invalid heading target`);
        return { at: round(t.at, 3), degrees: round(t.degrees, 2) };
      });
    }
    return out;
  });

  const outSteps = steps.map((s, i) => {
    const where = `Step ${i + 1}`;
    if (s && s.type === 'wait') {
      need(num(s.seconds, 0, 600), `${where}: a wait is 0 to 600 seconds`);
      return { type: 'wait', seconds: round(s.seconds, 3) };
    }
    if (s && s.type === 'command') {
      need(isCommand(s.name), `${where} has no valid command name`);
      return { type: 'command', name: s.name };
    }
    need(s && s.type === 'path', `${where} has an unknown type`);
    need(pathNames.has(s.name), `${where} follows a path that does not exist: ${s.name}`);
    const events = s.events || [];
    need(Array.isArray(events), `${where}: events must be a list`);
    return {
      type: 'path', name: s.name,
      events: events.map((e) => {
        if (e && e.type === 'marker') {
          need(num(e.at, 0, 1), `${where}: a marker's position is 0 to 1`);
          need(isCommand(e.command), `${where} has a marker with no valid command name`);
          return { type: 'marker', at: round(e.at, 3), command: e.command };
        }
        need(e && e.type === 'zone', `${where} has an unknown event`);
        need(num(e.from, 0, 1) && num(e.to, 0, 1) && e.from < e.to, `${where}: a speed zone must end after it starts`);
        need(num(e.speed, 0.001, 1), `${where}: a zone's speed is a fraction of full speed, above 0 and up to 1`);
        return { type: 'zone', from: round(e.from, 3), to: round(e.to, 3), speed: round(e.speed, 3) };
      }),
    };
  });
  return { version: VERSION, points: outPoints, paths: outPaths, steps: outSteps };
}

// One point, step or event per line: readable, and two people's edits merge more often.
function stringifyAuto(auto) {
  const list = (items, pad, one = JSON.stringify) => (items.length ? `[\n${items.map((x) => `${pad}  ${one(x)}`).join(',\n')}\n${pad}]` : '[]');
  const step = (s) => (s.type === 'path' && s.events.length
    ? `{"type":"path","name":${JSON.stringify(s.name)},"events":${list(s.events, '    ')}}` : JSON.stringify(s));
  return `{\n  "version": ${auto.version},\n  "points": ${list(auto.points, '  ')},\n  "paths": ${list(auto.paths, '  ')},\n  "steps": ${list(auto.steps, '  ', step)}\n}\n`;
}

// The same auto for the other alliance, in the other alliance's coordinates.
function mirrorAuto(auto, { symmetry, fieldSize: n }) {
  const x = ['rotate', 'mirrorX'].includes(symmetry) ? (v) => n - v : (v) => v;
  const y = ['rotate', 'mirrorY'].includes(symmetry) ? (v) => n - v : (v) => v;
  const turn = { rotate: (d) => d + 180, mirrorX: (d) => 180 - d, mirrorY: (d) => -d }[symmetry] || ((d) => d);
  const heading = (d) => ((turn(d) % 360) + 360) % 360;
  return readAuto({
    ...auto,
    points: auto.points.map((p) => ({ ...p, x: x(p.x), y: y(p.y), heading: heading(p.heading) })),
    paths: auto.paths.map((p) => (p.headingTargets ? { ...p, headingTargets: p.headingTargets.map((t) => ({ ...t, degrees: heading(t.degrees) })) } : p)),
  });
}

const newAuto = (settings) => readAuto({
  version: VERSION,
  points: [{ name: 'Start', x: settings.fieldSize / 2 - settings.robot.width / 2 - 1, y: settings.robot.length / 2, heading: 90 }],
});

module.exports = { VERSION, DEFAULT_SETTINGS, DEFAULT_COLLISIONS, MOTION, FormatError, readSettings, readAuto, stringifyAuto, mirrorAuto, newAuto, isAutoName, isName };
