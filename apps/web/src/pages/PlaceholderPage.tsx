export function PlaceholderPage({ title, milestone }: { title: string; milestone: string }) {
  return (
    <div>
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p className="mt-2 text-slate-400">Coming in milestone {milestone}.</p>
    </div>
  );
}
