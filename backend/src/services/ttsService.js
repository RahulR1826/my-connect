import axios from 'axios';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';

/**
 * Convert text to speech using ElevenLabs TTS
 * Returns raw MP3 buffer
 */
export async function synthesizeSpeech(text, voiceId = null) {
  const vid = voiceId || config.elevenlabs.voiceId;

  if (!config.elevenlabs.sttConfigured) {
    throw Object.assign(new Error('ElevenLabs TTS not configured. Set ELEVEN_API_KEY and ELEVEN_VOICE_ID in .env'), { code: 'TTS_NOT_CONFIGURED' });
  }

  if (!vid || vid === 'your_voice_id_here') {
    throw Object.assign(new Error('ELEVEN_VOICE_ID not set. Get a voice ID from ElevenLabs dashboard and set it in .env'), { code: 'TTS_NO_VOICE_ID' });
  }

  try {
    const response = await axios.post(
      `https://api.elevenlabs.io/v1/text-to-speech/${vid}`,
      {
        text: text.substring(0, 2500), // ElevenLabs limit
        model_id: 'eleven_turbo_v2_5',
        voice_settings: {
          stability: 0.5,
          similarity_boost: 0.8,
          style: 0.0,
          use_speaker_boost: true,
        },
      },
      {
        headers: {
          'xi-api-key': config.elevenlabs.apiKey,
          'Content-Type': 'application/json',
          'Accept': 'audio/mpeg',
        },
        responseType: 'arraybuffer',
        timeout: 12000,
      }
    );
    logger.info(`TTS generated ${response.data.byteLength} bytes for "${text.substring(0, 40)}..."`);
    return Buffer.from(response.data);
  } catch (err) {
    if (err.response?.data) {
      try {
        const errText = Buffer.from(err.response.data).toString('utf8');
        const parsed = JSON.parse(errText);
        const msg = parsed?.detail?.message || parsed?.detail || errText;
        logger.error(`TTS error: ${msg}`);
        throw Object.assign(new Error(`TTS failed: ${msg}`), { code: 'TTS_ERROR' });
      } catch (parseErr) {
        // ignore parse error
      }
    }
    logger.error(`TTS error: ${err.message}`);
    throw Object.assign(new Error(`TTS failed: ${err.message}`), { code: 'TTS_ERROR' });
  }
}

/**
 * Convert text to speech and return as base64 string
 */
export async function textToSpeechBase64(text, voiceId = null) {
  const buffer = await synthesizeSpeech(text, voiceId);
  return buffer.toString('base64');
}

/**
 * Text to raw PCM (signed 16-bit little-endian, mono) at 8000, 16000 or 24000 Hz, for telephony audio streams
 * (Exotel AgentStream). ElevenLabs returns PCM directly with output_format=pcm_<rate>.
 */
export async function synthesizePcm(text, sampleRate = 16000, voiceId = null) {
  const vid = voiceId || config.elevenlabs.voiceId;
  if (!config.elevenlabs.sttConfigured || !vid) throw Object.assign(new Error('ElevenLabs TTS not configured. Set ELEVEN_API_KEY and ELEVEN_VOICE_ID.'), { code: 'TTS_NOT_CONFIGURED' });
  const rate = [8000, 16000, 24000].includes(Number(sampleRate)) ? Number(sampleRate) : 16000;
  try {
    const response = await axios.post(`https://api.elevenlabs.io/v1/text-to-speech/${vid}?output_format=pcm_${rate}`,
      { text: text.substring(0, 2500), model_id: 'eleven_turbo_v2_5', voice_settings: { stability: 0.5, similarity_boost: 0.8, style: 0.0, use_speaker_boost: true } },
      { headers: { 'xi-api-key': config.elevenlabs.apiKey, 'Content-Type': 'application/json' }, responseType: 'arraybuffer', timeout: 12000 });
    return Buffer.from(response.data);
  } catch (err) {
    let msg = err.message;
    try { msg = JSON.parse(Buffer.from(err.response?.data || '').toString('utf8'))?.detail?.message || msg; } catch { /* keep */ }
    logger.error(`TTS (PCM) error: ${msg}`);
    throw Object.assign(new Error(`TTS failed: ${msg}`), { code: 'TTS_ERROR' });
  }
}
