/**
 * Door between the tools of the model and SynerLink (person-tools.mjs). The bridge opens a TURN with the
 * conversation, the message and its own key, and gives the tools only a random code. The code is valid
 * until the turn ends, on this Mac, and for that message: it cannot name another person or another turn.
 *
 *   Claude Code: the bridge puts the code in the environment of person-tools-mcp.mjs, out of sight.
 *   openclaw: the MCP servers are fixed in its configuration, so the code goes in the message of the turn.
 */
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { PERSON_TOOL_NAMES, runPersonTool } from './person-tools.mjs';

const MAX_BODY = 20_000;
/** Name of the MCP server for the model. */
export const PERSON_SERVER = 'person';
export const personToolsScript = () => fileURLToPath(new URL('./person-tools-mcp.mjs', import.meta.url));

export function createPersonBroker({ log = () => {} } = {}) {
  const turns = new Map();
  let starting = null;
  let server = null;

  async function answer(req) {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > MAX_BODY) return { text: 'Pedido demasiado grande.', error: true };
    }
    const { code, tool, args } = JSON.parse(body);
    const turn = turns.get(String(code));
    if (!turn) return { text: 'Este turno ya terminó o el código no es válido. Use el código del mensaje que está respondiendo.', error: true };
    if (!PERSON_TOOL_NAMES.includes(tool)) return { text: 'Herramienta desconocida.', error: true };
    const result = await runPersonTool(turn, tool, args && typeof args === 'object' ? args : {});
    if (!result.error) turn.onText?.(result.text);
    return result;
  }

  const start = () =>
    (starting ??= new Promise((resolve, reject) => {
      server = createServer((req, res) => {
        const send = (value) => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(value));
        };
        // A web page cannot send this header without permission, so a browser on this Mac cannot use the door.
        if (req.method !== 'POST' || req.headers['x-person-tools'] !== '1') return res.writeHead(404).end();
        answer(req).then(send, (e) => {
          log(`person tools: ${e?.message ?? e}`);
          send({ text: 'No pude leer el pedido.', error: true });
        });
      });
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.unref();
        resolve(server.address().port);
      });
    }).catch((e) => {
      starting = null;
      throw e;
    }));

  return {
    /** `turn` = { ask, openFile, onText }. Returns the code. */
    async open(turn) {
      const port = await start();
      const code = `${port}.${randomBytes(18).toString('base64url')}`;
      turns.set(code, turn);
      return code;
    },
    close(code) {
      turns.delete(code);
    },
    stop() {
      server?.close();
    },
  };
}

/** MCP server of the turn for Claude Code. */
export function personServer(code, nodeBin = process.execPath) {
  return { nombre: PERSON_SERVER, herramientas: PERSON_TOOL_NAMES, config: { type: 'stdio', command: nodeBin, args: [personToolsScript()], env: { PERSON_TURN_CODE: code } } }; // english-check-ignore: contract of the bridge
}
