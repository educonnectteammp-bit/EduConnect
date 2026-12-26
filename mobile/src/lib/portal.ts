/** Pages only the web portal has (documents, questions, the full record) open in a browser
 * window over the app. */
import * as WebBrowser from 'expo-web-browser';
import { config } from './config';

export function openPortal(path: string): void {
  void WebBrowser.openBrowserAsync(`${config.portalUrl}${path}`).catch(() => undefined);
}
