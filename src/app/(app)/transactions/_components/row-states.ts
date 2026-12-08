/**
 * While a write is in flight the row already shows the new value optimistically
 * — or, where there is nothing to show optimistically, the old one — so it
 * pulses instead of blanking: enough to read as "still saving", and clicks are
 * held back until the server answers.
 *
 * Its own module because both a transaction row and the split children under
 * it wear it, and the children's file is imported BY the row's.
 */
export const SAVING_ROW =
  "motion-safe:animate-pulse bg-muted/50 pointer-events-none";
