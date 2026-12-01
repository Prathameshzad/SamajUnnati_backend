// src/utils/spouseRelationMap.ts
//
// Translates a relation code recorded in a SPOUSE's family tree (codes are always
// stored relative to whoever created the row) into the code the viewer would use
// for the same person.
//
// Example: the wife recorded her father as VADIL. For her husband that person is
// SASRA (father-in-law). The target codes are the ones the tree's own "+ add"
// menu offers from a spouse-side node, so a draft that gets added looks exactly
// like a relative the viewer had added by hand.

export const SPOUSE_CODES = ['BAYKO', 'NAVRA'] as const;
export type SpouseCode = (typeof SPOUSE_CODES)[number];

export function isSpouseCode(code: string | null | undefined): code is SpouseCode {
  return code === 'BAYKO' || code === 'NAVRA';
}

/** Codes that mean the same thing for both spouses (shared children and below). */
const SHARED_DESCENDANTS: Record<string, string> = {
  MULGA: 'MULGA',
  MULGI: 'MULGI',
  SUN: 'SUN',
  JAVAI: 'JAVAI',
  NATU: 'NATU',
  NAAT: 'NAAT',
  NATASUN: 'NATASUN',
  NAT_JAVAI: 'NAT_JAVAI',
  PANTU: 'PANTU',
  PANTI: 'PANTI',
  PANTISUN: 'PANTISUN',
  PANTU_JAVAI: 'PANTU_JAVAI',
  NATEVAIK: 'NATEVAIK',
};

/** Shared by both directions: the spouse's elders are the viewer's in-law elders. */
const SHARED_ELDERS: Record<string, string> = {
  VADIL: 'SASRA',
  AAI: 'SASU',
  AJOBA: 'AJOBA_SASRA',
  AAJI: 'AJI_SASU',
  NANA: 'AJOBA_SASRA',
  NANI: 'AJI_SASU',
  PANJOBA: 'PANJOBA_SASRA',
  PANAAJI: 'PANAJI_SASU',
  KAKA: 'CHULAT_SASRA',
  CHULTA: 'CHULAT_SASRA',
  KAKI: 'CHULAT_SASU',
  CHULTI: 'CHULAT_SASU',
  AATYA: 'ATYA_SASU',
  MAMA: 'MAMA_SASRA',
  MAMI: 'MAMI_SASU',
  MAVSHI: 'MAVAS_SASU',
  BHACHA: 'BHACHA',
  BHACHI: 'BHACHI',
};

/** Viewer is the husband: the spouse is his wife (BAYKO). */
const VIA_WIFE: Record<string, string> = {
  ...SHARED_DESCENDANTS,
  ...SHARED_ELDERS,
  BHAU: 'MEVHANA',
  BAHIN: 'MEVHANI',
  VAHINI: 'SUNRI',
  DAJI: 'SADU',
  CHULAT_BHAU: 'CHULAT_MEVHANA',
  CHULAT_BAHIN: 'CHULAT_MEVHANI',
  // The wife's nephews/nieces sit under her siblings, i.e. under the
  // husband's MEVHANA / MEVHANI, whose children are BHACHA / BHACHI.
  PUTANYA: 'BHACHA',
  PUTANI: 'BHACHI',
};

/** Viewer is the wife: the spouse is her husband (NAVRA). */
const VIA_HUSBAND: Record<string, string> = {
  ...SHARED_DESCENDANTS,
  ...SHARED_ELDERS,
  BHAU: 'DIR_CHOTE',
  BAHIN: 'NANAND',
  VAHINI: 'BHAUJAI',
  DAJI: 'NANANDOI',
  CHULAT_BHAU: 'CHULTA_DIR',
  CHULAT_BAHIN: 'CHULAT_NANAND',
  PUTANYA: 'PUTANYA',
  PUTANI: 'PUTANI',
};

/**
 * @param spouseCode how the VIEWER relates to the spouse (BAYKO = "my wife").
 * @param codeInSpouseTree the code the spouse stored for the relative.
 * @returns the viewer's code, or NATEVAIK (generic relative) when unmapped.
 */
export function mapSpouseRelativeCode(spouseCode: SpouseCode, codeInSpouseTree: string): string {
  const table = spouseCode === 'BAYKO' ? VIA_WIFE : VIA_HUSBAND;
  return table[codeInSpouseTree] ?? 'NATEVAIK';
}

/**
 * The spouse's immediate family. These always hang from the spouse's card in the
 * viewer's tree, whichever card the spouse added them from (e.g. a mother added
 * from the father's card), so they form the first wave of drafts.
 */
export const SPOUSE_DIRECT_FAMILY_CODES = new Set(['VADIL', 'AAI', 'BHAU', 'BAHIN', 'MULGA', 'MULGI']);

/**
 * Which of the spouse's direct relatives a relative "belongs under", by the
 * code the spouse recorded. Used when the spouse added e.g. her grandfather
 * straight from her own card: he still waits for her father to be added.
 */
const BELONGS_UNDER: Record<string, string[]> = {
  AJOBA: ['VADIL'], AAJI: ['VADIL'], PANJOBA: ['VADIL'], PANAAJI: ['VADIL'],
  KAKA: ['VADIL'], KAKI: ['VADIL'], CHULTA: ['VADIL'], CHULTI: ['VADIL'], AATYA: ['VADIL'], FUA: ['VADIL'],
  NANA: ['AAI'], NANI: ['AAI'], MAMA: ['AAI'], MAMI: ['AAI'], MAVSHI: ['AAI'], MAVSA: ['AAI'],
  VAHINI: ['BHAU'], PUTANYA: ['BHAU'], PUTANI: ['BHAU'],
  DAJI: ['BAHIN'], BHACHA: ['BAHIN'], BHACHI: ['BAHIN'],
  SUN: ['MULGA'], JAVAI: ['MULGI'],
  NATU: ['MULGA', 'MULGI'], NAAT: ['MULGA', 'MULGI'], NATASUN: ['MULGA', 'MULGI'], NAT_JAVAI: ['MULGA', 'MULGI'],
};

/**
 * The spouse's own direct relatives, by code (e.g. VADIL → [father's id]),
 * built from the spouse's relation rows.
 */
export function spouseDirectFamily(
  rows: { toUserId: string; relationTypeCode: string }[]
): Map<string, string[]> {
  const byCode = new Map<string, string[]>();
  for (const r of rows) {
    if (!SPOUSE_DIRECT_FAMILY_CODES.has(r.relationTypeCode)) continue;
    const list = byCode.get(r.relationTypeCode) || [];
    if (!list.includes(r.toUserId)) list.push(r.toUserId);
    byCode.set(r.relationTypeCode, list);
  }
  return byCode;
}

/**
 * The card a spouse's relative hangs from in the viewer's tree. A draft is only
 * shown — and can only be added — once this card is a real node in that tree.
 *
 *  • the spouse's direct family (father, mother, siblings, children) → the spouse
 *  • a relative the spouse added from her own card but who belongs under one of
 *    her direct relatives (grandfather → father, nephew → brother, …) → that
 *    relative, when exactly one such relative exists
 *  • everyone else → the card the spouse added them from
 */
export function draftAnchorFor(
  row: { fromUserId: string; relationTypeCode: string },
  spouseId: string,
  directFamily?: Map<string, string[]>
): string {
  if (SPOUSE_DIRECT_FAMILY_CODES.has(row.relationTypeCode)) return spouseId;
  if (row.fromUserId === spouseId && directFamily) {
    const candidates = (BELONGS_UNDER[row.relationTypeCode] || []).flatMap(c => directFamily.get(c) || []);
    if (candidates.length === 1) return candidates[0];
  }
  return row.fromUserId;
}

/** Which side of ROOT the spouse card sits on (matches the ROOT axis config). */
export function spouseVisualSide(spouseCode: SpouseCode): 'left' | 'right' {
  return spouseCode === 'BAYKO' ? 'right' : 'left';
}
