import axios from 'axios';
import FormData from 'form-data';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { groqSttConfigured, groqTranscribe } from './localVoice.js';

// After ElevenLabs fails, skip it for a while so callers do not wait for a refusal on every turn.
const ELEVEN_COOL_OFF_MS = 10 * 60 * 1000;
let elevenSttDownUntil = 0;

/**
 * Speech to text: ElevenLabs first, then Groq Whisper (same key as the language model) when ElevenLabs is
 * not set up or refuses.
 */
export async function transcribeAudio(audioBuffer, contentType = 'audio/webm') {
  if (config.elevenlabs.sttConfigured && Date.now() >= elevenSttDownUntil) {
    try { return await elevenTranscribe(audioBuffer, contentType); }
    catch (err) { if (!groqSttConfigured()) throw err; elevenSttDownUntil = Date.now() + ELEVEN_COOL_OFF_MS; logger.warn('ARIA hearing: ElevenLabs refused, using Groq Whisper for the next 10 minutes'); }
  }
  if (groqSttConfigured()) {
    try { return await groqTranscribe(audioBuffer, contentType); }
    catch (err) { const msg = err.response?.data?.error?.message || err.message; logger.error(`STT (Groq) error: ${msg}`); throw Object.assign(new Error(`STT failed: ${msg}`), { code: 'STT_ERROR' }); }
  }
  throw Object.assign(new Error('Speech to text is not configured. Set ELEVEN_API_KEY, or use Groq as the language model.'), { code: 'STT_NOT_CONFIGURED' });
}

async function elevenTranscribe(audioBuffer, contentType) {
  if (!config.elevenlabs.sttConfigured) {
    throw Object.assign(new Error('ElevenLabs STT not configured. Set ELEVEN_API_KEY in .env'), { code: 'STT_NOT_CONFIGURED' });
  }

  const formData = new FormData();
  const filename = contentType.includes('webm') ? 'audio.webm' : 'audio.wav';
  formData.append('file', audioBuffer, { filename, contentType });
  // ElevenLabs STT also accepts model_id
  formData.append('model_id', 'scribe_v1');

  try {
    const response = await axios.post(
      'https://api.elevenlabs.io/v1/speech-to-text',
      formData,
      {
        headers: {
          'xi-api-key': config.elevenlabs.apiKey,
          ...formData.getHeaders(),
        },
        timeout: 30000,
      }
    );
    const text = response.data?.text || response.data?.transcript || '';
    logger.info(`STT result: "${text.substring(0, 60)}..."`);
    return text.trim();
  } catch (err) {
    const msg = err.response?.data?.detail || err.message;
    logger.error(`STT error: ${msg}`);
    throw Object.assign(new Error(`STT failed: ${msg}`), { code: 'STT_ERROR' });
  }
}
