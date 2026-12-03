import { Worker } from 'bullmq';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { expireOverdueReservations } from '../modules/inventory/inventory.service.js';

const QUEUE_NAME = 'kgnuts-background-jobs';

async function startWorker() {
  logger.info({ redisUrl: env.redisUrl }, 'Starting Kishtwar Gold Nuts LLP background worker...');

  // Periodic 24-hour reservation expiration sweep (every 5 minutes)
  setInterval(async () => {
    try {
      const res = await expireOverdueReservations('SYSTEM_EXPIRY_SWEEP');
      if (res.expiredCount > 0) {
        logger.info({ expiredCount: res.expiredCount }, 'Expired overdue unpaid reservations.');
      }
    } catch (err) {
      logger.error({ err }, 'Reservation expiration sweep failed.');
    }
  }, 5 * 60 * 1000);

  const worker = new Worker(
    QUEUE_NAME,
    async (job) => {
      logger.info({ jobId: job.id, name: job.name }, 'Processing background job');
      if (job.name === 'expire-reservations') {
        return expireOverdueReservations('BULLMQ_EXPIRY_JOB');
      }
      return { handled: true };
    },
    {
      connection: {
        url: env.redisUrl,
      },
    }
  );

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, 'Background job failed');
  });
}

startWorker().catch((err) => {
  logger.error({ err }, 'Worker crashed on startup');
  process.exit(1);
});
