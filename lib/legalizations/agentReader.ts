import { assembleAgentReply, isJsonAttachment } from '../sales/pdfOrder';
import {
  agentContext,
  agentReadingInstruction,
  chunk,
  CONTEXT_FILE_NAME,
  INVOICES_PER_MESSAGE,
  isAcceptedInvoiceFile,
  parseReading,
  type LegalizationCatalog,
  type PersonHistory,
  type ReadInvoice,
} from './invoiceReading';

/** Attachments of the request that may be invoices, ready for the agent. The others (Excel, ZIP) are left out. */
export async function loadInvoiceFiles(requestId: number, signal: AbortSignal): Promise<File[]> {
  const params = `requestId=${requestId}&storagePath=SG&entityType=Request`;
  const listed = await fetch(`/api/requests-general/list-attachments?${params}`, { cache: 'no-store', signal });
  if (!listed.ok) throw new Error('No se pudieron consultar los archivos de la solicitud.');
  const { files = [] } = (await readJson(listed)) as { files?: { id: string; name: string }[] };
  const invoices: File[] = [];
  for (const { id, name } of files.filter((f) => isAcceptedInvoiceFile(f.name))) {
    const response = await fetch(`/api/requests-general/attachment-file?${params}&fileId=${encodeURIComponent(id)}`, { signal });
    if (!response.ok) throw new Error(`No se pudo abrir el archivo ${name}.`);
    const blob = await response.blob();
    invoices.push(await shrinkPhoto(new File([blob], name, { type: blob.type })));
  }
  return invoices;
}

/** Browser side: sends the invoices to the chosen agent through its chat, with the chat permissions of the user. */

export interface ChatAgent {
  idAgent: number;
  code: string;
  displayName: string;
}

interface ChatMessage {
  id: number;
  role: string;
  body: string;
  attachments?: { fileName: string; contentType: string | null; downloadUrl: string }[];
}

const POLL_MS = 3000;
const TIMEOUT_MS = 15 * 60 * 1000;
/** Longest side of a photo: enough to read a receipt and small enough to upload with mobile data. */
const MAX_PHOTO_SIDE = 2400;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Reduces a photo. Any failure (HEIC in Chrome, old browser) keeps the original file. */
export async function shrinkPhoto(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_PHOTO_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d');
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

async function readJson(response: Response) {
  return response.json().catch(() => ({}));
}

async function waitForReply(conversationId: number, sentId: number, agent: ChatAgent, signal: AbortSignal): Promise<string> {
  const start = Date.now();
  const tried = new Set<string>();
  while (Date.now() - start < TIMEOUT_MS) {
    await wait(POLL_MS);
    signal.throwIfAborted();
    const response = await fetch(`/api/chat/conversations/${conversationId}/messages?limit=30`, { cache: 'no-store', signal }).catch(() => null);
    signal.throwIfAborted();
    const data = response?.ok ? await readJson(response) : {};
    const replies = ((data.messages ?? []) as ChatMessage[])
      .filter((m) => m.id > sentId && m.role === 'agent')
      .sort((a, b) => a.id - b.id);
    for (const file of replies.flatMap((m) => m.attachments ?? []).filter(isJsonAttachment)) {
      if (tried.has(file.downloadUrl)) continue;
      tried.add(file.downloadUrl);
      const download = await fetch(file.downloadUrl, { cache: 'no-store', signal }).catch(() => null);
      const attached = assembleAgentReply([download?.ok ? await download.text() : '']);
      if (attached.status === 'ok') return attached.json;
    }
    const reply = assembleAgentReply(replies.map((m) => m.body ?? ''));
    if (reply.status === 'ok') return reply.json;
  }
  throw new Error(`${agent.displayName} no respondió en ${TIMEOUT_MS / 60000} minutos. Intenta de nuevo o elige otro agente.`);
}

export async function readInvoicesWithAgent(options: {
  agent: ChatAgent;
  files: File[];
  catalog: LegalizationCatalog;
  costCenter: string;
  person: PersonHistory;
  signal: AbortSignal;
  onProgress: (done: number) => void;
}): Promise<ReadInvoice[]> {
  const { agent, files, catalog, costCenter, person, signal, onProgress } = options;
  const opened = await fetch('/api/chat/conversations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idAgent: agent.idAgent }),
    signal,
  });
  const conversation = await readJson(opened);
  if (!opened.ok || !conversation.conversation?.id) {
    throw new Error(conversation.error || `No se pudo abrir la conversación con ${agent.displayName}.`);
  }
  const conversationId = Number(conversation.conversation.id);
  const context = new File([JSON.stringify(agentContext(catalog, costCenter, person))], CONTEXT_FILE_NAME, { type: 'application/json' });

  const invoices: ReadInvoice[] = [];
  let done = 0;
  for (const group of chunk(files, INVOICES_PER_MESSAGE)) {
    const form = new FormData();
    form.append('body', agentReadingInstruction(catalog.companyName, group.map((f) => f.name), costCenter));
    for (const file of [...group, context]) form.append('files', file, file.name);
    const response = await fetch(`/api/chat/conversations/${conversationId}/messages`, { method: 'POST', body: form, signal });
    const sent = await readJson(response);
    if (!response.ok || !sent.message?.id) throw new Error(sent.error || `No se pudieron enviar las facturas a ${agent.displayName}.`);
    invoices.push(...parseReading(await waitForReply(conversationId, Number(sent.message.id), agent, signal), catalog));
    done += group.length;
    onProgress(done);
  }
  return invoices;
}
