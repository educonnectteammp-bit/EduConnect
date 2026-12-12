/**
 * Opening private files (documents, receipts, notice attachments): downloaded with the
 * person's own session into the app's cache, then handed to the phone's viewer. The
 * API checks access for every download, exactly as on the web.
 */
import { File, Paths } from 'expo-file-system';
import { config } from './config';
import { freshAuthHeaders } from './api';

export async function openPrivateFile(path: string, fileName: string): Promise<void> {
  const safe = fileName.replace(/[^\w.-]+/g, '_').slice(-80) || 'file';
  const target = new File(Paths.cache, `${Date.now()}-${safe}`);
  const file = await File.downloadFileAsync(`${config.apiBaseUrl}/api/v1${path}`, target, {
    headers: await freshAuthHeaders(),
    idempotent: true,
  });
  await file.preview();
}
