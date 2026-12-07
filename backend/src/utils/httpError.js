export function httpError(status, message, code) {
  return Object.assign(new Error(message), { status, code: code || defaultCode(status) });
}

function defaultCode(status) {
  return { 400: 'BAD_REQUEST', 401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'CONFLICT', 429: 'RATE_LIMITED' }[status] || 'ERROR';
}

export const notFound = (what = 'Record') => httpError(404, `${what} not found`);

/** Wrap an async/sync route handler so thrown errors reach the error middleware. */
export const handle = fn => (req, res, next) => {
  try {
    const out = fn(req, res, next);
    if (out && typeof out.catch === 'function') out.catch(next);
  } catch (e) { next(e); }
};
