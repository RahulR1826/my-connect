import { existsSync, readFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { setPublicUrl } from './twilioService.js';

/** Find an ngrok authtoken: .env first, then the ngrok agent's own config file. */
function findAuthtoken() {
  if (config.ngrokAuthtoken) return config.ngrokAuthtoken;
  const candidates = [
    path.join(os.homedir(), 'AppData', 'Local', 'ngrok', 'ngrok.yml'),
    path.join(os.homedir(), '.config', 'ngrok', 'ngrok.yml'),
    path.join(os.homedir(), 'Library', 'Application Support', 'ngrok', 'ngrok.yml'),
    path.join(os.homedir(), '.ngrok2', 'ngrok.yml'),
  ];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    const m = readFileSync(file, 'utf8').match(/authtoken:\s*["']?([A-Za-z0-9_\-]+)/);
    if (m) return m[1];
  }
  return '';
}

/**
 * Twilio must reach this laptop over public HTTPS. If PUBLIC_URL is not set and NGROK_ENABLED=true,
 * open an ngrok tunnel to the local port.
 */
export async function startTunnel(port) {
  if (config.publicUrl) {
    logger.info(`Twilio webhooks will use PUBLIC_URL ${config.publicUrl}`);
    return config.publicUrl;
  }
  if (!config.twilio.configured) {
    logger.info('Twilio not configured, skipping public tunnel');
    return null;
  }
  // Opening this machine to the internet is opt-in: set NGROK_ENABLED=true (or PUBLIC_URL) for Twilio AI calls.
  if (process.env.NGROK_ENABLED !== 'true') {
    logger.info('Public tunnel off (set NGROK_ENABLED=true or PUBLIC_URL to let Twilio reach this backend)');
    return null;
  }
  const authtoken = findAuthtoken();
  if (!authtoken) {
    logger.warn('No ngrok authtoken found. Set NGROK_AUTHTOKEN or PUBLIC_URL in backend/.env so Twilio can reach the backend.');
    return null;
  }
  try {
    const ngrok = await import('@ngrok/ngrok');
    const listener = await ngrok.forward({ addr: port, authtoken });
    const url = listener.url();
    setPublicUrl(url);
    process.env.RUNTIME_PUBLIC_URL = url; // Exotel webhook URLs use it too
    logger.info(`Public tunnel ready: ${url} -> http://localhost:${port}`);
    return url;
  } catch (err) {
    logger.error(`Could not start ngrok tunnel: ${err.message}`);
    return null;
  }
}
