// HTTP hardening for a cookie-authenticated, single-origin app.
//
//  - allowedOrigin():  exact origins only (the app's own host, FRONTEND_URL / PUBLIC_APP_URL, and the
//                      Vite dev ports outside production). No wildcard sub-domains.
//  - securityHeaders:  CSP, frame, sniffing, referrer and permissions headers; HSTS behind HTTPS.
//  - originCheck:      CSRF defence. A state-changing /api request from another site is refused.
//                      Provider webhooks (Twilio, Exotel) are exempt: they carry no cookie and are
//                      authenticated by signature or webhook token instead.
//  - jsonBody:         small JSON bodies everywhere; the legacy speech-to-text route alone gets more.
import express from 'express';
import { config } from '../config/env.js';

const DEV_ORIGINS = ['http://localhost:3000', 'http://localhost:5173', 'http://127.0.0.1:3000', 'http://127.0.0.1:5173'];
const isProduction = () => process.env.NODE_ENV === 'production';

function configuredOrigins() {
  const list = [config.frontendUrl, process.env.PUBLIC_APP_URL, ...(process.env.ALLOWED_ORIGINS || '').split(',')]
    .map(o => String(o || '').trim().replace(/\/$/, '')).filter(Boolean);
  if (!isProduction()) list.push(...DEV_ORIGINS);
  return new Set(list);
}

/** True when `origin` is this server itself or one of the exact configured origins. */
export function allowedOrigin(origin, host) {
  if (!origin) return true;
  try {
    const u = new URL(origin);
    if (host && u.host === host) return true;
    return configuredOrigins().has(u.origin);
  } catch { return false; }
}

export function corsOptions(req, cb) {
  const origin = req.headers.origin;
  if (!allowedOrigin(origin, req.headers.host)) return cb(Object.assign(new Error('This origin is not allowed'), { status: 403 }));
  cb(null, { origin: Boolean(origin), credentials: true });
}

export function securityHeaders(req, res, next) {
  const host = req.headers.host || '';
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    // React style={{…}} attributes need inline styles; no inline scripts are allowed.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob:",
    "media-src 'self' blob: data:",
    `connect-src 'self' wss://${host} ws://${host}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  res.set({
    'Content-Security-Policy': csp,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'microphone=(self), camera=(), geolocation=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
  });
  if (req.secure) res.set('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  res.removeHeader('X-Powered-By');
  next();
}

// Provider callbacks: no browser, no cookie; authenticated by signature (Twilio) or token (Exotel).
const WEBHOOK_PATHS = [/^\/api\/twilio\/(voice|gather|status)$/, /^\/api\/telephony\/exotel\//];
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function originCheck(req, res, next) {
  if (SAFE_METHODS.has(req.method) || !req.path.startsWith('/api/') || WEBHOOK_PATHS.some(p => p.test(req.path))) return next();
  const origin = req.headers.origin;
  if (origin) {
    if (allowedOrigin(origin, req.headers.host)) return next();
    return res.status(403).json({ error: 'Cross-site request refused', code: 'CSRF_ORIGIN' });
  }
  // No Origin header (older browsers, server-to-server, tests): fall back to Fetch Metadata.
  if (req.headers['sec-fetch-site'] === 'cross-site') return res.status(403).json({ error: 'Cross-site request refused', code: 'CSRF_ORIGIN' });
  next();
}

const smallJson = express.json({ limit: '200kb' });
const speechJson = express.json({ limit: '12mb' }); // base64 audio for the legacy browser speech-to-text route
export function jsonBody(req, res, next) {
  return (req.path.startsWith('/api/voice/') ? speechJson : smallJson)(req, res, next);
}
export const formBody = express.urlencoded({ extended: true, limit: '64kb' });
