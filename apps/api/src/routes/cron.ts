import { Router } from 'express';
import crypto from 'crypto';
import { processIngestionJobs } from '../workers/ingestionWorker.js';
import {
  checkAndDeliverAlerts,
  runRoiAggregation,
  checkIntegrationsHealth,
  triggerModelRetrain,
  sendWeeklyEmailDigest,
  runWithAdvisoryLock,
} from '../workers/alertWorker.js';

const router = Router();

// Middleware to secure cron endpoints (fail closed outside test)
router.use((req, res, next) => {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    if (process.env.NODE_ENV !== 'test') {
      return res.status(503).json({ error: 'Cron secret not configured' });
    }
    return next();
  }

  const provided = req.headers.authorization || '';
  const expected = `Bearer ${cronSecret}`;
  const providedBuf = Buffer.from(provided);
  const expectedBuf = Buffer.from(expected);
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
});

// GET /cron/ingest - Processes queued ingestion jobs
router.get('/ingest', async (req, res) => {
  try {
    console.log('[Cron] Triggered ingestion queue processing...');
    await runWithAdvisoryLock(740006, processIngestionJobs);
    res.json({ status: 'success', message: 'Ingestion queue processed' });
  } catch (err) {
    console.error('[Cron] Ingestion queue processing failed:', err);
    res.status(500).json({ error: 'Cron job failed' });
  }
});

// GET /cron/alerts - Checks and delivers health alerts
router.get('/alerts', async (req, res) => {
  try {
    console.log('[Cron] Triggered alert checks...');
    await runWithAdvisoryLock(740001, checkAndDeliverAlerts);
    res.json({ status: 'success', message: 'Alerts processed' });
  } catch (err) {
    console.error('[Cron] Alert checks failed:', err);
    res.status(500).json({ error: 'Cron job failed' });
  }
});

// GET /cron/roi - Aggregates ROI metrics
router.get('/roi', async (req, res) => {
  try {
    console.log('[Cron] Triggered ROI aggregation...');
    await runWithAdvisoryLock(740002, runRoiAggregation);
    res.json({ status: 'success', message: 'ROI aggregation processed' });
  } catch (err) {
    console.error('[Cron] ROI aggregation failed:', err);
    res.status(500).json({ error: 'Cron job failed' });
  }
});

// GET /cron/health-check - Checks integrations health
router.get('/health-check', async (req, res) => {
  try {
    console.log('[Cron] Triggered integrations health check...');
    await runWithAdvisoryLock(740003, checkIntegrationsHealth);
    res.json({ status: 'success', message: 'Integrations health checked' });
  } catch (err) {
    console.error('[Cron] Integrations health check failed:', err);
    res.status(500).json({ error: 'Cron job failed' });
  }
});

// GET /cron/retrain - Trigger weekly model retrain
router.get('/retrain', async (req, res) => {
  try {
    console.log('[Cron] Triggered weekly ML retraining...');
    await runWithAdvisoryLock(740004, triggerModelRetrain);
    res.json({ status: 'success', message: 'Weekly retraining triggered' });
  } catch (err) {
    console.error('[Cron] Weekly retraining failed:', err);
    res.status(500).json({ error: 'Cron job failed' });
  }
});

// GET /cron/digest - Send weekly Monday morning digest emails
router.get('/digest', async (req, res) => {
  try {
    console.log('[Cron] Triggered weekly Monday email digest...');
    await runWithAdvisoryLock(740005, sendWeeklyEmailDigest);
    res.json({ status: 'success', message: 'Weekly digest sent' });
  } catch (err) {
    console.error('[Cron] Weekly digest failed:', err);
    res.status(500).json({ error: 'Cron job failed' });
  }
});

export default router;
