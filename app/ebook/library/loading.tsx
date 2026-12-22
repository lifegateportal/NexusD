export default function LibraryLoading() {
  return (
    <main
      role="status"
      aria-live="polite"
      className="flex h-dvh max-h-dvh items-center justify-center bg-shell-950 bg-grid px-4 text-slate-100"
    >
      <div className="flex items-center gap-3 rounded-xl border border-cyan-500/20 bg-slate-950/80 px-5 py-4">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-cyan-300/30 border-t-cyan-300" />
        <span className="text-sm font-semibold">Opening Library Studio...</span>
      </div>
    </main>
  );
}