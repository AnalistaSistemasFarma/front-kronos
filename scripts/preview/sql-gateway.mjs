/**
 * SQL gateway of the UI preview: the preview app connects here (loopback, no password) and the
 * gateway opens the real connection to the TESTING database.
 *
 * Why it exists: the testing login can also open production databases on the same server, so the
 * preview must never hold it. On every connection, before the app can send anything, the gateway:
 *   1. logs in to the one configured database, whatever database the client asked for;
 *   2. runs EXECUTE AS USER = <restricted user> WITH NO REVERT. SQL Server then confines the session
 *      to that database (the database is not TRUSTWORTHY) and nothing the client sends can undo it;
 *   3. checks that no other user database is reachable. Any doubt closes the connection.
 * The credentials live only in this process's memory.
 */
import net from 'node:net';
import tls from 'node:tls';
import { Duplex } from 'node:stream';

const TYPE = { batch: 0x01, login7: 0x10, prelogin: 0x12, response: 0x04 };
const EOM = 0x01;
const RESET_BITS = 0x08 | 0x10;
const HEADER = 8;
const SAFE_NAME = /^[A-Za-z0-9_]{1,128}$/;

export function packets(type, payload, size = 4096) {
  const out = [];
  const room = size - HEADER;
  let id = 1;
  for (let at = 0; at === 0 || at < payload.length; at += room) {
    const body = payload.subarray(at, at + room);
    const head = Buffer.alloc(HEADER);
    head[0] = type;
    head[1] = at + room >= payload.length ? EOM : 0;
    head.writeUInt16BE(body.length + HEADER, 2);
    head[6] = id++ & 0xff;
    out.push(head, body);
  }
  return Buffer.concat(out);
}

/** Splits a byte stream into whole TDS packets. */
export class PacketReader {
  #buffer = Buffer.alloc(0);
  push(chunk) {
    this.#buffer = this.#buffer.length ? Buffer.concat([this.#buffer, chunk]) : chunk;
    const found = [];
    while (this.#buffer.length >= HEADER) {
      const length = this.#buffer.readUInt16BE(2);
      if (length < HEADER) throw new Error('bad TDS packet length');
      if (this.#buffer.length < length) break;
      found.push(this.#buffer.subarray(0, length));
      this.#buffer = this.#buffer.subarray(length);
    }
    return found;
  }
}

export function prelogin(encryption) {
  const options = [
    [0, Buffer.from([13, 0, 0x19, 0x64, 0, 0])],
    [1, Buffer.from([encryption])],
    [2, Buffer.from([0])],
    [3, Buffer.alloc(4)],
    [4, Buffer.from([0])],
  ];
  let offset = options.length * 5 + 1;
  const index = [];
  for (const [token, data] of options) {
    const entry = Buffer.alloc(5);
    entry[0] = token;
    entry.writeUInt16BE(offset, 1);
    entry.writeUInt16BE(data.length, 3);
    index.push(entry);
    offset += data.length;
  }
  return Buffer.concat([...index, Buffer.from([0xff]), ...options.map(([, d]) => d)]);
}

function scramble(password) {
  const bytes = Buffer.from(password, 'utf16le');
  for (let i = 0; i < bytes.length; i++) bytes[i] = (((bytes[i] & 0x0f) << 4) | (bytes[i] >> 4)) ^ 0xa5;
  return bytes;
}

/** Fresh LOGIN7: keeps the client's protocol flags, never its user, password, database or extensions. */
export function login7(clientLogin, { user, password, database, server }) {
  const fixed = Buffer.alloc(94);
  clientLogin.copy(fixed, 0, 0, 36);
  fixed[25] &= 0x7f; // no integrated security
  fixed[27] &= ~(0x01 | 0x10); // no password change, no feature extension
  const text = (s) => Buffer.from(s, 'utf16le');
  const fields = [
    [36, text('synerlink-preview'), 2],
    [40, text(user), 2],
    [44, scramble(password), 2],
    [48, text('synerlink-preview'), 2],
    [52, text(server), 2],
    [56, Buffer.alloc(0), 2],
    [60, text('gateway'), 2],
    [64, Buffer.alloc(0), 2],
    [68, text(database), 2],
    [78, Buffer.alloc(0), 1],
    [82, Buffer.alloc(0), 2],
    [86, Buffer.alloc(0), 2],
  ];
  let offset = fixed.length;
  for (const [at, data, unit] of fields) {
    fixed.writeUInt16LE(offset, at);
    fixed.writeUInt16LE(data.length / unit, at + 2);
    offset += data.length;
  }
  fixed.writeUInt32LE(offset, 0);
  return Buffer.concat([fixed, ...fields.map(([, d]) => d)]);
}

function sqlBatch(sql) {
  const headers = Buffer.alloc(22);
  headers.writeUInt32LE(22, 0);
  headers.writeUInt32LE(18, 4);
  headers.writeUInt16LE(2, 8);
  headers.writeUInt32LE(1, 18);
  return Buffer.concat([headers, Buffer.from(sql, 'utf16le')]);
}

/** Reads the simple tokens of a response without rows. An unknown token throws (fail closed). */
export function readTokens(body) {
  const seen = { loginAck: false, errors: [] };
  let at = 0;
  while (at < body.length) {
    const token = body[at];
    if (token === 0xfd || token === 0xfe || token === 0xff) at += 13;
    else if (token === 0x79) at += 5;
    else if ([0xaa, 0xab, 0xad, 0xe3].includes(token)) {
      const length = body.readUInt16LE(at + 1);
      if (token === 0xad) seen.loginAck = true;
      if (token === 0xaa) {
        const chars = body.readUInt16LE(at + 9);
        seen.errors.push(body.toString('utf16le', at + 11, at + 11 + chars * 2));
      }
      at += 3 + length;
    } else throw new Error(`unexpected token 0x${token.toString(16)}`);
  }
  return seen;
}

export function confineSql({ database, restrictedUser }) {
  if (!SAFE_NAME.test(database) || !SAFE_NAME.test(restrictedUser)) throw new Error('unsafe name');
  return `EXECUTE AS USER = N'${restrictedUser}' WITH NO REVERT;
IF DB_NAME() <> N'${database}' OR USER_NAME() <> N'${restrictedUser}' OR IS_MEMBER('db_owner') = 1
   OR EXISTS (SELECT 1 FROM master.sys.databases WHERE name NOT IN (N'master', N'tempdb', N'msdb', N'${database}') AND HAS_DBACCESS(name) = 1)
   OR ISNULL(HAS_DBACCESS(N'KRONOSDB'), 0) = 1
  RAISERROR(N'preview scope check failed', 16, 1);`;
}

/** TLS over TDS: handshake records travel inside prelogin packets, everything after is plain TLS. */
function openTls(socket) {
  let handshake = true;
  const reader = new PacketReader();
  const wrapped = new Duplex({
    read() {},
    write(chunk, _enc, done) {
      socket.write(handshake ? packets(TYPE.prelogin, chunk) : chunk, done);
    },
    final(done) {
      socket.end(done);
    },
    destroy(error, done) {
      socket.destroy();
      done(error);
    },
  });
  const onData = (chunk) => {
    if (!handshake) return void wrapped.push(chunk);
    for (const p of reader.push(chunk)) wrapped.push(p.subarray(HEADER));
  };
  socket.on('data', onData);
  socket.on('close', () => wrapped.destroy());
  return new Promise((resolve, reject) => {
    // The SQL Server certificate is self-signed, as for every other client of this server.
    const secure = tls.connect({ socket: wrapped, rejectUnauthorized: false, maxVersion: 'TLSv1.2' });
    secure.once('secureConnect', () => {
      handshake = false;
      resolve(secure);
    });
    secure.once('error', reject);
  });
}

function responses(stream) {
  const reader = new PacketReader();
  const queue = [];
  let raw = [];
  let waiting = null;
  const onData = (chunk) => {
    for (const p of reader.push(chunk)) {
      raw.push(p);
      if (p[1] & EOM) {
        queue.push(raw);
        raw = [];
      }
    }
    if (queue.length && waiting) {
      const done = waiting;
      waiting = null;
      done(queue.shift());
    }
  };
  stream.on('data', onData);
  return {
    next: () => new Promise((resolve) => (queue.length ? resolve(queue.shift()) : (waiting = resolve))),
    stop: () => stream.off('data', onData),
  };
}

const bodyOf = (list) => Buffer.concat(list.map((p) => p.subarray(HEADER)));

async function openBackend(target, clientLogin) {
  const socket = net.connect({ host: target.host, port: target.port });
  socket.setNoDelay(true);
  socket.setKeepAlive(true, 30_000);
  await new Promise((resolve, reject) => socket.once('connect', resolve).once('error', reject));
  socket.on('error', () => socket.destroy());

  const plain = responses(socket);
  socket.write(packets(TYPE.prelogin, prelogin(0x01)));
  await plain.next();
  plain.stop();

  const secure = await openTls(socket);
  secure.on('error', () => secure.destroy());
  const reply = responses(secure);
  secure.write(packets(TYPE.login7, login7(clientLogin, target)));
  const greeting = await reply.next();
  const login = readTokens(bodyOf(greeting));
  if (!login.loginAck || login.errors.length) throw new Error('login rejected by SQL Server');

  secure.write(packets(TYPE.batch, sqlBatch(confineSql(target))));
  const scope = readTokens(bodyOf(await reply.next()));
  if (scope.errors.length) throw new Error(`session not confined: ${scope.errors[0]}`);
  reply.stop();
  return { secure, greeting: Buffer.concat(greeting) };
}

export function startSqlGateway({ target, port = 0, log = () => {} }) {
  confineSql(target); // validates the names before listening
  const server = net.createServer((client) => {
    client.setNoDelay(true);
    client.on('error', () => client.destroy());
    const reader = new PacketReader();
    let login = [];
    let backend = null;
    client.on('data', (chunk) => {
      let list;
      try {
        list = reader.push(chunk);
      } catch {
        return void client.destroy();
      }
      for (const p of list) {
        if (backend) {
          // A pooled reset would leave the restricted context; the pool of one app does not need it.
          if (p[1] & RESET_BITS) p[1] &= ~RESET_BITS;
          if (!backend.write(p)) {
            client.pause();
            backend.once('drain', () => client.resume());
          }
          continue;
        }
        if (p[0] === TYPE.prelogin) {
          client.write(packets(TYPE.response, prelogin(0x02)));
        } else if (p[0] === TYPE.login7) {
          login.push(p.subarray(HEADER));
          if (!(p[1] & EOM)) continue;
          const clientLogin = Buffer.concat(login);
          login = [];
          client.pause();
          openBackend(target, clientLogin)
            .then(({ secure, greeting }) => {
              backend = secure;
              client.write(greeting);
              secure.pipe(client);
              secure.on('close', () => client.destroy());
              client.on('close', () => secure.destroy());
              client.resume();
            })
            .catch((error) => {
              log(`connection refused: ${error.message}`);
              client.destroy();
            });
        } else client.destroy();
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ port: server.address().port, close: () => server.close() }));
  });
}
