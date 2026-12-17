import { v4 as uuid } from 'uuid';
import { processCustomerMessage, generateOpeningGreeting, generateCallSummary } from '../services/conversationService.js';
import { textToSpeechBase64 } from '../services/ttsService.js';
import { transcribeAudio } from '../services/sttService.js';
import {
  initSession, getHistory, appendMessage,
  getSessionContext, updateSessionMetadata, getSessionMetadata,
  getSession,
} from '../services/memoryService.js';
import { saveCallLog, updateCallLog, getCallLogs } from '../config/database.js';
import { logger } from '../utils/logger.js';
import { addDoNotCall } from '../services/contactService.js';
import { recordAriaCallSafely } from '../aria/crmBridge.js';
import { teamFollowUpForSession } from '../services/teamFollowUpService.js';
import { getCampaignContext } from '../services/campaignProfileService.js';
import { config } from '../config/env.js';
import { briefForAria } from '../services/customerBriefService.js';

// ─── POST /api/call/start ─────────────────────────────────────────────────────
export const startCall = async (req, res, next) => {
  try {
    const { sessionId = uuid(), customerInfo = {}, campaignId = null } = req.body;

    const context = {
      customerName: customerInfo.name || customerInfo.customerName || 'there',
      customerPhone: customerInfo.phone || customerInfo.customerPhone || '',
      customerCompany: customerInfo.company || customerInfo.customerCompany || '',
      timezone:customerInfo.timezone||'Asia/Kolkata',
      customerRole: customerInfo.role || customerInfo.customerRole || '',
      leadId: customerInfo.leadId || null,
      campaignId,
      agentName: 'Aria',
      campaignName: customerInfo.campaignName || 'MY CONNECT',
      campaignObjective: customerInfo.campaignObjective || 'Understand customer needs and explain our calling platform',
      ...await getCampaignContext(campaignId),
    };
    // Customer memory: what this customer already told our team, so ARIA doesn't make them repeat it.
    context.customerBrief = await briefForAria({ leadId: context.leadId, phone: context.customerPhone || null });

    initSession(sessionId, context);

    // Create call log entry
    const callLogId = await saveCallLog({
      sessionId,
      campaignId,
      customerName: context.customerName,
      customerPhone: context.customerPhone,
      customerCompany: context.customerCompany,
      customerRole: context.customerRole,
      status: 'active',
      startTime: new Date().toISOString(),
    });

    updateSessionMetadata(sessionId, { callLogId });

    // Generate opening greeting
    const greeting = await generateOpeningGreeting(context);
    appendMessage(sessionId, 'assistant', greeting);

    // Try TTS
    let audioBase64 = null;
    try {
      if(config.browserVoiceEngine==='elevenlabs') audioBase64 = await textToSpeechBase64(greeting);
    } catch (ttsErr) {
      logger.warn(`TTS unavailable for greeting: ${ttsErr.message}`);
    }

    logger.info(`Call started: ${sessionId} for ${context.customerName}`);

    res.json({
      sessionId,
      greeting,
      audio: audioBase64,
      callLogId,
      customerInfo: context,
    });
  } catch (err) {
    next(err);
  }
};

// ─── POST /api/call ───────────────────────────────────────────────────────────
export const handleCall = async (req, res, next) => {
  try {
    const { message, sessionId } = req.body;

    if (!message || !sessionId) {
      return res.status(400).json({ error: 'message and sessionId are required' });
    }

    if (!getSession(sessionId)) return res.status(404).json({ error: 'Session not found. Start a new call.' });
    const history = getHistory(sessionId);
    const context = getSessionContext(sessionId);
    const metadata = getSessionMetadata(sessionId);

    // Process through AI (history does not yet include this message)
    const result = await processCustomerMessage(sessionId, message, [...history], {...context, callbackRequested:metadata.callbackRequested, previousIntent:metadata.intent});

    // Record both turns
    appendMessage(sessionId, 'user', message);
    appendMessage(sessionId, 'assistant', result.reply);

    // Update session metadata
    updateSessionMetadata(sessionId, {
      ...result,
      intent: result.intent,
      sentiment: result.sentiment,
      conversationStage: result.conversationStage,
      objection: result.objection,
      callbackRequested: result.callbackRequested || metadata.callbackRequested,
    });

    if (result.intent === 'Do Not Call') await addDoNotCall(context.customerPhone);

    // Try TTS
    let audioBase64 = null;
    try {
      if(config.browserVoiceEngine==='elevenlabs') audioBase64 = await textToSpeechBase64(result.reply);
    } catch (ttsErr) {
      logger.warn(`TTS skipped: ${ttsErr.message}`);
    }

    // Update call log
    if (metadata.callLogId) {
      try {
        await updateCallLog(metadata.callLogId, {
          intent: result.intent,
          sentiment: result.sentiment,
          conversationStage: result.conversationStage,
          callbackRequested: result.callbackRequested,
        });
      } catch (dbErr) {
        logger.warn(`DB update failed: ${dbErr.message}`);
      }
    }

    res.json({
      reply: result.reply,
      audio: audioBase64,
      intent: result.intent,
      sentiment: result.sentiment,
      conversationStage: result.conversationStage,
      objection: result.objection,
      nextAction: result.nextAction,
      callbackRequested: result.callbackRequested,
      shouldEndCall: result.shouldEndCall,
      confidence: result.confidence,
      responseMode: result.responseMode,
      pendingCallback:result.pendingCallback,
      callbackStatus:result.callbackStatus,
      callbackDueAt:result.callbackDueAt,
      llmModel:result.llmModel,
      llmLatencyMs:result.llmLatencyMs,
      llmRecovered:result.llmRecovered,
    });
  } catch (err) {
    next(err);
  }
};

// ─── POST /api/call/summary ───────────────────────────────────────────────────
export const getSummary = async (req, res, next) => {
  try {
    const { sessionId } = req.body;
    if (!sessionId) return res.status(400).json({ error: 'sessionId is required' });
    if (!getSession(sessionId)) return res.status(404).json({ error: 'Session not found' });

    const history = getHistory(sessionId);
    const context = getSessionContext(sessionId);
    const metadata = getSessionMetadata(sessionId);

    if (metadata.summary) return res.json({ summary: metadata.summary, duration: metadata.duration, intent: metadata.intent, sentiment: metadata.sentiment, conversationStage: metadata.conversationStage, transcript: history });
    const summary = await generateCallSummary(sessionId, history, context);
    const duration = Math.round((Date.now() - new Date(metadata.startTime).getTime()) / 1000);
    updateSessionMetadata(sessionId, { summary, duration, finalized: true });

    // Mark call log as completed
    if (metadata.callLogId) {
      try {
        await updateCallLog(metadata.callLogId, {
          status: 'completed',
          summary: JSON.stringify(summary),
          transcript: JSON.stringify(history),
          duration,
          endTime: new Date().toISOString(),
          intent: metadata.intent,
          sentiment: metadata.sentiment,
          conversationStage: metadata.conversationStage,
          callbackRequested: metadata.callbackRequested ? 1 : 0,
        });
      } catch (dbErr) {
        logger.warn(`DB summary update failed: ${dbErr.message}`);
      }
    }

    // A browser ARIA session with a real phone number is recorded in the CRM like any other call.
    (await recordAriaCallSafely({ sessionId, channel: 'web', status: 'completed', durationSec: duration, startedAt: metadata.startTime,
      customerPhone: context.customerPhone, customerName: context.customerName, customerCompany: context.customerCompany, leadId: context.leadId,
      campaignId: context.campaignId, campaignName: context.campaignName, intent: metadata.intent, sentiment: metadata.sentiment, summary, transcript: history,
      callbackDueAt: metadata.callbackDueAt, callbackReason: context.callbackReason, teamFollowUp: await teamFollowUpForSession(metadata) }));
    logger.info(`Call completed: ${sessionId} | Duration: ${duration}s | Intent: ${metadata.intent}`);

    res.json({
      summary,
      duration,
      intent: metadata.intent,
      sentiment: metadata.sentiment,
      conversationStage: metadata.conversationStage,
      transcript: history,
    });
  } catch (err) {
    next(err);
  }
};

// ─── POST /api/call/stt ───────────────────────────────────────────────────────
export const handleSTT = async (req, res, next) => {
  try {
    const { audioData, contentType = 'audio/webm' } = req.body;

    if (!audioData) return res.status(400).json({ error: 'audioData (base64) is required' });

    const audioBuffer = Buffer.from(audioData, 'base64');
    const transcript = await transcribeAudio(audioBuffer, contentType);

    res.json({ transcript });
  } catch (err) {
    if (err.code === 'STT_NOT_CONFIGURED') {
      return res.status(503).json({ error: err.message, code: err.code });
    }
    next(err);
  }
};

// ─── GET /api/call/history/:sessionId ────────────────────────────────────────
export const getCallHistory = async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    const history = getHistory(sessionId);
    const metadata = getSessionMetadata(sessionId);
    res.json({ sessionId, history, metadata });
  } catch (err) {
    next(err);
  }
};
