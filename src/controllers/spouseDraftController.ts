// src/controllers/spouseDraftController.ts
//
// POST /relations/drafts/:id/add
//
// Turns a spouse draft (see services/spouseDraftService) into a real relation
// request. `:id` is the id of the SPOUSE's own relation row that produced the
// draft, or of the spouse relation itself when the spouse is the draft.
//
// Everything is re-derived on the server from that row — the client only says
// "add this draft", so it cannot pick a different person, code or anchor.

import { Response } from 'express';
import prisma from '../lib/prisma';
import { AuthRequest } from '../middleware/authMiddleware';
import { badRequest, notFound, unauthenticated } from '../lib/errors';
import { createLogger } from '../lib/logger';
import { assertSourceNodeOwned, linkFamilyMember } from './relationController';
import { findConfirmedSpouses } from '../services/spouseDraftService';
import {
  draftAnchorFor,
  spouseDirectFamily,
  SPOUSE_DIRECT_FAMILY_CODES,
  isSpouseCode,
  mapSpouseRelativeCode,
  spouseVisualSide,
} from '../utils/spouseRelationMap';

const log = createLogger('spouse-drafts');

async function isNodeOwned(userId: string, nodeId: string): Promise<boolean> {
  try {
    await assertSourceNodeOwned(userId, nodeId);
    return true;
  } catch {
    return false;
  }
}

/**
 * POST /relations/drafts/:id/dismiss
 *
 * Removes a draft from the viewer's tree ("-" on a draft card). Drafts that
 * hang from it disappear as well (see buildSpouseDrafts). Nothing in the
 * spouse's tree changes.
 */
export const dismissSpouseDraft = async (req: AuthRequest, res: Response) => {
  const userId = req.user?.id;
  if (!userId) throw unauthenticated();
  const { id } = req.params;

  const row = await prisma.relation.findUnique({
    where: { id },
    select: { id: true, createdById: true, category: true },
  });
  if (!row || row.category !== 'FAMILY') throw notFound('Draft not found');

  // Only rows that can actually produce a draft for this viewer.
  const spouses = await findConfirmedSpouses(userId);
  const isOwnDraft =
    spouses.some((s) => s.relationId === row.id && !s.createdByViewer) ||
    spouses.some((s) => s.spouseId === row.createdById);
  if (!isOwnDraft) throw notFound('Draft not found');

  await prisma.dismissedSpouseDraft.upsert({
    where: { userId_relationId: { userId, relationId: row.id } },
    update: {},
    create: { userId, relationId: row.id },
  });

  log.info({ userId, draftRelationId: row.id }, 'dismissed spouse draft');
  return res.json({ dismissed: true, draftRelationId: row.id });
};

export const addSpouseDraft = async (req: AuthRequest, res: Response) => {
  const userId = req.user?.id;
  const lang = (req.query.lang as string) || 'mr';
  if (!userId) throw unauthenticated();
  const { id } = req.params;

  const row = await prisma.relation.findUnique({
    where: { id },
    select: {
      id: true,
      fromUserId: true,
      toUserId: true,
      relationTypeCode: true,
      createdById: true,
      status: true,
      category: true,
      deletedAt: true,
      visualSide: true,
      hiddenByUserIds: true,
    },
  });
  if (!row || row.category !== 'FAMILY' || row.deletedAt) {
    throw notFound('Draft not found');
  }

  const spouses = await findConfirmedSpouses(userId);

  let fromUserId: string;
  let targetUserId: string;
  let relationTypeCode: string;
  let visualSide: string | null;

  const spouseOfRow = spouses.find((s) => s.relationId === row.id);
  if (spouseOfRow) {
    // The draft is the spouse themself (they added the viewer, the viewer approved).
    fromUserId = userId;
    targetUserId = spouseOfRow.spouseId;
    relationTypeCode = spouseOfRow.spouseCode;
    visualSide = spouseVisualSide(spouseOfRow.spouseCode);
  } else {
    const spouse = spouses.find((s) => s.spouseId === row.createdById);
    if (!spouse) {
      throw notFound('This draft is no longer available');
    }
    if (row.status === 'REJECTED' || row.hiddenByUserIds?.includes(spouse.spouseId)) {
      throw badRequest('Your spouse removed this person from their tree');
    }
    if (row.toUserId === userId || isSpouseCode(row.relationTypeCode)) {
      throw badRequest('This draft cannot be added');
    }

    targetUserId = row.toUserId;
    relationTypeCode = mapSpouseRelativeCode(spouse.spouseCode, row.relationTypeCode);
    visualSide = row.visualSide;
    // Same anchor rule as the draft builder: direct family hangs from the
    // spouse, everyone else from the person they belong under.
    const directRows = await prisma.relation.findMany({
      where: {
        createdById: spouse.spouseId,
        category: 'FAMILY',
        status: { in: ['PENDING', 'CONFIRMED'] },
        deletedAt: null,
        relationTypeCode: { in: [...SPOUSE_DIRECT_FAMILY_CODES] },
        NOT: { hiddenByUserIds: { has: spouse.spouseId } },
      },
      select: { toUserId: true, relationTypeCode: true },
    });
    const directFamily = spouseDirectFamily(directRows);
    fromUserId = draftAnchorFor(row, spouse.spouseId, directFamily);

    // Strict order: the card this relative hangs from must already be a real
    // node in the viewer's tree. No fallback anchor.
    if (fromUserId !== userId && !(await isNodeOwned(userId, fromUserId))) {
      if (fromUserId === spouse.spouseId) {
        throw badRequest('Add your spouse to your tree first');
      }
      const anchorUser = await prisma.user.findUnique({
        where: { id: fromUserId },
        select: { firstName: true, lastName: true },
      });
      const anchorName = [anchorUser?.firstName, anchorUser?.lastName].filter(Boolean).join(' ') || 'the relative they are connected to';
      throw badRequest(`Add ${anchorName} to your tree first`);
    }

    // When the translated code equals the spouse's code (shared children and
    // grandchildren), the anchor/target/code triple already exists as the
    // spouse's row. Writing it again would take over that row, so hang the
    // viewer's copy from their own root instead.
    const collision = await prisma.relation.findUnique({
      where: {
        fromUserId_toUserId_relationTypeCode: { fromUserId, toUserId: targetUserId, relationTypeCode },
      },
      select: { createdById: true },
    });
    if (collision && collision.createdById !== userId) {
      fromUserId = userId;
      const rootCollision = await prisma.relation.findUnique({
        where: {
          fromUserId_toUserId_relationTypeCode: { fromUserId, toUserId: targetUserId, relationTypeCode },
        },
        select: { createdById: true },
      });
      if (rootCollision && rootCollision.createdById !== userId) {
        throw badRequest('This person is already linked to you');
      }
    }
  }

  const [relatedUser, relType] = await Promise.all([
    prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, isAlive: true, phone: true, firstName: true },
    }),
    prisma.relationType.findUnique({
      where: { code: relationTypeCode },
      include: { translations: true },
    }),
  ]);
  if (!relatedUser) throw notFound('This person no longer exists');
  if (!relType) throw badRequest(`Invalid relation type: ${relationTypeCode}`);

  log.info({ userId, draftRelationId: row.id, relationTypeCode, fromUserId }, 'adding spouse draft');

  const body = await linkFamilyMember({
    userId,
    lang,
    fromUserId,
    relatedUser,
    relType,
    relationTypeCode,
    visualSide,
    isPersonAlive: relatedUser.isAlive !== false,
    displayFirstName: relatedUser.firstName,
  });
  return res.status(201).json(body);
};
