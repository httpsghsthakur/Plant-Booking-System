import { Router } from 'express';
import { SeasonStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { AppError, serializeBigInt } from '../../lib/errors.js';
import { verifyPublicDocumentToken } from '../../modules/documents/document.service.js';

export const catalogueRouter = Router();

catalogueRouter.get('/plants', async (req, res, next) => {
  try {
    const search = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const openSeason = await prisma.season.findFirst({
      where: { status: SeasonStatus.OPEN },
      orderBy: { bookingOpensAt: 'desc' },
    });

    const varieties = await prisma.plantVariety.findMany({
      where: {
        isActive: true,
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { nameHi: { contains: search, mode: 'insensitive' } },
                { botanicalName: { contains: search, mode: 'insensitive' } },
                { category: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        images: { orderBy: { sortOrder: 'asc' } },
        seasonPrices: openSeason
          ? { where: { seasonId: openSeason.id, isActive: true } }
          : false,
        inventoryBalances: openSeason
          ? {
              where: { seasonId: openSeason.id },
              include: { nurseryLocation: { select: { id: true, name: true, nameHi: true, district: true } } },
            }
          : false,
      },
      orderBy: { name: 'asc' },
    });

    const data = varieties.map((v) => {
      const balances = Array.isArray(v.inventoryBalances) ? v.inventoryBalances : [];
      const availableQty = balances.reduce((acc, b) => {
        const avail =
          b.qualityApprovedQty + b.bookableFutureQty - b.safetyBufferQty - b.reservedQty - b.allocatedQty;
        return acc + Math.max(0, avail);
      }, 0);
      const priceRow = Array.isArray(v.seasonPrices) ? v.seasonPrices[0] : undefined;

      return {
        ...v,
        currentSeasonId: openSeason?.id ?? null,
        currentSeasonName: openSeason?.name ?? null,
        unitPricePaise: priceRow?.unitPricePaise ?? null,
        availableQty,
      };
    });

    res.json({ ok: true, requestId: req.requestId, data: serializeBigInt(data) });
  } catch (err) {
    next(err);
  }
});

catalogueRouter.get('/plants/:slug', async (req, res, next) => {
  try {
    const openSeason = await prisma.season.findFirst({
      where: { status: SeasonStatus.OPEN },
      orderBy: { bookingOpensAt: 'desc' },
    });

    const variety = await prisma.plantVariety.findUnique({
      where: { slug: req.params.slug },
      include: {
        images: { orderBy: { sortOrder: 'asc' } },
        seasonPrices: openSeason ? { where: { seasonId: openSeason.id, isActive: true } } : false,
        inventoryBalances: openSeason
          ? {
              where: { seasonId: openSeason.id },
              include: { nurseryLocation: true },
            }
          : false,
      },
    });

    if (!variety || !variety.isActive) {
      throw new AppError(404, 'VARIETY_NOT_FOUND', 'Plant variety not found.');
    }

    const balances = Array.isArray(variety.inventoryBalances) ? variety.inventoryBalances : [];
    const availableQty = balances.reduce((acc, b) => {
      const avail =
        b.qualityApprovedQty + b.bookableFutureQty - b.safetyBufferQty - b.reservedQty - b.allocatedQty;
      return acc + Math.max(0, avail);
    }, 0);
    const priceRow = Array.isArray(variety.seasonPrices) ? variety.seasonPrices[0] : undefined;

    res.json({
      ok: true,
      requestId: req.requestId,
      data: serializeBigInt({
        ...variety,
        currentSeasonId: openSeason?.id ?? null,
        currentSeasonName: openSeason?.name ?? null,
        unitPricePaise: priceRow?.unitPricePaise ?? null,
        availableQty,
      }),
    });
  } catch (err) {
    next(err);
  }
});

catalogueRouter.get('/seasons', async (req, res, next) => {
  try {
    const seasons = await prisma.season.findMany({
      where: { status: { in: [SeasonStatus.OPEN, SeasonStatus.UPCOMING] } },
      orderBy: { bookingOpensAt: 'asc' },
    });
    res.json({ ok: true, requestId: req.requestId, data: serializeBigInt(seasons) });
  } catch (err) {
    next(err);
  }
});

catalogueRouter.get('/seasons/:id/availability', async (req, res, next) => {
  try {
    const balances = await prisma.inventoryBalance.findMany({
      where: { seasonId: req.params.id },
      include: {
        plantVariety: { select: { id: true, name: true, nameHi: true, slug: true } },
        nurseryLocation: { select: { id: true, name: true, district: true } },
      },
    });
    res.json({ ok: true, requestId: req.requestId, data: serializeBigInt(balances) });
  } catch (err) {
    next(err);
  }
});

catalogueRouter.get('/company', async (req, res, next) => {
  try {
    const [profile, paymentAccounts] = await Promise.all([
      prisma.companyProfile.findFirst(),
      prisma.paymentAccount.findMany({ where: { isActive: true } }),
    ]);
    res.json({
      ok: true,
      requestId: req.requestId,
      data: { profile, paymentAccounts },
    });
  } catch (err) {
    next(err);
  }
});

catalogueRouter.get('/policies/current', async (req, res, next) => {
  try {
    const policy = await prisma.policyVersion.findFirst({
      where: { isCurrent: true },
      orderBy: { publishedAt: 'desc' },
    });
    res.json({ ok: true, requestId: req.requestId, data: policy });
  } catch (err) {
    next(err);
  }
});

catalogueRouter.get('/verify-document/:token', async (req, res, next) => {
  try {
    const info = await verifyPublicDocumentToken(req.params.token);
    if (!info) {
      throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document verification token is invalid.');
    }
    res.json({ ok: true, requestId: req.requestId, data: info });
  } catch (err) {
    next(err);
  }
});
