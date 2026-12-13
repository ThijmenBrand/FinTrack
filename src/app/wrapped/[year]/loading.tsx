/**
 * What fills the window while the story is being built.
 *
 * A miss on the snapshot is ten aggregates over a year, and the route is
 * full-screen: without this the app's own chrome stays on screen under a
 * white page until the server answers, and then the dark story replaces it
 * all at once. The flash is the whole problem — this is the ink field and the
 * progress strip, already in place, so the arrival is the content appearing
 * rather than the page changing.
 *
 * Deliberately not a skeleton of the slides. Their shapes differ per slide
 * and per person, and a skeleton that guesses wrong reads as a layout fault.
 */
export default function Loading() {
  return (
    <div
      className="wrapped fixed inset-0 z-50 flex flex-col"
      role="status"
      aria-busy="true"
    >
      <div className="flex shrink-0 gap-1 px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)] md:px-8">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="h-0.5 flex-1 rounded-full bg-[var(--w-rule)]" />
        ))}
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center">
        <div className="h-9 w-9 animate-spin rounded-full border-2 border-[var(--w-rule)] border-t-[var(--w-paper)]" />
      </div>
    </div>
  );
}
