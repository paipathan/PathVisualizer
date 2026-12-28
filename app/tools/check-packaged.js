'use strict';

// Starts a packaged copy of the app and uses it: opens a project, installs the library, makes an auto.
//   node tools/check-packaged.js <path of the program> [screenshot.png]

const fs = require('fs');
const path = require('path');
const { withApp, robotProject, check, until } = require('./driver');

const [exe, shot] = process.argv.slice(2);

withApp(exe, async ({ tmp, run, api, reload, screenshot }) => {
  const project = path.join(tmp, 'Robot Code');
  const module_ = robotProject(project);
  check(await run('typeof window.pathvizDesktop.pickFolder === "function"'), 'the folder picker is connected');
  const config = await api('POST', '/project', { folder: project });
  check(config.commands.includes('Shoot'), 'opens a project and finds its commands');
  check((await api('POST', '/library', {})).library.installed, 'installs the library');
  check(fs.statSync(path.join(module_, 'libs', 'pathviz', 'pathviz', 'local', 'pathviz-local.jar')).size > 1000, 'the jar is in the project');
  await api('POST', '/autos', { name: 'Check' });
  check(fs.existsSync(path.join(module_, 'src', 'main', 'resources', 'pathviz', 'autos', 'Check.json')), 'saves an auto');
  await reload();
  await until(() => run('!!document.querySelector(".auto .name") && !document.querySelector("dialog[open]")'), 'shows the auto on the first page');
  await run('document.querySelector(".auto:not(.new) .open").click()');
  await until(() => run('document.querySelector("#auto-name").textContent === "Check"'), 'opens the auto');
  await run('document.querySelector(".add > button").click(); document.querySelectorAll(".add-menu button")[1].click()');
  check(await run('document.querySelector(".steps select").innerText.includes("Shoot")'), 'offers the command in the routine');
  if (shot) await screenshot(shot);
});
