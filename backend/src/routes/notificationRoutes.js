// Notification inbox API. Mounted behind requireAuth; every route works only on the signed-in person's own inbox.
import { Router } from 'express';
import { listFor, markAllRead, markRead } from '../services/notificationService.js';
import { handle } from '../utils/httpError.js';
import { int, text } from '../utils/validate.js';

const router = Router();

router.get('/notifications', handle(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json(await listFor(req.user.id, { limit: int(req.query.limit, 'limit', { min: 1, max: 50, fallback: 30 }) }));
}));

router.post('/notifications/read-all', handle(async (req, res) => {
  const marked = await markAllRead(req.user.id);
  res.json({ marked, unread: 0 });
}));

router.post('/notifications/:id/read', handle(async (req, res) => {
  await markRead(req.user.id, text(req.params.id, 'id', { required: true, max: 64 }));
  const { unread } = await listFor(req.user.id, { limit: 1 });
  res.json({ unread });
}));

export default router;
