// Transcribes and reviews the demo call recordings once, with the real configured AI, and saves the
// results next to the audio. The seed uses them, so a fresh deploy shows AI reviews without an API key.
// Run from backend/: node --env-file=.env scripts/review-demo-calls.js
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transcribe, reviewTranscript } from '../src/ai/callIntelligence.js';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../seed/demo-calls');
const CALLS = [
  { file: 'priya-callback.wav', employee: 'priya', employeeName: 'Priya Raman', branch: 'Chennai HQ', direction: 'outbound', disposition: 'callback_requested' },
  { file: 'divya-pushy.wav', employee: 'divya', employeeName: 'Divya Menon', branch: 'Chennai HQ', direction: 'outbound', disposition: 'not_interested' },
  { file: 'karthik-support.wav', employee: 'karthik', employeeName: 'Karthik Subramanian', branch: 'Chennai HQ', direction: 'inbound', disposition: 'information_shared' },
  { file: 'rohan-converted.wav', employee: 'rohan', employeeName: 'Rohan Shetty', branch: 'Bengaluru Branch', direction: 'outbound', disposition: 'converted' },
  { file: 'deepa-dnd.wav', employee: 'deepa', employeeName: 'Deepa Sundar', branch: 'Coimbatore Branch', direction: 'outbound', disposition: 'dnd_requested' },
];

const out = [];
for (const c of CALLS) {
  const buffer = readFileSync(path.join(dir, c.file));
  const durationSec = Math.round((buffer.length - 44) / 16000); // 8 kHz, 16-bit mono
  const transcript = await transcribe(buffer, 'audio/wav');
  const review = await reviewTranscript({ employee_name: c.employeeName, branch_name: c.branch, direction: c.direction, disposition: c.disposition }, transcript);
  console.log(`${c.file}: ${durationSec}s, QA ${review.score}, ${review.sentiment}`);
  out.push({ ...c, durationSec, transcript, ...review });
}
writeFileSync(path.join(dir, 'reviews.json'), `${JSON.stringify(out, null, 2)}\n`);
console.log(`Saved ${out.length} reviews`);
