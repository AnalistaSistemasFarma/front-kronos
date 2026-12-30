import { dispatchOfMessage } from '../agent-dispatch/message';
import { assembleAgentReply, isJsonAttachment } from '../sales/pdfOrder';
import { CONTEXT_FILE_NAME } from './invoiceReading';

/** Which answer of a conversation belongs to a reading. An agent may have several readings open at once. PURE. */

/** One row for each attachment of a message, in the order of the conversation. */
export interface ConversationRow {
  id: number;
  role: string;
  body: string | null;
  file_name: string | null;
  content_type: string | null;
  onedrive_item_id: string | null;
}

export interface ReadingWindow {
  /** Messages of the agent after this dispatch and before the next one. */
  answers: ConversationRow[];
  /** Names of the invoices that went with this dispatch. */
  files: Set<string>;
}

const fileKey = (name: unknown) => (typeof name === 'string' ? name.normalize('NFC').trim().toLowerCase() : '');

export function readingWindow(rows: ConversationRow[], idDispatch: number): ReadingWindow {
  const window: ReadingWindow = { answers: [], files: new Set() };
  let current: number | null = null;
  for (const row of rows) {
    if (row.role === 'agent') {
      if (current === idDispatch) window.answers.push(row);
      continue;
    }
    // A person may write in the conversation too: only a dispatch changes the reading in turn.
    const dispatch = dispatchOfMessage(row.body);
    if (dispatch === null) continue;
    current = dispatch;
    if (dispatch === idDispatch && row.file_name && row.file_name !== CONTEXT_FILE_NAME) window.files.add(fileKey(row.file_name));
  }
  return window;
}

export const answerFiles = ({ answers }: ReadingWindow): ConversationRow[] =>
  answers.filter((r) => r.onedrive_item_id && isJsonAttachment({ fileName: r.file_name, contentType: r.content_type }));

/** The answer repeats the number of its dispatch and names only files of its request. */
function belongs(json: string, idDispatch: number, files: Set<string>): boolean {
  const data = JSON.parse(json) as { dispatchId?: unknown; invoices?: unknown } | null;
  if (!['number', 'string'].includes(typeof data?.dispatchId) || String(data?.dispatchId).trim() !== String(idDispatch)) return false;
  if (!Array.isArray(data?.invoices)) return true; // parseReading explains what is missing.
  return (data.invoices as ({ fileName?: unknown } | null)[]).every((invoice) => files.has(fileKey(invoice?.fileName)));
}

/** JSON of the first answer in these texts that belongs to the reading. A long answer comes in several texts. */
export function matchingAnswer(texts: string[], idDispatch: number, files: Set<string>): string | null {
  for (let start = 0; start < texts.length; start++) {
    const reply = assembleAgentReply(texts.slice(start));
    if (reply.status === 'none') return null;
    if (reply.status === 'ok' && belongs(reply.json, idDispatch, files)) return reply.json;
  }
  return null;
}
