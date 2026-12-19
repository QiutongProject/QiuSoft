/**
 * Admin settings & stats endpoints.
 */
import { Router } from 'express';
import { requireAuth, requireCsrf } from '../auth.js';
import type { AppContext } from '../context.js';
import { withTransaction } from '../db.js';
import { getSettings, getStats, saveSettingsPatch } from '../repo.js';
import { parseSettingsPatch } from '../validation.js';

export function createAdminMiscRouter(ctx: AppContext): Router {
  const router = Router();
  const { db } = ctx;

  router.get('/settings', requireAuth(ctx), (_req, res) => {
    res.json({ settings: getSettings(db) });
  });

  router.put('/settings', requireAuth(ctx), requireCsrf(), (req, res) => {
    const patch = parseSettingsPatch(req.body);
    withTransaction(db, () => {
      saveSettingsPatch(db, patch);
    });
    res.json({ settings: getSettings(db) });
  });

  router.get('/stats', requireAuth(ctx), (_req, res) => {
    res.json(getStats(db));
  });

  return router;
}
