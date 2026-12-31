/**
 * The agent reads projects to answer a QUESTION OF ANOTHER AGENT. There is no message of a person to
 * this agent, so the proof of the turn is the question: its id and the token that the server gave when
 * the agent claimed it. The person of that question is the reader, with the normal gate of her own
 * projects: the read never widens to the owner of the agent or to an administrator.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { AuthScope } from '../auth.js';
import { Prisma, queryReadOnly } from '../db.js';
import { mayAnswerNow, mayUseAgents, QUESTION_TOPIC, questionSettings, type AccessRow, type PermissionRow } from './agentQuestionPolicy.js';
import { codigoAgente, ProyectosRechazo, type AgenteFila, type ConcesionProyectos } from './nucleo.js'; // english-check-ignore: existing contract names of the projects core

/** One text for every failure, so it does not confirm that a question exists. */
export const QUESTION_REJECTED =
  'No autorizado: no pude comprobar la pregunta del otro agente. Use el agent_question_id y el agent_question_token de la pregunta que está respondiendo; dejan de servir cuando la pregunta termina o vence.';

const CHAT_MODULE = '/process/chat';

interface QuestionRow {
  id_from: number;
  id_person: string;
  id_conversation: number;
  company: string | null;
  route: string;
  lease_token: string | null;
  name: string | null;
  email: string | null;
}

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();
const sameToken = (given: string, stored: string | null) => {
  const equal = timingSafeEqual(digest(given), digest(stored?.trim() ?? ''));
  return equal && Boolean(stored?.trim());
};

export async function resolveAgentQuestion(scope: AuthScope, idQuestion: number, token: string): Promise<{ agente: AgenteFila; concesion: ConcesionProyectos }> {
  const code = codigoAgente(scope);
  const settings = questionSettings();
  if (!code || !settings || settings.protectedAgents.includes(code)) throw new ProyectosRechazo(QUESTION_REJECTED);
  const [agent] = await queryReadOnly<AgenteFila>(Prisma.sql`
    SELECT TOP 1 a.id_agent, a.code, a.display_name, a.id_subprocess FROM agent a WHERE LOWER(a.code) = ${code} AND a.is_active = 1
  `);
  if (!agent) throw new ProyectosRechazo(QUESTION_REJECTED);
  const [question] = await queryReadOnly<QuestionRow>(Prisma.sql`
    SELECT TOP 1 r.id_from, r.id_person, r.id_conversation, r.company, r.route, r.lease_token, u.name, u.email
    FROM agent_talk_request r
    INNER JOIN [user] u ON u.id = r.id_person AND u.isActive = 1 AND (u.role IS NULL OR u.role <> 'supplier')
    INNER JOIN agent f ON f.id_agent = r.id_from AND f.is_active = 1
    WHERE r.id_request = ${idQuestion} AND r.id_to = ${agent.id_agent} AND r.topic = ${QUESTION_TOPIC} AND r.expires_at > SYSUTCDATETIME()
      AND (r.status = 'working' OR (r.status = 'claimed' AND r.lease_until > SYSUTCDATETIME()))
  `);
  if (!sameToken(token, question?.lease_token ?? null) || !question || !settings.people.includes(question.id_person)) throw new ProyectosRechazo(QUESTION_REJECTED);
  // The access of the person can change after the claim, so each read checks it again.
  const access = await queryReadOnly<AccessRow>(Prisma.sql`
    SELECT NULL AS id_agent, c.company
    FROM subprocess_user_company suc
    INNER JOIN subprocess s ON s.id_subprocess = suc.id_subprocess
    INNER JOIN company_user cu ON cu.id_company_user = suc.id_company_user
    INNER JOIN company c ON c.id_company = cu.id_company
    WHERE cu.id_user = ${question.id_person} AND s.subprocess_url = ${CHAT_MODULE}
    UNION
    SELECT a.id_agent, NULL
    FROM agent a
    INNER JOIN subprocess_user_company suc ON suc.id_subprocess = a.id_subprocess
    INNER JOIN company_user cu ON cu.id_company_user = suc.id_company_user
    INNER JOIN agent_company ac ON ac.id_agent = a.id_agent AND ac.id_company = cu.id_company
    WHERE cu.id_user = ${question.id_person} AND a.is_active = 1 AND a.id_agent IN (${question.id_from}, ${agent.id_agent})
  `);
  if (!mayUseAgents(access, [question.id_from, agent.id_agent], question.company)) throw new ProyectosRechazo(QUESTION_REJECTED);
  const permissions = await queryReadOnly<PermissionRow>(Prisma.sql`
    SELECT p.id_to, p.is_blocked, p.all_topics, p.topics_json, CASE WHEN p.ends_at IS NULL OR p.ends_at > SYSUTCDATETIME() THEN 1 ELSE 0 END AS is_live
    FROM agent_talk_permission p WHERE p.id_from = ${question.id_from} AND (p.id_to = ${agent.id_agent} OR p.id_to IS NULL)
  `);
  if (!mayAnswerNow(permissions, question.route, question.company, settings.openByDefault)) throw new ProyectosRechazo(QUESTION_REJECTED);
  return {
    agente: agent,
    concesion: {
      id: 0,
      idUser: question.id_person,
      persona: question.name?.trim() || String(question.email ?? ''),
      idAgent: Number(agent.id_agent),
      idProject: null,
      idChat: Number(question.id_conversation),
      venceEn: '',
      idAgenteDesignado: Number(agent.id_agent), // english-check-ignore: existing contract name of the projects core
      origen: 'turno',
      idQuestion,
    },
  };
}
