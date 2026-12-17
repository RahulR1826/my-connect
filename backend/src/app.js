import express from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import { config } from './config/env.js';
import { initDatabase } from './config/database.js';
import { errorHandler } from './middleware/errorHandler.js';
import { corsOptions, formBody, jsonBody, originCheck, securityHeaders } from './middleware/security.js';
import { logger } from './utils/logger.js';

import callbackRoutes from './routes/callbackRoutes.js';
import knowledgeGapRoutes from './routes/knowledgeGapRoutes.js';
import callRoutes from './routes/callRoutes.js';
import campaignRoutes from './routes/campaignRoutes.js';
import analyticsRoutes from './routes/analyticsRoutes.js';
import voiceRoutes from './routes/voiceRoutes.js';
import healthRoutes from './routes/healthRoutes.js';
import telephonyRoutes from './routes/telephonyRoutes.js';
import twilioRoutes from './routes/twilioRoutes.js';
import feedbackRoutes from './routes/feedbackRoutes.js';
import authRoutes from './routes/authRoutes.js';
import erpRoutes from './routes/erpRoutes.js';
import crmRoutes from './routes/crmRoutes.js';
import reportRoutes from './routes/reportRoutes.js';
import callingRoutes from './routes/callingRoutes.js';
import complianceRoutes from './routes/complianceRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import exotelWebhookRoutes from './routes/exotelWebhookRoutes.js';
import { setRecordingHandler } from './telephony/exotel/service.js';
import { recoverInterruptedCalls } from './telephony/callService.js';
import { onCallAnalysed, queueAnalysis, resumePendingAnalysis } from './ai/callIntelligence.js';
import { callAnalysed } from './telephony/hub.js';
import { callView } from './repositories/callRepository.js';
import { requireAuth, requireRole } from './auth/index.js';
import { openDb } from './db/index.js';
import { cacheMode, initRedis } from './cache/redis.js';
import { storageDriver } from './storage/recordings.js';
import { seedDemoData } from './db/seed.js';
import { seedDemoRecordings } from './db/seedRecordings.js';
import { markMissedFollowUps } from './repositories/followUpRepository.js';
import { restoreSessions } from './services/memoryService.js';
import { recoverCampaigns } from './services/campaignService.js';

const app = express();
// Behind a hosting proxy (Render, Railway, Fly) so req.secure and client IPs are right.
if (process.env.TRUST_PROXY !== 'false') app.set('trust proxy', 1);

// Exact-origin CORS, security headers, CSRF origin check and bounded request bodies (see middleware/security.js).
app.disable('x-powered-by');
app.use(securityHeaders);
app.use(cors(corsOptions));
app.use(originCheck);
app.use(jsonBody);
app.use(formBody);

// Routes
app.use('/api/auth',authRoutes);
// Exotel webhooks: no session (token-authenticated inside); mounted before the sign-in gate.
app.use('/api/telephony/exotel', exotelWebhookRoutes);
app.use('/api',(req,res,next)=>{
  // Twilio cannot sign in: its callback routes retain cryptographic signature validation.
  if(req.path==='/health'||(req.method==='POST'&&['/twilio/voice','/twilio/gather','/twilio/status','/twilio/recording'].includes(req.path))||(req.method==='GET'&&req.path.startsWith('/twilio/audio/')))return next();
  return requireAuth(req,res,next);
});
app.use('/api/health', healthRoutes);

// MY CONNECT ERP + CRM (role-checked and branch-scoped inside).
app.use('/api', erpRoutes);
app.use('/api', crmRoutes);
app.use('/api', reportRoutes);
app.use('/api', callingRoutes);
app.use('/api', complianceRoutes);
app.use('/api', notificationRoutes);

// NexusCall AI engine (AI campaigns, browser voice agent, knowledge gaps): Super Admin only.
// Twilio's own signed callbacks were let through above and are verified in twilioRoutes.
const aiAdmin = (req, res, next) => (req.user ? requireRole('super_admin')(req, res, next) : next());
app.use('/api/call', aiAdmin, callRoutes);
app.use('/api/campaign', aiAdmin, campaignRoutes);
app.use('/api/knowledge-gaps', aiAdmin, knowledgeGapRoutes);
app.use('/api/callbacks', aiAdmin, callbackRoutes);
app.use('/api/analytics', aiAdmin, analyticsRoutes);
app.use('/api/voice', aiAdmin, voiceRoutes);
app.use('/api/telephony', aiAdmin, telephonyRoutes);
app.use('/api/twilio', aiAdmin, twilioRoutes);
app.use('/api/feedback', aiAdmin, feedbackRoutes);

// Production: the built frontend is served from here, so the app, API and WebSocket share one origin.
const distDir = process.env.FRONTEND_DIST || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend/dist');
if (process.env.SERVE_FRONTEND !== 'false' && existsSync(path.join(distDir, 'index.html'))) {
  app.use('/assets', express.static(path.join(distDir, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
  app.use(express.static(distDir, { index: false, maxAge: '1h' }));
  app.get(/^\/(?!api(\/|$)|socket\.io\/).*/, (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.sendFile(path.join(distDir, 'index.html'));
  });
  logger.info(`Serving the web app from ${distDir}`);
}

// 404
app.use((req, res) => {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.path}` });
});

// Error handler
app.use(errorHandler);

// Bootstrap
export async function bootstrap() {
  await openDb(); // connects to MySQL and applies migrations before anything reads
  await initRedis(); // shared cache and rate limits when REDIS_URL is set; in-process memory otherwise
  await seedDemoData();
  (await seedDemoRecordings());
  (await markMissedFollowUps());
  (await recoverInterruptedCalls());
  onCallAnalysed(async id => callAnalysed((await callView(id))));
  setRecordingHandler(id => queueAnalysis(id)); // provider recordings get the same AI review
  (await resumePendingAnalysis());
  await initDatabase();
  await restoreSessions();
  await recoverCampaigns();
  logger.info(`LLM: ${config.llm.configured ? `${config.llm.provider} / ${config.llm.model}` : 'NOT CONFIGURED'}`);
  logger.info(`TTS: ${config.elevenlabs.ttsConfigured ? 'ElevenLabs (ready)' : 'NOT CONFIGURED'}`);
  logger.info(`STT: ${config.elevenlabs.sttConfigured ? 'ElevenLabs (ready)' : 'NOT CONFIGURED'}`);
  logger.info(`Storage: recordings on ${storageDriver() === 's3' ? 'S3-compatible bucket (private)' : 'local disk'}; cache: ${cacheMode()}`);
  logger.info(`Twilio: ${config.twilio.configured ? 'configured' : 'NOT CONFIGURED'}`);
  return app;
}

export default app;
