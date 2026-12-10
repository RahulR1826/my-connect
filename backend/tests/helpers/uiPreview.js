// Starts the real server on a throwaway test database with fake provider details, for looking at the UI
// without touching the real database or being able to place a real call. Port 5002 unless PORT is set.
//   node tests/helpers/uiPreview.js
// Remove the database afterwards with: node tests/helpers/cleanTestDbs.js
import { useTestDatabase } from './testDb.js';

useTestDatabase('ui_preview');
Object.assign(process.env, {
  PORT: process.env.PORT || '5002',
  NODE_ENV: 'development',
  DEMO_MODE: 'true', DEMO_ALLOW_TELEPHONY_CHANGES: 'true', NGROK_ENABLED: 'false', FIREBASE_ENABLED: 'false',
  PUBLIC_URL: 'https://myconnect-preview.example.test',
  TELEPHONY_ENCRYPTION_KEY: 'preview-only-key-0123456789abcdef',
  // Fake: these accounts do not exist, so nothing can be dialled.
  TWILIO_ACCOUNT_SID: `AC${'0'.repeat(32)}`, TWILIO_AUTH_TOKEN: 'preview-only', TWILIO_PHONE_NUMBER: '+15555550100',
  EXOTEL_ACCOUNT_SID: 'preview-only', EXOTEL_API_KEY: 'preview-only', EXOTEL_API_TOKEN: 'preview-only',
  LLM_API_KEY: '', ELEVEN_API_KEY: '',
  FRONTEND_URL: 'http://localhost:3002',
});
await import('../../src/server.js');
