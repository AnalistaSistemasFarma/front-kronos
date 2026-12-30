import type { Catalog } from './engine';
import type { GrantState } from './grant-rules';
import type { LinkState } from './link-rules';
import type { MemoryState } from './memory-rules';

/** What a person with the view permission gets: no e-mails, no connections and nothing of agents outside its companies. */

type Values = Record<string, unknown>;
const OTHER_AGENT = { code: 'otro-agente', name: 'Otro agente' };
const OTHER_SPACE = 'otro espacio';
const EMAIL = /[^\s@<>"'()[\]{},;:|]+@[^\s@<>"'()[\]{},;:|]+/g;

/** e-mail -> neutral words, in lower case because the engine compares people in lower case. */
function catalogAliases(catalog: Catalog | null): Map<string, string> {
  const people = [...new Set((catalog?.rules ?? []).flatMap((r) => r.persons).filter((p) => p !== '*').map((p) => p.trim().toLowerCase()))].sort();
  return new Map(people.map((p, i) => [p, `persona autorizada ${i + 1}`]));
}

/** The person behind an alias of the base policy, so that a viewer can use "try it" without the e-mail. */
export function personOfAlias(catalog: Catalog, value: string): string {
  const wanted = value.trim().toLowerCase();
  return [...catalogAliases(catalog)].find(([, alias]) => alias === wanted)?.[0] ?? value;
}

interface ControlsPayload {
  agent: { code: string; catalog: Catalog | null };
  history: Array<object>;
  authors: Record<string, { name: string }>;
  memory: MemoryState | null;
  links: LinkState | null;
  resources: GrantState | null;
}

export function viewerScope<T extends ControlsPayload>(data: T, visibleAgents: string[]): T {
  const visible = new Set([...visibleAgents, data.agent.code]);
  const aliases = catalogAliases(data.agent.catalog);
  let others = 0;
  const aliasOf = (email: string) => {
    const key = email.trim().toLowerCase();
    const known = aliases.get(key) ?? `otra persona ${++others}`;
    aliases.set(key, known);
    return known;
  };
  const clean = (text: string) => aliases.get(text.trim().toLowerCase()) ?? text.replace(EMAIL, aliasOf);
  const author = (email: string) => data.authors[email]?.name ?? email;
  const agentCode = (code: string) => (visible.has(code) ? code : OTHER_AGENT.code);
  const agentName = (code: string, name: string) => (visible.has(code) ? name : OTHER_AGENT.name);

  const spaces = (data.memory?.spaces ?? [])
    .map((s) => ({ ...s, members: s.members.filter((m) => visible.has(m.agent)) }))
    .filter((s) => s.members.length > 0);
  const spaceNames = new Set(spaces.flatMap((s) => [s.code, s.name]));
  const isVisiblePlace = (place: string) => (place.startsWith('agent:') ? visible.has(place.slice(6)) : spaceNames.has(place.replace(/^space:/, '')));

  /** History lines keep the change, without the name of an agent or a space outside the companies. */
  const past = (action: string, value: Values | null | undefined) => {
    if (!value || !/^(memory|link)-/.test(action)) return value;
    const out = { ...value };
    for (const key of ['owner', 'borrower', 'to', 'from']) if (typeof out[key] === 'string') out[key] = visible.has(out[key]) ? out[key] : OTHER_AGENT.name;
    for (const key of action === 'memory-space' ? ['code', 'name'] : ['space']) if (typeof out[key] === 'string' && !spaceNames.has(out[key])) out[key] = OTHER_SPACE;
    return out;
  };

  let catalog = data.agent.catalog;
  if (catalog) {
    const { connections: _connections, ...rest } = catalog;
    catalog = { ...rest, ...(rest.grantable && { grantable: rest.grantable.map(({ domains: _domains, ...g }) => g) }) };
  }
  const scoped = {
    ...data,
    agent: { ...data.agent, catalog },
    history: (data.history as Array<{ action?: string; before?: Values | null; after?: Values | null }>).map((h) => ({ ...h, before: past(h.action ?? '', h.before), after: past(h.action ?? '', h.after) })),
    memory: data.memory && {
      spaces,
      loans: data.memory.loans.map((l) => ({
        ...l, owner: agentCode(l.owner), ownerName: agentName(l.owner, l.ownerName), borrower: agentCode(l.borrower), borrowerName: agentName(l.borrower, l.borrowerName), createdBy: author(l.createdBy),
      })),
      reads: data.memory.reads.filter((r) => isVisiblePlace(r.place)),
      agents: data.memory.agents.filter((a) => visible.has(a.code)),
    },
    links: data.links && {
      targets: [],
      links: data.links.links.map((l) => ({ ...l, from: agentCode(l.from), fromName: agentName(l.from, l.fromName), to: agentCode(l.to), toName: agentName(l.to, l.toName), createdBy: author(l.createdBy) })),
    },
    resources: data.resources && { directory: [], grants: data.resources.grants.map((g) => ({ ...g, createdBy: author(g.createdBy) })) },
    authors: Object.fromEntries(Object.entries(data.authors).map(([email, who]) => [clean(email), who])),
  };
  // Last pass over every text: an e-mail inside a reason, a label or an old value goes out too.
  return JSON.parse(JSON.stringify(scoped), (_key, value) => (typeof value === 'string' ? clean(value) : value)) as T;
}
