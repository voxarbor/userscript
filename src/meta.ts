// The userscript header. build.mjs prints it above the bundle; the server rewrites the two URL lines and the
// __VOXARBOR_SERVER__ placeholder when it serves the file.
export const VERSION = '0.11.2';

const FIELDS: [string, string][] = [
  ['name', 'VoxArbor UA'],
  ['namespace', 'voxarbor'],
  ['version', VERSION],
  ['description', 'Ukrainian voice-over for videos via a self-hosted VoxArbor UA server'],
  ['match', '*://*.youtube.com/*'],
  ['match', '__VOXARBOR_SERVER__/panel/install*'], // «Скрипт»: connects there by itself (core/autolink.ts)
  // @match has no negation: YouTube Music and YouTube Studio are youtube.com hosts with nothing to voice over
  ['exclude', '*://music.youtube.com/*'],
  ['exclude', '*://studio.youtube.com/*'],
  ['grant', 'GM_xmlhttpRequest'],
  ['grant', 'GM_getValue'],
  ['grant', 'GM_setValue'],
  ['grant', 'GM_registerMenuCommand'],
  ['grant', 'GM_openInTab'],
  ['grant', 'GM_setClipboard'],
  // the same, promise-based: for the managers without GM_* (Greasemonkey 4, Userscripts on iOS), platform/gm.ts
  ['grant', 'GM.getValue'],
  ['grant', 'GM.setValue'],
  ['grant', 'GM.xmlHttpRequest'],
  ['grant', 'GM.openInTab'],
  ['grant', 'GM.setClipboard'],
  ['connect', '*'],
  ['run-at', 'document-idle'],
  ['noframes', ''],
  ['downloadURL', '__VOXARBOR_SERVER__/voxarbor.user.js'],
  ['updateURL', '__VOXARBOR_SERVER__/voxarbor.user.js'],
];

export const header: string = [
  '// ==UserScript==',
  ...FIELDS.map(([name, value]) => `// @${name.padEnd(12)} ${value}`.trimEnd()),
  '// ==/UserScript==',
].join('\n');
