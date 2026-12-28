/**
 * SQL runner of the integration job. That job applies about 420 scripts with
 * `npx prisma db execute`, and starting Prisma each time took 1.5 s: 11 of its 14 minutes.
 * This process stays up and runs each file on a NEW connection, as one batch, like Prisma does.
 * scripts/ci/bin/npx sends it the files; nothing changes in the workflow lines that call Prisma.
 *
 *   node scripts/ci/sql-runner.mjs <port>      (DATABASE_URL = the ephemeral database)
 */
import http from 'node:http';
import { readFileSync } from 'node:fs';
import sql from 'mssql';

const port = Number(process.argv[2]);
const url = process.env.DATABASE_URL ?? '';
const setting = (name) => url.match(new RegExp(`;${name}=([^;]*)`, 'i'))?.[1];
const [server, serverPort] = url.replace(/^sqlserver:\/\//, '').split(';')[0].split(':');
if (!['localhost', '127.0.0.1'].includes(server)) throw new Error('The CI SQL runner only talks to the local container.');

const config = {
  server,
  port: Number(serverPort ?? 1433),
  database: setting('database'),
  user: setting('user'),
  password: setting('password'),
  requestTimeout: 300_000,
  pool: { min: 0, max: 1 },
  options: { encrypt: true, trustServerCertificate: true },
};

async function runFile(file) {
  const pool = new sql.ConnectionPool(config);
  // Without a listener, a connection that dies mid-script would stop the runner.
  pool.on('error', () => {});
  await pool.connect();
  try {
    await pool.request().batch(readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } finally {
    await pool.close();
  }
}

http
  .createServer(async (req, res) => {
    const target = new URL(req.url, 'http://runner').searchParams.get('file');
    if (!target) return res.writeHead(200).end('ready\n');
    try {
      await runFile(target);
      res.writeHead(200).end('Script executed successfully.\n');
    } catch (error) {
      const all = [...(error.precedingErrors ?? []), error].map((e) => `${e.number ?? e.code ?? ''} ${e.message}`);
      res.writeHead(422).end(`Error: ${target}\n${all.join('\n')}\n`);
    }
  })
  .listen(port, '127.0.0.1');
