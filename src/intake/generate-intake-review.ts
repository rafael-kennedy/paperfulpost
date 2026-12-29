import type { intakeReviewsTable } from '@/intake/intake-schema';
import { REVIEW_ANSWERS } from '@/intake/intake-shared';
import type { Rng } from '@/seed/create-rng';
import { daysAfterSeed } from '@/seed/seed-instant';

export type IntakeReviewRow = typeof intakeReviewsTable.$inferInsert;

// The answer to one request's pages, mostly signed; a blank_field one names
// the first field unless told otherwise.
export function generateIntakeReview(
  overrides: Partial<IntakeReviewRow> & { readonly intakeID: string; readonly requestID: string; readonly reviewedBy: string },
  rng: Rng,
): IntakeReviewRow {
  const answer = overrides.answer ?? (rng.chance(0.8) ? 'signed' : rng.pick(REVIEW_ANSWERS));
  return {
    answer,
    blankFields: answer === 'blank_field' ? [1] : [],
    custodySeq: rng.integer(3, 9),
    reviewedAt: daysAfterSeed(-rng.integer(0, 30)),
    ...overrides,
  };
}
