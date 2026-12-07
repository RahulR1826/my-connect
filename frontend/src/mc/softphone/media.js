// Browser audio for simulator calls: microphone, a WebRTC link between the agent's
// softphone and the Customer phone page, and the call recorder (Rule 5).
// Signalling travels over Socket.IO as { callId, data: { sdp } | { candidate } }.
import fixWebmDuration from 'fix-webm-duration';

// The server sends the real list (STUN, plus TURN when configured) when the socket connects.
let ICE = [{ urls: 'stun:stun.l.google.com:19302' }];
export function setIceServers(list) { if (Array.isArray(list) && list.length) ICE = list; }

let sharedCtx = null;
function audioContext() {
  if (!sharedCtx || sharedCtx.state === 'closed') sharedCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (sharedCtx.state === 'suspended') sharedCtx.resume().catch(() => {});
  return sharedCtx;
}

/** The microphone, or a silent track when there is none (the call still connects and records). */
export async function getMicrophone() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    return { stream, silent: false };
  } catch {
    const ctx = audioContext();
    const dest = ctx.createMediaStreamDestination();
    const osc = ctx.createOscillator(); const gain = ctx.createGain();
    gain.gain.value = 0; osc.connect(gain).connect(dest); osc.start();
    return { stream: dest.stream, silent: true, stop: () => osc.stop() };
  }
}

/**
 * One side of the call's audio link.
 * role 'offerer' (agent) creates the offer; 'answerer' (customer) waits for it.
 */
export function createLink({ role, callId, send, onRemoteStream, onState }) {
  const pc = new RTCPeerConnection({ iceServers: ICE });
  const pendingIce = [];
  let mic = null;
  let closed = false;

  pc.onicecandidate = e => { if (e.candidate) send({ callId, data: { candidate: e.candidate.toJSON() } }); };
  pc.ontrack = e => onRemoteStream?.(e.streams[0] || new MediaStream([e.track]));
  pc.onconnectionstatechange = () => onState?.(pc.connectionState);

  async function attachMic() {
    if (mic) return mic;
    mic = await getMicrophone();
    mic.stream.getTracks().forEach(t => pc.addTrack(t, mic.stream));
    return mic;
  }
  async function flushIce() {
    while (pendingIce.length) { try { await pc.addIceCandidate(pendingIce.shift()); } catch { /* stale candidate */ } }
  }

  return {
    async start() {
      const m = await attachMic();
      if (role === 'offerer') {
        const offer = await pc.createOffer({ offerToReceiveAudio: true });
        await pc.setLocalDescription(offer);
        send({ callId, data: { sdp: pc.localDescription.toJSON() } });
      }
      return m;
    },
    async signal(data) {
      if (closed || !data) return;
      if (data.sdp) {
        await pc.setRemoteDescription(data.sdp);
        await flushIce();
        if (data.sdp.type === 'offer') {
          await attachMic();
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          send({ callId, data: { sdp: pc.localDescription.toJSON() } });
        }
      } else if (data.candidate) {
        if (pc.remoteDescription) { try { await pc.addIceCandidate(data.candidate); } catch { /* ignore */ } }
        else pendingIce.push(data.candidate);
      }
    },
    setMuted(muted) { mic?.stream.getAudioTracks().forEach(t => { t.enabled = !muted; }); },
    get mic() { return mic; },
    close() {
      closed = true;
      try { pc.close(); } catch { /* already closed */ }
      mic?.stream.getTracks().forEach(t => t.stop());
      mic?.stop?.();
    },
  };
}

/**
 * Records both voices into one file. Starts with the agent's microphone; the customer's
 * audio joins as soon as it arrives. `stop()` resolves with the Blob (or null).
 */
export function createRecorder(localStream) {
  if (typeof MediaRecorder === 'undefined') return null;
  const ctx = audioContext();
  const dest = ctx.createMediaStreamDestination();
  const sources = [];
  const add = stream => {
    if (!stream?.getAudioTracks().length) return;
    const src = ctx.createMediaStreamSource(stream);
    src.connect(dest); sources.push(src);
  };
  add(localStream);
  const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'].find(t => MediaRecorder.isTypeSupported?.(t)) || '';
  const rec = new MediaRecorder(dest.stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined);
  const chunks = [];
  rec.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
  rec.start(1000);
  const startedAt = Date.now();
  return {
    addRemote: add,
    startedAt,
    stop: () => new Promise(resolve => {
      if (rec.state === 'inactive') return resolve(chunks.length ? new Blob(chunks, { type: rec.mimeType || 'audio/webm' }) : null);
      rec.onstop = async () => {
        sources.forEach(s => { try { s.disconnect(); } catch { /* ok */ } });
        if (!chunks.length) return resolve(null);
        const blob = new Blob(chunks, { type: (rec.mimeType || 'audio/webm').split(';')[0] });
        // MediaRecorder writes WebM without a duration, so players cannot show the length or seek. Patch it in.
        if (blob.type === 'audio/webm') {
          try { return resolve(await fixWebmDuration(blob, Date.now() - startedAt, { logger: false })); } catch { /* keep the original */ }
        }
        resolve(blob);
      };
      rec.stop();
    }),
  };
}

/** A short ring tone for incoming calls (no audio files needed). Returns stop(). */
export function ringTone() {
  try {
    const ctx = audioContext();
    const gain = ctx.createGain(); gain.gain.value = 0; gain.connect(ctx.destination);
    const a = ctx.createOscillator(); const b = ctx.createOscillator();
    a.frequency.value = 440; b.frequency.value = 480; a.connect(gain); b.connect(gain); a.start(); b.start();
    let on = false;
    const timer = setInterval(() => { on = !on; gain.gain.setTargetAtTime(on ? 0.06 : 0, ctx.currentTime, 0.02); }, 1000);
    return () => { clearInterval(timer); try { a.stop(); b.stop(); gain.disconnect(); } catch { /* ok */ } };
  } catch { return () => {}; }
}
