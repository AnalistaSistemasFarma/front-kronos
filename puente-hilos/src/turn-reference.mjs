/**
 * TURN REFERENCE for project threads (2026-12-17, project administration by agents, Nicolás Rivera,
 * SynerLink conv 1 msgs 56670–56711). The kronos-synerlink tools that act on behalf of a person
 * (proyecto_actualizar, proyecto_miembros, and the project reads) prove who writes with the
 * conversation_id + message_id of the message being answered. In the agent's main chat the channel
 * header carries them; in a thread the model only saw the text, so the bridge adds this line to the
 * turn header. The server checks again that the message is from a person, recent, and of this project.
 */

/** Last message of the batch written by a PERSON (agents that mention this one do not count). */
export function lastPersonMessage(lote = []) {
  const people = lote.filter((m) => m && m.author?.kind !== 'agent' && Number.isInteger(Number(m.id)) && Number(m.id) > 0);
  return people.length ? people[people.length - 1] : null;
}

/** Header line with the ids of this turn, or '' when there is no person message. */
export function turnReferenceLine(idConversation, lote = []) {
  const last = lastPersonMessage(lote);
  const conv = Number(idConversation);
  if (!last || !Number.isInteger(conv) || conv <= 0) return '';
  const who = String(last.author?.name ?? last.author?.email ?? 'la persona').replace(/[\r\n]+/g, ' ').trim() || 'la persona';
  return (
    `Referencia de SynerLink de este turno: conversation_id=${conv}, message_id=${Number(last.id)} (último mensaje de ${who}). ` +
    'Úsela en las herramientas de kronos-synerlink que actúan a nombre de quien le escribe (por ejemplo proyecto_actualizar y proyecto_miembros).\n\n'
  );
}

/** System-prompt rule for the project administration tools in threads (Claude Code and openclaw). */
export const PROJECT_ADMIN_RULE =
  '- ADMINISTRAR el proyecto (fechas, estado, avance, prioridad, descripción y miembros): si tiene las herramientas proyecto_actualizar y proyecto_miembros, úselas SOLO cuando una persona lo pida, con la referencia de SynerLink del turno. Primero la vista previa (sin confirm); muestre el antes → después y la ApprovalCard que devuelve. Aplique (confirm=true) solo con el message_id de la respuesta de esa persona al botón «Aplicar cambio». Nunca por iniciativa propia. Si la herramienta rechaza, repita el motivo tal cual.';
