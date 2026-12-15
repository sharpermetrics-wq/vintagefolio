type SkeletonShape = 'inventory' | 'detail' | 'form' | 'list' | 'ledger' | 'source';

export function RouteSkeleton({ label, shape }: { label: string; shape: SkeletonShape }) {
  return (
    <div role="status" className="min-h-screen bg-paper px-4 pt-5 pb-24 sm:px-6 lg:pl-[264px] lg:pr-6">
      <span className="sr-only">Loading {label}…</span>
      {/* Holds the mobile tab bar's space so content does not jump when the page lands. */}
      <div
        aria-hidden="true"
        className="lg:hidden fixed bottom-0 inset-x-0 h-[calc(60px+env(safe-area-inset-bottom))] border-t border-line bg-surface"
      />
      <div aria-hidden="true" className="max-w-[1440px] mx-auto space-y-4 motion-safe:animate-pulse">
        <div className="h-9 w-48 rounded-[8px] bg-sunken" />
        {shape === 'inventory' ? (
          <>
            <div className="h-12 rounded-[8px] border border-line bg-surface" />
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="aspect-square rounded-[12px] border border-line bg-surface" />
              ))}
            </div>
          </>
        ) : shape === 'detail' ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="aspect-square rounded-[12px] bg-sunken" />
            <div className="h-72 rounded-[12px] border border-line bg-surface" />
          </div>
        ) : (
          <div className={shape === 'form' || shape === 'source' ? 'max-w-2xl space-y-3' : 'space-y-3'}>
            <div className={`${shape === 'source' || shape === 'form' ? 'h-48' : 'h-24'} rounded-[12px] border border-line bg-surface`} />
            <div className={shape === 'ledger' ? 'grid gap-3 lg:grid-cols-2' : 'space-y-3'}>
              <div className="h-28 rounded-[12px] border border-line bg-surface" />
              <div className="h-28 rounded-[12px] border border-line bg-surface" />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
