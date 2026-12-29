/**
 * PORTAL PUBLICATIONS — files of a request in OneDrive (app credential, same folder and token as
 * the general requests attachments: <root>/TEC/SG/Request-<id>). Server only.
 */
import 'server-only';
import { oneDriveRoot } from '../onedrive/root';
import { useGetMicrosoftToken as getMicrosoftToken } from '../../components/microsoft-365/useGetMicrosoftToken';
import {
  downloadOneDriveItemContent,
  getOneDriveItemMeta,
  isOneDriveItemInFolder,
  listOneDriveFolderFiles,
} from '../onedrive/graphFolderUpload';

const folderOf = (requestId: number) => [oneDriveRoot(), 'TEC', 'SG', `Request-${requestId}`];

export class StorageUnavailableError extends Error {}

async function token(): Promise<string> {
  const value = await getMicrosoftToken();
  if (!value) throw new StorageUnavailableError('OneDrive token not available');
  return value;
}

/** Files attached to the request (id and name only). */
export async function requestFiles(requestId: number): Promise<{ id: string; name: string }[]> {
  const files = await listOneDriveFolderFiles(await token(), folderOf(requestId));
  return files.map((f) => ({ id: String(f.id), name: String(f.name) }));
}

/** Content of a published file, only if it still lives in the folder of its request. null = gone. */
export async function publishedFileContent(
  requestId: number,
  fileId: string
): Promise<{ buffer: Buffer; contentType: string; fileName: string } | null> {
  const t = await token();
  const meta = await getOneDriveItemMeta(t, fileId);
  if (!meta || !isOneDriveItemInFolder(meta, folderOf(requestId))) return null;
  return downloadOneDriveItemContent(t, fileId, meta);
}
