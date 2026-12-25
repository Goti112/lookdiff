#!/bin/sh
# A whole comparison with the built tool: a small app, one change, and what it says about it.
set -eu
cli="$(cd "$(dirname "$0")/.." && pwd)/dist/cli.js"
app="$(mktemp -d)"
trap 'rm -rf "$app"' EXIT
cd "$app"

mkdir -p node_modules/.bin
cat > node_modules/.bin/vite <<'JS'
#!/usr/bin/env node
const fs = require('fs'), port = +process.argv[process.argv.indexOf('--port') + 1];
require('http').createServer((q, r) => q.url === '/' ? r.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><meta name=viewport content="width=device-width"><style>' + fs.readFileSync('style.css') + '</style><h1>Hello</h1><p>Nothing changes here</p>') : r.writeHead(404).end()).listen(port, 'localhost');
JS
chmod +x node_modules/.bin/vite
echo '{"name":"smoke","devDependencies":{"vite":"1"}}' > package.json
echo node_modules > .gitignore
echo 'h1{color:#000}' > style.css
git init -q
git add .
git -c user.name=t -c user.email=t@t commit -qm first
echo 'h1{color:red}' > style.css

node --version
out="$(node "$cli")" || { echo "$out"; echo "it ended with an error"; exit 1; }
echo "$out"
echo "$out" | grep -q '1 thing changed'
echo "$out" | grep -q '“Hello” heading changed color'
