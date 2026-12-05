export function RequiredMark() {
  return (
    <span className="font-semibold text-rose-600 dark:text-rose-400" title="Required">
      *
      <span className="sr-only"> Required</span>
    </span>
  );
}

export function RequiredLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1">
      {children}
      <RequiredMark />
    </span>
  );
}
