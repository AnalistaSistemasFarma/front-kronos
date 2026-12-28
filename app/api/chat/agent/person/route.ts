import { NextRequest, NextResponse } from 'next/server';
import { authenticateAgent } from '../../../../../lib/chat/agent-auth';
import { downloadChatAttachment } from '../../../../../lib/chat/attachmentStorage';
import { buildContentDisposition, safeDownloadContentType } from '../../../../../lib/chat/attachments';
import { badRequest, jsonNoStore, NO_STORE, serverError, unauthorized } from '../../../../../lib/chat/http';
import { personChat, personDigest, personOfTurn, personProject, personProjectFile, personProjectMessages, personProjects } from '../../../../../lib/chat/person-context';

export const dynamic = 'force-dynamic';

/**
 * What the agent and the person who writes have in common in other places. Read only. The person comes from the message.
 *
 *   GET /api/chat/agent/person?idConversation=12&idMessage=345&view=digest
 *   view=chat      [&q=words] [&before=id]                       direct chat of that person with this agent
 *   view=projects                                                projects that the person may read
 *   view=project   &idProject=3                                  state, schedule, memory, threads, files
 *   view=messages  [&idProject=3] [&idThread=9] [&q=] [&before=] messages of those projects
 *   view=file      &idFile=7                                     one file of those projects
 *
 * `open=1`: only while the message waits for this agent, for the bridges that confirm at the end of the turn. `since=id` on the
 * digest: only newer messages of the direct chat. A page of messages has `next`: the `before` of the older page, or null.
 *
 * Every refusal is the same 404: it does not say if something exists.
 */
export async function GET(request: NextRequest) {
  try {
    const agent = await authenticateAgent(request);
    if (!agent) return unauthorized();
    const query = request.nextUrl.searchParams;
    const id = (name: string) => {
      const n = Number(query.get(name));
      return Number.isInteger(n) && n > 0 ? n : null;
    };
    const missing = () => jsonNoStore({ error: 'No encontrado.' }, { status: 404 });
    const person = await personOfTurn(agent, id('idConversation') ?? 0, id('idMessage') ?? 0, query.get('open') === '1');
    if (!person) return missing();
    const text = (query.get('q') ?? '').trim().slice(0, 200);

    switch (query.get('view')) {
      case 'digest':
        return jsonNoStore(await personDigest(agent, person, id('since')));
      case 'chat':
        return jsonNoStore(await personChat(agent, person, text, id('before')));
      case 'projects':
        return jsonNoStore({ projects: await personProjects(agent, person) });
      case 'project': {
        const project = await personProject(agent, person, id('idProject') ?? 0);
        return project ? jsonNoStore({ project }) : missing();
      }
      case 'messages':
        return jsonNoStore(await personProjectMessages(agent, person, { idProject: id('idProject'), idThread: id('idThread'), text, before: id('before') }));
      case 'file': {
        const file = await personProjectFile(agent, person, id('idFile') ?? 0);
        const content = file?.onedrive_item_id ? await downloadChatAttachment(file.onedrive_item_id) : null;
        if (!file || !content?.stream) return missing();
        const headers = new Headers(NO_STORE);
        headers.set('Content-Type', safeDownloadContentType(file.content_type, file.file_name));
        headers.set('Content-Disposition', buildContentDisposition(file.file_name));
        headers.set('X-Content-Type-Options', 'nosniff');
        return new NextResponse(content.stream, { status: 200, headers });
      }
      default:
        return badRequest('Vista desconocida.');
    }
  } catch (error) {
    return serverError('GET /api/chat/agent/person', error);
  }
}
