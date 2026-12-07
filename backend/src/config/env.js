// Environment configuration — single source of truth
const isPlaceholder = (v = '') =>
  !v || /paste_|your[_-]|\.\.\.|_here|placeholder/i.test(v);

export const config = {
  port: parseInt(process.env.PORT || '5000', 10),
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:3000',

  llm: {
    provider: process.env.LLM_PROVIDER || 'groq',
    apiKey: process.env.LLM_API_KEY || '',
    model: process.env.LLM_MODEL || 'openai/gpt-oss-20b',
    baseUrl: process.env.LLM_BASE_URL || 'https://api.groq.com/openai/v1',
    // Phone calls cannot wait long: Twilio gives up on a webhook after 15s.
    timeoutMs: parseInt(process.env.LLM_TIMEOUT_MS || '8000', 10),
    get configured() {
      return !isPlaceholder(this.apiKey);
    },
  },

  elevenlabs: {
    apiKey: process.env.ELEVEN_API_KEY || '',
    // Falls back to ElevenLabs' premade "Rachel" voice when no voice ID is set
    voiceId: isPlaceholder(process.env.ELEVEN_VOICE_ID) ? '21m00Tcm4TlvDq8ikWAM' : process.env.ELEVEN_VOICE_ID,
    get sttConfigured() {
      return Boolean(this.apiKey && this.apiKey.startsWith('sk_'));
    },
    get ttsConfigured() {
      return Boolean(
        this.apiKey && this.apiKey.startsWith('sk_') && !isPlaceholder(this.voiceId)
      );
    },
  },

  twilio: {
    accountSid: process.env.TWILIO_ACCOUNT_SID || '',
    authToken: process.env.TWILIO_AUTH_TOKEN || '',
    fromNumber: (process.env.TWILIO_PHONE_NUMBER || '').replace(/[\s().-]/g, ''),
    // 'polly' = Twilio built-in neural voice (fastest). 'elevenlabs' = ElevenLabs audio via <Play>.
    ttsEngine: (process.env.TWILIO_TTS || 'polly').toLowerCase(),
    voice: process.env.TWILIO_VOICE || 'Polly.Kajal-Neural',
    language: process.env.TWILIO_LANGUAGE || 'en-IN',
    get configured() {
      return Boolean(
        this.accountSid.startsWith('AC') && !isPlaceholder(this.authToken) && this.fromNumber.startsWith('+')
      );
    },
  },

  // Public HTTPS URL Twilio uses to reach this backend. Leave empty to open an ngrok tunnel automatically.
  publicUrl: (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, ''),
  ngrokAuthtoken: process.env.NGROK_AUTHTOKEN || '',

  firebase: {
    enabled: process.env.FIREBASE_ENABLED === 'true',
  },

  useLocalDb: process.env.USE_LOCAL_DB !== 'false',
  browserVoiceEngine: process.env.BROWSER_VOICE_ENGINE === 'elevenlabs' ? 'elevenlabs' : 'browser',
};
