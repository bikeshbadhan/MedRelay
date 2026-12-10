'use strict';
const { mkdirSync, copyFileSync } = require('node:fs');
mkdirSync('dist', { recursive: true });
for (const [source, target] of [
  ['index.html', 'index.html'], ['web/app.js', 'app.js'], ['web/style.css', 'style.css'], ['cloudflare/_headers', '_headers']
]) copyFileSync(source, 'dist/' + target);
