export default function Loading() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Loading page">
      <div className="h-7 w-40 rounded-lg bg-card border border-line" />
      <div className="grid items-start gap-6 lg:grid-cols-[3fr_2fr]">
        <div className="card space-y-4">
          <div className="h-5 w-32 rounded bg-line/60" />
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="h-10 rounded-lg bg-line/40" />
            <div className="h-10 rounded-lg bg-line/40" />
          </div>
          <div className="flex flex-wrap gap-2">
            <div className="h-9 w-28 rounded-full bg-line/40" />
            <div className="h-9 w-36 rounded-full bg-line/40" />
            <div className="h-9 w-24 rounded-full bg-line/40" />
          </div>
          <div className="h-10 w-full rounded-lg bg-line/50" />
        </div>
        <div className="card space-y-3">
          <div className="h-5 w-28 rounded bg-line/60" />
          <div className="h-4 w-3/4 rounded bg-line/40" />
          <div className="h-4 w-1/2 rounded bg-line/40" />
        </div>
      </div>
    </div>
  );
}
