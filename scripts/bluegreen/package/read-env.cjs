#!/usr/bin/env node
/** Writes ONE value of a .env file to stdout, for a caller that keeps it in a variable: node read-env.cjs <.env> <NAME> */
const fs = require('node:fs');
const { parseEnv } = require('./server-env.cjs');

const [file, name] = process.argv.slice(2);
const value = parseEnv(fs.readFileSync(file, 'utf8'))[name];
if (!value) { console.error(`missing: ${name}`); process.exit(1); }
process.stdout.write(value);
