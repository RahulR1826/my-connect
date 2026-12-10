import {startCallbackWorker,recoverCallbacks} from './services/callbackWorker.js';
import { bootstrap } from './app.js';
import { config } from './config/env.js';
import { logger } from './utils/logger.js';
import { startTunnel } from './services/tunnelService.js';
import { startCampaignWorker } from './services/campaignService.js';
import { reconcilePhoneCalls } from './services/phoneCallService.js';
import { attachRealtime } from './telephony/socket.js';
import { startExotelWorker } from './telephony/exotel/service.js';
import { attachAriaStream } from './aria/exotelTransport.js';
import { markMissedFollowUps } from './repositories/followUpRepository.js';
import { startRetentionJob } from './compliance/retention.js';
import { remindFollowUps, startPushBridge } from './services/pushService.js';

bootstrap().then(async(app) => {
  await recoverCallbacks();
  const server = app.listen(config.port, () => {
    logger.info(`MY CONNECT backend running on http://localhost:${config.port}`);
    startTunnel(config.port);
    startCampaignWorker();
    startCallbackWorker();
    setInterval(reconcilePhoneCalls, 5000).unref();
    void startExotelWorker().catch(e => logger.error(`Exotel worker failed to start: ${e.message}`)); // reconciles carrier calls and fetches provider recordings
    startRetentionJob(); // removes old recordings daily, only if the Super Admin turned it on
    startPushBridge(); // mobile app notifications (only when FCM is configured)
    setInterval(() => { remindFollowUps().catch(e => logger.warn(`Follow-up reminders failed: ${e.message}`)); }, 60 * 1000).unref();
    setInterval(async () => { try { (await markMissedFollowUps()); } catch (e) { logger.warn(`Follow-up sweep failed: ${e.message}`); } }, 10 * 60 * 1000).unref();
  });
  attachAriaStream(server); // ARIA voice over Exotel AgentStream (wss)

  attachRealtime(server);

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      logger.error(`Port ${config.port} is already in use. Kill the process and try again.`);
    } else {
      logger.error(`Server error: ${err.message}`);
    }
    process.exit(1);
  });
}).catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
