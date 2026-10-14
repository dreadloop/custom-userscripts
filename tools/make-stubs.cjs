'use strict';

// Writes one Tampermonkey stub per script into work/stubs/. A stub is the
// script's header plus a @require of the local file, so Tampermonkey runs
// the copy in scripts/. Stubs hold a local path and stay out of Git.

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const scripts = path.join(root, 'scripts');
const stubs = path.join(root, 'work', 'stubs');
const END = '// ==/UserScript==';

fs.mkdirSync(stubs, { recursive: true });
for (const name of fs.readdirSync(scripts).filter(file => file.endsWith('.user.js'))) {
    const file = path.join(scripts, name);
    const source = fs.readFileSync(file, 'utf8');
    const end = source.indexOf(END);
    if (!source.startsWith('// ==UserScript==') || end < 0) throw new Error(`${name} has no userscript header`);
    fs.writeFileSync(path.join(stubs, name),
        `${source.slice(0, end)}// @require      ${pathToFileURL(file).href}\n${END}\n`);
    console.log(`work/stubs/${name}`);
}
