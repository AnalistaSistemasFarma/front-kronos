import type { Catalog, Connection } from './engine';
import type { RuntimeReport } from './store';

const MAX_CATALOG = 200_000;
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => isText(x, 255));
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const KINDS = ['site', 'folder', 'file', 'drive', 'mailbox', 'calendar', 'transcripts', 'recordings', 'chats'];
const CONNECTION_FIELDS = ['company', 'kind', 'name', 'access', 'limited_by', 'switch'];

/** Exact fields only, so a key or a hash can never travel with a connection. */
export function isConnection(v: unknown): v is Connection {
  return (
    isRecord(v) && Object.keys(v).every((k) => CONNECTION_FIELDS.includes(k)) && isText(v.company, 60) && KINDS.includes(String(v.kind)) &&
    isText(v.name, 400) && (v.access === 'read' || v.access === 'write') && ['server', 'runtime', 'none'].includes(String(v.limited_by)) &&
    (v.switch === undefined || (isRecord(v.switch) && (v.switch.kind === 'tool' || v.switch.kind === 'group') && isText(v.switch.target, 120)))
  );
}

function isGrantable(v: unknown): boolean {
  return (
    isRecord(v) && isText(v.kind, 20) && isRecord(v.companies) && Object.values(v.companies).every((x) => x === 'server' || x === 'runtime') &&
    Array.isArray(v.access) && v.access.every((x) => x === 'read' || x === 'write') && isRecord(v.folders) && Object.values(v.folders).every((x) => typeof x === 'boolean') &&
    (v.domains === undefined || (isRecord(v.domains) && Object.values(v.domains).every((x) => isText(x, 100))))
  );
}

function isCatalog(v: unknown): v is Catalog {
  if (!isRecord(v) || !isText(v.policy_id, 100) || !isTexts(v.companies)) return false;
  if (!Array.isArray(v.groups) || !Array.isArray(v.tools) || !Array.isArray(v.rules)) return false;
  return (
    v.groups.every((g) => isRecord(g) && isText(g.id, 60) && isText(g.label, 120) && (g.no_connector === undefined || isTexts(g.no_connector))) &&
    (v.connections === undefined || (Array.isArray(v.connections) && v.connections.every(isConnection))) &&
    (v.not_connected === undefined || isTexts(v.not_connected)) &&
    (v.grantable === undefined || (Array.isArray(v.grantable) && v.grantable.every(isGrantable))) &&
    (v.memory_topics === undefined || (Array.isArray(v.memory_topics) && v.memory_topics.every((t) => isRecord(t) && isText(t.topic, 60) && Number.isInteger(t.notes)))) &&
    v.tools.every(
      (t) => isRecord(t) && isText(t.name, 100) && isText(t.label, 200) && isText(t.group, 60) &&
        (t.access === 'read' || t.access === 'write') && typeof t.needs_company === 'boolean' && (t.company_from === undefined || t.company_from === 'record') && (t.note === undefined || isText(t.note, 400))
    ) &&
    v.rules.every(
      (r) => isRecord(r) && isText(r.id, 70) && ['deny', 'confirm', 'allow'].includes(String(r.effect)) &&
        isTexts(r.persons) && isTexts(r.tools) && isTexts(r.companies) && isTexts(r.access)
    )
  );
}

/** Checks the report of the runtime. Anything unexpected rejects the whole report. */
export function validateReport(body: unknown): RuntimeReport | null {
  if (!isRecord(body) || !Number.isInteger(body.appliedRevision) || !isRecord(body.usage) || !Array.isArray(body.blocks)) return null;
  if (!isCatalog(body.catalog) || JSON.stringify(body.catalog).length > MAX_CATALOG) return null;
  const blocks = body.blocks.every(
    (b) => isRecord(b) && /^\d{4}-\d{2}-\d{2}$/.test(String(b.day)) && isText(b.person, 200) && isText(b.tool, 100) &&
      isText(b.company, 60) && isText(b.rule, 70) && Number.isInteger(b.attempts) && Number(b.attempts) > 0
  );
  const reads = body.memoryReads === undefined || (Array.isArray(body.memoryReads) && body.memoryReads.every(
    (r) => isRecord(r) && /^\d{4}-\d{2}-\d{2}$/.test(String(r.day)) && isText(r.place, 120) && Number.isInteger(r.reads) && Number(r.reads) > 0
  ));
  const count = (n: unknown) => Number.isInteger(n) && Number(n) >= 0;
  const calls = body.linkCalls === undefined || (Array.isArray(body.linkCalls) && body.linkCalls.every(
    (c) => isRecord(c) && /^\d{4}-\d{2}-\d{2}$/.test(String(c.day)) && count(c.link) && count(c.answered) && count(c.refused)
  ));
  return blocks && reads && calls ? (body as unknown as RuntimeReport) : null;
}
