// ARIA's free fallbacks on the Exotel route: Piper voice and Groq Whisper hearing.
// Pure helpers are tested here; the fallback order is tested with Piper and Groq switched off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resamplePcm, wavToPcm, piperConfigured } from '../src/services/localVoice.js';

const tone = (n, rate, hz = 440) => { const b = Buffer.alloc(n * 2); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin(2 * Math.PI * hz * i / rate)), i * 2); return b; };

test('resampling keeps the duration of the audio', () => {
  const src = tone(22050, 22050); // one second
  for (const to of [8000, 16000, 24000]) {
    const out = resamplePcm(src, 22050, to);
    assert.ok(Math.abs(out.length / 2 - to) <= 2, `${to} Hz gives about one second`);
  }
});

test('resampling to the same rate returns the audio unchanged', () => {
  const src = tone(100, 16000);
  assert.equal(resamplePcm(src, 16000, 16000), src);
});

test('resampled samples stay inside the 16-bit range', () => {
  const loud = Buffer.alloc(2000); for (let i = 0; i < 1000; i++) loud.writeInt16LE(i % 2 ? 32767 : -32768, i * 2);
  const out = resamplePcm(loud, 22050, 8000);
  for (let i = 0; i < out.length; i += 2) { const v = out.readInt16LE(i); assert.ok(v >= -32768 && v <= 32767); }
});

test('the PCM is read from the WAV data chunk, even after extra chunks', () => {
  const pcm = tone(50, 16000);
  const fmt = Buffer.alloc(24); fmt.write('fmt ', 0); fmt.writeUInt32LE(16, 4);
  const list = Buffer.alloc(14); list.write('LIST', 0); list.writeUInt32LE(6, 4); list.write('abcdef', 8);
  const data = Buffer.alloc(8); data.write('data', 0); data.writeUInt32LE(pcm.length, 4);
  const head = Buffer.alloc(12); head.write('RIFF', 0); head.write('WAVE', 8);
  assert.deepEqual(wavToPcm(Buffer.concat([head, fmt, list, data, pcm])), pcm);
});

test('Piper counts as set up only when both files exist', () => {
  const saved = { p: process.env.PIPER_PATH, m: process.env.PIPER_MODEL };
  try {
    delete process.env.PIPER_PATH; delete process.env.PIPER_MODEL;
    assert.equal(piperConfigured(), false);
    process.env.PIPER_PATH = 'Z:/no/such/piper.exe'; process.env.PIPER_MODEL = 'Z:/no/such/voice.onnx';
    assert.equal(piperConfigured(), false);
  } finally {
    if (saved.p === undefined) delete process.env.PIPER_PATH; else process.env.PIPER_PATH = saved.p;
    if (saved.m === undefined) delete process.env.PIPER_MODEL; else process.env.PIPER_MODEL = saved.m;
  }
});

test('with no ElevenLabs and no Piper, ARIA reports that no voice is set up', async () => {
  const saved = { p: process.env.PIPER_PATH, m: process.env.PIPER_MODEL };
  delete process.env.PIPER_PATH; delete process.env.PIPER_MODEL;
  const { config } = await import('../src/config/env.js');
  const was = config.elevenlabs.apiKey;
  config.elevenlabs.apiKey = '';
  try {
    const { synthesizePcm } = await import('../src/services/ttsService.js');
    await assert.rejects(() => synthesizePcm('hello', 16000), e => e.code === 'TTS_NOT_CONFIGURED');
  } finally {
    config.elevenlabs.apiKey = was;
    if (saved.p !== undefined) process.env.PIPER_PATH = saved.p;
    if (saved.m !== undefined) process.env.PIPER_MODEL = saved.m;
  }
});
