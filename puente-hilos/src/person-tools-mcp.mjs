#!/usr/bin/env node
/**
 * MCP server (stdio) of person_chat, person_projects and person_project_file. It has no key and no data: it
 * hands the call to the bridge of the turn (person-broker.mjs) with the code of that turn.
 *   - PERSON_TURN_CODE in the environment (Claude Code): the tools have no argument for it.
 *   - Without it (openclaw): the tools ask for `turn_code`, which comes in the message of the turn.
 */
import { createInterface } from 'node:readline';
import { PERSON_TOOLS, toolsWithCode } from './person-tools.mjs';

const FIXED = process.env.PERSON_TURN_CODE ?? '';
const tools = FIXED ? PERSON_TOOLS : toolsWithCode('turn_code', 'El código de persona que trae el mensaje que está respondiendo. Cópielo exacto.');

async function call(name, { turn_code: given, ...args } = {}) {
  const code = FIXED || String(given ?? '').trim();
  const port = Number(/^(\d{4,5})\.[\w-]{24}$/.exec(code)?.[1]);
  if (!port || port > 65_535) return { text: 'Código de turno no válido. Use el del mensaje que está respondiendo.', error: true };
  const res = await fetch(`http://127.0.0.1:${port}/`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Person-Tools': '1' }, body: JSON.stringify({ code, tool: name, args }), redirect: 'error', signal: AbortSignal.timeout(60_000),
  });
  return res.json();
}

async function handle({ method, params }) {
  if (method === 'initialize') return { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'person-tools', version: '1.0.0' } };
  if (method === 'tools/list') return { tools };
  if (method === 'ping') return {};
  if (method === 'tools/call') {
    let r;
    try {
      r = await call(params?.name, params?.arguments);
    } catch {
      r = { text: 'La lectura no está disponible en este momento. Intente una vez más.', error: true };
    }
    return { content: [{ type: 'text', text: String(r.text) }], ...(r.error ? { isError: true } : {}) };
  }
  throw Object.assign(new Error('Method not found'), { code: -32601 });
}

createInterface({ input: process.stdin }).on('line', async (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (message?.id === undefined || message.id === null || !message.method) return;
  let out;
  try {
    out = { result: await handle(message) };
  } catch (e) {
    out = { error: { code: e.code ?? -32603, message: e.message } };
  }
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, ...out })}\n`);
});
