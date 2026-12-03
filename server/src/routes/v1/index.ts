import { Router } from 'express';
import { prisma } from '../../lib/prisma.js';
import { authRouter } from './auth.routes.js';
import { catalogueRouter } from './catalogue.routes.js';
import { bookingsRouter } from './bookings.routes.js';
import { adminRouter } from './admin.routes.js';

export const v1Router = Router();

v1Router.get('/health', (_req, res) => {
  res.json({ ok: true, status: 'healthy', service: 'kgnuts-platform-api' });
});

v1Router.get('/ready', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true, status: 'ready', database: 'connected' });
  } catch {
    res.status(503).json({ ok: false, status: 'not_ready', database: 'disconnected' });
  }
});

v1Router.use('/auth', authRouter);
v1Router.use('/', catalogueRouter);
v1Router.use('/', bookingsRouter);
v1Router.use('/admin', adminRouter);
