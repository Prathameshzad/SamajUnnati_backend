// src/services/spouseDraftService.ts
//
// "Draft" relatives: once a spouse relation (BAYKO / NAVRA) is CONFIRMED, the
// relatives the spouse already added to THEIR family tree are shown in the
// viewer's tree as drafts. A draft is not a database row — it is computed on
// read from the spouse's own rows, translated to the viewer's perspective. The
// viewer can then add a draft for real (see spouseDraftController), which turns
// it into an ordinary relation request.
//
// Drafts are computed outside the full-tree cache on purpose: the spouse editing
// their tree does not invalidate the viewer's cached tree, and drafts must
// reflect the spouse's current tree.

import prisma from '../lib/prisma';
import { createLogger } from '../lib/logger';
import { RELATION_LEVEL_MAP } from '../utils/relationMetadata';
import type { RelationTypeRegistry } from './relationTypeRegistry';
import {
  SPOUSE_CODES,
  draftAnchorFor,
  spouseDirectFamily,
  isSpouseCode,
  mapSpouseRelativeCode,
  spouseVisualSide,
  type SpouseCode,
} from '../utils/spouseRelationMap';

const log = createLogger('spouse-drafts');

const DRAFT_USER_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  photoUrl: true,
  gender: true,
  phone: true,
  secondaryPhone: true,
  area: true,
  isAlive: true,
  dateOfBirth: true,
  birthDay: true,
  birthMonth: true,
  dateOfDeath: true,
  bloodGroup: true,
  profileCompleted: true,
  education: true,
  occupation: true,
  maritalStatus: true,
  pincode: true,
  address: true,
  isRegistered: true,
} as const;

export interface SpouseLink {
  /** The spouse relation row (either direction). */
  relationId: string;
  spouseId: string;
  /** How the viewer relates to the spouse: BAYKO = "my wife", NAVRA = "my husband". */
  spouseCode: SpouseCode;
  /** True when the viewer created the spouse row (so the spouse is in the viewer's tree). */
  createdByViewer: boolean;
}

/**
 * Confirmed spouses of `userId`. Only rows created by one of the two spouses
 * count — a third party's row never makes two people spouses.
 */
export async function findConfirmedSpouses(userId: string): Promise<SpouseLink[]> {
  const rows = await prisma.relation.findMany({
    where: {
      category: 'FAMILY',
      status: 'CONFIRMED',
      deletedAt: null,
      relationTypeCode: { in: [...SPOUSE_CODES] },
      OR: [{ fromUserId: userId }, { toUserId: userId }],
    },
    select: {
      id: true,
      fromUserId: true,
      toUserId: true,
      relationTypeCode: true,
      createdById: true,
      hiddenByUserIds: true,
    },
    orderBy: { createdAt: 'asc' },
  });

  const bySpouse = new Map<string, SpouseLink>();
  for (const row of rows) {
    if (row.hiddenByUserIds?.includes(userId)) continue;
    const spouseId = row.fromUserId === userId ? row.toUserId : row.fromUserId;
    if (spouseId === userId) continue;
    const creator = row.createdById ?? row.fromUserId;
    if (creator !== userId && creator !== spouseId) continue;
    if (!isSpouseCode(row.relationTypeCode)) continue;

    // Stored code is relative to fromUserId; flip it when the viewer is the target.
    const spouseCode: SpouseCode =
      row.fromUserId === userId
        ? row.relationTypeCode
        : row.relationTypeCode === 'BAYKO' ? 'NAVRA' : 'BAYKO';

    const link: SpouseLink = {
      relationId: row.id,
      spouseId,
      spouseCode,
      createdByViewer: creator === userId,
    };
    // Prefer the viewer's own row: it is the one that puts the spouse in their tree.
    const existing = bySpouse.get(spouseId);
    if (!existing || (!existing.createdByViewer && link.createdByViewer)) {
      bySpouse.set(spouseId, link);
    }
  }
  return Array.from(bySpouse.values());
}

function levelFor(registry: RelationTypeRegistry, code: string): number {
  const canonical = RELATION_LEVEL_MAP[code];
  if (canonical !== undefined) return canonical;
  const treeLevel = registry.get(code)?.treeLevel;
  return treeLevel ?? 0;
}

function displayName(user: { firstName?: string | null; lastName?: string | null } | null | undefined) {
  if (!user?.firstName) return 'your spouse';
  return user.lastName ? `${user.firstName} ${user.lastName}` : user.firstName;
}

interface DraftNode {
  level: number;
  node: { user: any; relation: any };
}

/**
 * Builds draft nodes/relations for `userId`'s family tree.
 *
 * @param treeNodeIds every user already shown in the viewer's tree (root included).
 */
export async function buildSpouseDrafts(
  userId: string,
  lang: string,
  treeNodeIds: Set<string>,
  registry: RelationTypeRegistry
): Promise<{ nodes: DraftNode[]; relations: any[] }> {
  const spouses = await findConfirmedSpouses(userId);
  if (spouses.length === 0) return { nodes: [], relations: [] };

  const blocks = await prisma.userBlock.findMany({
    where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
    select: { blockerId: true, blockedId: true },
  });
  const blocked = new Set(blocks.map((b) => (b.blockerId === userId ? b.blockedId : b.blockerId)));

  // Drafts the viewer removed. A removed draft never becomes a real card, so the
  // relatives that hang from it are never suggested either.
  // If this lookup fails (e.g. the migration is not applied yet), still show the
  // drafts — just without the "removed" filter — instead of losing all of them.
  let dismissed = new Set<string>();
  try {
    const dismissedRows = await prisma.dismissedSpouseDraft.findMany({
      where: { userId },
      select: { relationId: true },
    });
    dismissed = new Set(dismissedRows.map((d) => d.relationId));
  } catch (err) {
    log.warn({ userId, err }, 'Could not load dismissed spouse drafts; showing all drafts');
  }

  const nodes: DraftNode[] = [];
  const relations: any[] = [];
  // Every user already on the canvas (real or draft), so nobody appears twice.
  const placed = new Set<string>(treeNodeIds);

  const pushDraft = (args: {
    draftRelationId: string;
    anchorId: string;
    user: any;
    code: string;
    codeInSpouseTree: string | null;
    visualSide: string | null;
    spouse: SpouseLink;
    spouseName: string;
    dependentNames: string[];
  }) => {
    const relation = {
      id: `draft:${args.draftRelationId}`,
      fromUserId: args.anchorId,
      toUserId: args.user.id,
      relationType: {
        code: args.code,
        label: registry.label(args.code, lang),
        treeSide: registry.get(args.code)?.treeSide ?? null,
      },
      direction: 'OUTGOING',
      sourceUserId: args.anchorId,
      status: 'DRAFT',
      category: 'FAMILY',
      customName: null,
      customPhotoUrl: null,
      visualSide: args.visualSide,
      createdById: args.spouse.spouseId,
      hiddenByUserIds: [],
      // Draft-only fields. A draft is only ever shown once its anchor is a real
      // card in the viewer's tree, so it can always be added.
      isDraft: true,
      draftRelationId: args.draftRelationId,
      draftCanAdd: true,
      draftBlockedByUserId: null,
      draftBlockedByName: null,
      draftViaUserId: args.spouse.spouseId,
      draftViaName: args.spouseName,
      draftOriginalCode: args.codeInSpouseTree,
      // Relatives the spouse added through this person. They become drafts only
      // after this person is added; removing this draft means they never appear.
      draftDependentNames: args.dependentNames,
    };
    relations.push(relation);
    nodes.push({ level: levelFor(registry, args.code), node: { user: args.user, relation } });
    placed.add(args.user.id);
  };

  for (const spouse of spouses) {
    if (blocked.has(spouse.spouseId)) continue;

    const spouseInTree = treeNodeIds.has(spouse.spouseId);
    const spouseUser = await prisma.user.findUnique({
      where: { id: spouse.spouseId },
      select: DRAFT_USER_SELECT,
    });
    if (!spouseUser) continue;
    const spouseName = displayName(spouseUser);

    const spouseRows = (
      await prisma.relation.findMany({
        where: {
          createdById: spouse.spouseId,
          category: 'FAMILY',
          status: { in: ['PENDING', 'CONFIRMED'] },
          deletedAt: null,
          NOT: { hiddenByUserIds: { has: spouse.spouseId } },
        },
        select: {
          id: true,
          fromUserId: true,
          toUserId: true,
          relationTypeCode: true,
          visualSide: true,
          toUser: { select: DRAFT_USER_SELECT },
        },
        orderBy: { createdAt: 'asc' },
      })
    ).filter(
      (row) =>
        row.toUser &&
        row.toUserId !== userId &&
        row.toUserId !== spouse.spouseId &&
        !isSpouseCode(row.relationTypeCode) &&
        !blocked.has(row.toUserId)
    );

    const directFamily = spouseDirectFamily(spouseRows);
    // anchor (in the spouse's tree, after re-anchoring direct family) → rows.
    const rowsByAnchor = new Map<string, typeof spouseRows>();
    for (const row of spouseRows) {
      const anchor = draftAnchorFor(row, spouse.spouseId, directFamily);
      if (!rowsByAnchor.has(anchor)) rowsByAnchor.set(anchor, []);
      rowsByAnchor.get(anchor)!.push(row);
    }
    // Everyone the spouse added through `personId`, transitively.
    const dependentsOf = (personId: string): string[] => {
      const names: string[] = [];
      const seen = new Set<string>([personId]);
      const queue = [personId];
      while (queue.length > 0) {
        const id = queue.shift()!;
        for (const row of rowsByAnchor.get(id) || []) {
          if (seen.has(row.toUserId)) continue;
          seen.add(row.toUserId);
          if (!treeNodeIds.has(row.toUserId)) names.push(displayName(row.toUser));
          queue.push(row.toUserId);
        }
      }
      return names;
    };

    if (!spouseInTree) {
      // The spouse added the viewer (and the viewer approved) but the viewer has
      // not added the spouse: only the spouse is suggested. Their family appears
      // once the spouse is in the tree.
      if (!placed.has(spouse.spouseId) && !dismissed.has(spouse.relationId)) {
        pushDraft({
          draftRelationId: spouse.relationId,
          anchorId: userId,
          user: spouseUser,
          code: spouse.spouseCode,
          codeInSpouseTree: null,
          visualSide: spouseVisualSide(spouse.spouseCode),
          spouse,
          spouseName,
          dependentNames: dependentsOf(spouse.spouseId),
        });
      }
      continue;
    }

    // One wave at a time: a relative is suggested only when the person it hangs
    // from is already a REAL card in the viewer's tree (the spouse for direct
    // family; e.g. the father-in-law for the relatives added through him).
    for (const row of spouseRows) {
      if (dismissed.has(row.id) || placed.has(row.toUserId)) continue;
      const anchor = draftAnchorFor(row, spouse.spouseId, directFamily);
      if (anchor !== userId && !treeNodeIds.has(anchor)) continue;
      pushDraft({
        draftRelationId: row.id,
        anchorId: anchor,
        user: row.toUser,
        code: mapSpouseRelativeCode(spouse.spouseCode, row.relationTypeCode),
        codeInSpouseTree: row.relationTypeCode,
        visualSide: row.visualSide,
        spouse,
        spouseName,
        dependentNames: dependentsOf(row.toUserId),
      });
    }
  }

  return { nodes, relations };
}

/**
 * Returns a copy of a full-tree response with spouse drafts merged in. Never
 * mutates `tree` (it may be a cached object shared between requests).
 */
export async function attachSpouseDrafts(
  userId: string,
  lang: string,
  tree: { rootUser: any; levels: { level: number; nodes: any[] }[]; allRelations: any[] },
  registry: RelationTypeRegistry
) {
  const treeNodeIds = new Set<string>([userId]);
  for (const level of tree.levels || []) {
    for (const node of level.nodes || []) {
      if (node?.user?.id) treeNodeIds.add(node.user.id);
    }
  }

  const drafts = await buildSpouseDrafts(userId, lang, treeNodeIds, registry);
  if (drafts.nodes.length === 0) return { ...tree, draftCount: 0 };

  const levels = (tree.levels || []).map((l) => ({ level: l.level, nodes: [...l.nodes] }));
  for (const draft of drafts.nodes) {
    let level = levels.find((l) => l.level === draft.level);
    if (!level) {
      level = { level: draft.level, nodes: [] };
      levels.push(level);
    }
    level.nodes.push(draft.node);
  }

  return {
    ...tree,
    levels,
    allRelations: [...(tree.allRelations || []), ...drafts.relations],
    draftCount: drafts.nodes.length,
  };
}
