export const errorHandler = (err, req, res, next) => {
  if (err.name === 'MulterError') {
    const message = err.code === 'LIMIT_FILE_SIZE' ? 'The file must be under 5 MB' : `Upload failed: ${err.message}`;
    return res.status(400).json({ error: message, code: 'UPLOAD_ERROR' });
  }
  if (err.sqliteCode === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
    return res.status(400).json({ error: 'A referenced record does not exist', code: 'BAD_REFERENCE' });
  }
  if (err.sqliteCode === 'SQLITE_CONSTRAINT_UNIQUE') {
    return res.status(409).json({ error: 'That record already exists', code: 'DUPLICATE' });
  }
  const explicit = Boolean(err.status || err.statusCode);
  const status = err.status || err.statusCode || 500;
  const code = explicit && typeof err.code === 'string' ? err.code : (explicit ? 'ERROR' : 'INTERNAL_ERROR');
  if (!explicit) console.error(`[ERROR] ${req.method} ${req.path} →`, err.stack || err.message);
  // Unexpected errors never leak internals (SQL, stack traces); deliberate errors keep their message.
  res.status(status).json({ error: explicit ? err.message : 'Something went wrong. Please try again.', code });
};
