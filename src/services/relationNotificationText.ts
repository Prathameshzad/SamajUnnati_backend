// src/services/relationNotificationText.ts
//
// Helpers so every relation / friend notification names the relation it is
// about ("… has added you as Wife …", "… approved your request as Uncle"),
// in the READER's own relation language.

import prisma from '../lib/prisma';
import { getRelationTypeRegistry } from './relationTypeRegistry';

/** "First Last", or the fallback when the name is unknown. */
export function personName(
  user: { firstName?: string | null; lastName?: string | null } | null | undefined,
  fallback = 'Someone'
): string {
  if (!user?.firstName) return fallback;
  return user.lastName ? `${user.firstName} ${user.lastName}` : user.firstName;
}

/** Label of `code` in `readerId`'s relation language (then app language, then English). */
export async function relationLabelFor(readerId: string, code: string): Promise<string> {
  const [registry, reader] = await Promise.all([
    getRelationTypeRegistry(),
    prisma.user.findUnique({
      where: { id: readerId },
      select: { relationLanguage: true, appLanguage: true },
    }),
  ]);
  return registry.label(code, reader?.relationLanguage || reader?.appLanguage || 'en');
}

/**
 * A relation row's code is "what `toUser` is to `fromUser`". This returns the
 * code for what `readerId` is to the other person on the row.
 */
export async function codeOfReaderOnRow(
  row: { fromUserId: string; toUserId: string; relationTypeCode: string },
  readerId: string
): Promise<string> {
  if (row.toUserId === readerId) return row.relationTypeCode;
  const registry = await getRelationTypeRegistry();
  return registry.reciprocalOf(row.relationTypeCode);
}
