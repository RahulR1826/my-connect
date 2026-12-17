// Free fallbacks for ARIA on the Exotel phone route, used when ElevenLabs is not usable.
//
//   Voice:   Piper, an open-source text-to-speech engine that runs on this machine.
//            PIPER_PATH  = path to piper.exe (or piper)        e.g. D:\myconnect-voice\piper\piper.exe
//            PIPER_MODEL = path to a voice model (.onnx), with its .onnx.json beside it
//   Hearing: Groq Whisper, through the same Groq key the language model already uses.
//
// One Piper process is kept running (loading a voice takes about 3 s; speaking a sentence about 0.1 to 0.4 s).
// Sentences are queued, one at a time. If the process dies it is started again on the next sentence.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, mkdtempSync, unlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import axios from 'axios';
import FormData from 'form-data';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';

export const piperConfigured = () => Boolean(process.env.PIPER_PATH && process.env.PIPER_MODEL && existsSync(process.env.PIPER_PATH) && existsSync(process.env.PIPER_MODEL));
export const groqSttConfigured = () => Boolean(config.llm.configured && config.llm.provider === 'groq');

/** Sample rate of the Piper voice, from its .onnx.json (22050 for most voices). */
function modelRate() {
  try { return Number(JSON.parse(readFileSync(`${process.env.PIPER_MODEL}.json`, 'utf8'))?.audio?.sample_rate) || 22050; } catch { return 22050; }
}

/** PCM 16-bit mono from a WAV file buffer (finds the data chunk instead of assuming a 44-byte header). */
export function wavToPcm(buf) {
  let i = 12;
  while (i + 8 <= buf.length) {
    const id = buf.toString('ascii', i, i + 4); const size = buf.readUInt32LE(i + 4);
    if (id === 'data') return buf.subarray(i + 8, Math.min(buf.length, i + 8 + size));
    i += 8 + size + (size % 2);
  }
  return buf.subarray(Math.min(44, buf.length));
}

/** Resamples 16-bit mono PCM. Averages neighbouring samples first when going down, to limit aliasing. */
export function resamplePcm(pcm, from, to) {
  if (from === to || !pcm.length) return pcm;
  const n = Math.floor(pcm.length / 2); const src = new Int16Array(n);
  for (let k = 0; k < n; k++) src[k] = pcm.readInt16LE(k * 2);
  const ratio = from / to; const half = Math.max(0, Math.floor(ratio / 2));
  const outLen = Math.floor(n / ratio); const out = Buffer.alloc(outLen * 2);
  for (let j = 0; j < outLen; j++) {
    const pos = j * ratio; const a = Math.floor(pos); const frac = pos - a;
    const at = idx => { // box-filtered sample at idx
      if (!half) return src[Math.min(idx, n - 1)];
      let s = 0, c = 0; for (let k = idx - half; k <= idx + half; k++) if (k >= 0 && k < n) { s += src[k]; c++; }
      return c ? s / c : 0;
    };
    const v = at(a) * (1 - frac) + at(Math.min(a + 1, n - 1)) * frac;
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v))), j * 2);
  }
  return out;
}

let proc = null; let outDir = null; let queue = Promise.resolve(); let seq = 0;
let pending = null; // { resolve, reject, timer } for the sentence in progress
let stdoutBuf = '';

function startPiper() {
  outDir = outDir || mkdtempSync(join(tmpdir(), 'myconnect-piper-'));
  const exe = process.env.PIPER_PATH;
  proc = spawn(exe, ['--model', process.env.PIPER_MODEL, '--json-input', '--output_dir', outDir, '--quiet'], { cwd: dirname(exe), windowsHide: true });
  stdoutBuf = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', d => {
    stdoutBuf += d; let nl;
    while ((nl = stdoutBuf.indexOf('\n')) >= 0) {
      const line = stdoutBuf.slice(0, nl).trim(); stdoutBuf = stdoutBuf.slice(nl + 1);
      if (line && pending) { const p = pending; pending = null; clearTimeout(p.timer); p.resolve(line); }
    }
  });
  proc.stderr.on('data', () => {});
  proc.on('exit', code => {
    proc = null;
    if (pending) { const p = pending; pending = null; clearTimeout(p.timer); p.reject(new Error(`Piper stopped (code ${code})`)); }
  });
  proc.on('error', e => { logger.warn(`Piper could not start: ${e.message}`); });
}

function speakOnce(text) {
  return new Promise((resolve, reject) => {
    if (!proc) startPiper();
    const file = join(outDir, `s${++seq}.wav`);
    pending = { resolve: () => resolve(file), reject, timer: setTimeout(() => { pending = null; reject(new Error('Piper took too long')); try { proc?.kill(); } catch { /* gone */ } }, 15000) };
    proc.stdin.write(JSON.stringify({ text, output_file: file }) + '\n');
  });
}

/** Text to 16-bit mono PCM at sampleRate, with Piper. */
export function piperSynthesize(text, sampleRate = 16000) {
  if (!piperConfigured()) return Promise.reject(Object.assign(new Error('Piper is not set up (PIPER_PATH, PIPER_MODEL)'), { code: 'TTS_NOT_CONFIGURED' }));
  const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 2500);
  const job = queue.then(async () => {
    const file = await speakOnce(clean);
    try { return resamplePcm(wavToPcm(readFileSync(file)), modelRate(), Number(sampleRate) || 16000); }
    finally { try { unlinkSync(file); } catch { /* already gone */ } }
  });
  queue = job.catch(() => {});
  return job;
}

/** Starts Piper early so the first sentence of a call is not slowed by loading the voice. */
export function warmPiper() { if (piperConfigured() && !proc) { try { startPiper(); } catch (e) { logger.warn(`Piper warm-up failed: ${e.message}`); } } }

export function stopPiper() { try { proc?.kill(); } catch { /* gone */ } proc = null; if (outDir) { try { rmSync(outDir, { recursive: true, force: true }); } catch { /* in use */ } outDir = null; } }

/** Speech to text with Groq Whisper (same key as the language model). */
export async function groqTranscribe(audioBuffer, contentType = 'audio/wav') {
  if (!groqSttConfigured()) throw Object.assign(new Error('Groq is not configured for speech to text'), { code: 'STT_NOT_CONFIGURED' });
  const form = new FormData();
  form.append('file', audioBuffer, { filename: contentType.includes('webm') ? 'audio.webm' : 'audio.wav', contentType });
  form.append('model', process.env.STT_MODEL || 'whisper-large-v3-turbo');
  form.append('response_format', 'json');
  form.append('temperature', '0');
  const res = await axios.post(`${config.llm.baseUrl}/audio/transcriptions`, form, {
    headers: { Authorization: `Bearer ${config.llm.apiKey}`, ...form.getHeaders() }, timeout: 30000, maxBodyLength: Infinity,
  });
  return String(res.data?.text || '').trim();
}
