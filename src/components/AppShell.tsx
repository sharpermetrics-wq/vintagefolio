'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import {
  Package,
  Plus,
  BookOpen,
  Settings,
  MoreHorizontal,
  LogOut,
  X,
  Compass,
  Tag,
  Archive,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { HangTag } from './HangTag';
import { writeInventoryReturn } from '@/lib/inventory-return';
import { registerServiceWorker } from '@/lib/sw-register';

interface AppShellProps {
  children: React.ReactNode;
  userEmail?: string | null;
  /** Workspace (shop) name shown under the VintageFolio wordmark. */
  workspaceName?: string | null;
  initialStagedCount?: number;
}

export function AppShell({
  children,
  userEmail,
  workspaceName,
  initialStagedCount = 0,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [moreOpen, setMoreOpen] = useState(false);
  const [fetchedStagedCount, setFetchedStagedCount] = useState<number | null>(null);
  const gPressedAt = useRef<number>(0);

  const stagedCount = fetchedStagedCount ?? initialStagedCount;

  useEffect(() => {
    // PWA service worker; registerServiceWorker() is idempotent per page load.
    void registerServiceWorker();
  }, []);

  useEffect(() => {
    if (pathname !== '/' && pathname !== '/sold' && !pathname.startsWith('/item/')) {
      writeInventoryReturn(null);
    }
  }, [pathname]);

  useEffect(() => {
    const onCountChanged = (event: Event) => {
      const custom = event as CustomEvent<{ count: number }>;
      if (typeof custom.detail?.count === 'number') {
        setFetchedStagedCount(custom.detail.count);
      }
    };
    window.addEventListener('vintagefolio:staged-count-changed', onCountChanged);

    let cancelled = false;
    if (isSupabaseConfigured()) {
      fetch('/api/staging/count')
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!cancelled && data && typeof data.count === 'number') {
            setFetchedStagedCount(data.count);
          }
        })
        .catch(() => {
          // Non-fatal badge fetch failure
        });
    }

    return () => {
      cancelled = true;
      window.removeEventListener('vintagefolio:staged-count-changed', onCountChanged);
    };
  }, [pathname]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const now = Date.now();
      if (e.key.toLowerCase() === 'g' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        gPressedAt.current = now;
        return;
      }

      if (now - gPressedAt.current < 1000) {
        const key = e.key.toLowerCase();
        if (key === 'i') {
          e.preventDefault();
          router.push('/');
        } else if (key === 's') {
          e.preventDefault();
          router.push('/source');
        } else if (key === 'l') {
          e.preventDefault();
          router.push('/listings');
        } else if (key === 'r') {
          e.preventDefault();
          router.push('/ledger');
        }
        gPressedAt.current = 0;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [router]);

  const handleSignOut = async () => {
    if (isSupabaseConfigured()) {
      const supabase = createClient();
      await supabase.auth.signOut();
    }
    router.push('/login');
    router.refresh();
  };

  const navItems = [
    { href: '/', label: 'Inventory', shortcut: 'G I', icon: Package, active: pathname === '/' || pathname.startsWith('/item/') },
    { href: '/sold', label: 'Sold Vault', shortcut: '', icon: Archive, active: pathname === '/sold' },
    { href: '/source', label: 'Sourcing', shortcut: 'G S', icon: Compass, active: pathname.startsWith('/source') },
    { href: '/listings', label: 'Listings', shortcut: 'G L', icon: Tag, active: pathname.startsWith('/listings') },
    { href: '/ledger', label: 'Ledger', shortcut: 'G R', icon: BookOpen, active: pathname.startsWith('/ledger') },
    { href: '/settings', label: 'Settings', shortcut: '', icon: Settings, active: pathname.startsWith('/settings') },
  ];

  return (
    <div className="min-h-screen bg-paper text-ink lg:grid lg:grid-cols-[240px_minmax(0,1fr)]">
      {/* Desktop Left Rail */}
      <aside className="hidden lg:flex lg:flex-col lg:sticky lg:top-0 lg:h-screen lg:border-r lg:border-line lg:bg-surface lg:px-4 lg:py-5">
        <div className="mb-6 px-2">
          <Link href="/" className="inline-flex items-center gap-2.5 group">
            <HangTag code="VF" />
            <span className="flex flex-col leading-tight min-w-0">
              <span className="font-display text-[18px] font-medium text-ink">VintageFolio</span>
              {workspaceName && (
                <span className="text-[12px] text-ink-3 truncate max-w-[150px]" title={workspaceName}>
                  {workspaceName}
                </span>
              )}
            </span>
          </Link>
        </div>

        <Link
          href="/add"
          className="mb-5 min-h-[44px] rounded-[8px] bg-forest hover:bg-forest-2 text-white font-medium text-[15px] px-3.5 flex items-center justify-center gap-2 transition-colors duration-150"
        >
          <Plus className="size-4" strokeWidth={2} />
          <span>Add item</span>
          {stagedCount > 0 && (
            <span
              aria-label={`${stagedCount} unsorted photos`}
              className="ml-auto rounded-full bg-brass text-white px-2 py-0.5 text-[11px] font-semibold tabular-nums leading-none"
            >
              {stagedCount}
            </span>
          )}
        </Link>

        <nav aria-label="Primary" className="space-y-1 flex-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'min-h-[42px] rounded-[8px] px-3 flex items-center gap-3 text-[15px] font-medium transition-colors duration-150',
                  item.active
                    ? 'bg-forest-tint text-forest'
                    : 'text-ink-2 hover:bg-sunken/70 hover:text-ink'
                )}
              >
                <Icon className="size-[18px] shrink-0" strokeWidth={1.75} />
                <span className="flex-1">{item.label}</span>
                {item.shortcut && (
                  <kbd className="font-mono text-[11px] text-ink-3">{item.shortcut}</kbd>
                )}
              </Link>
            );
          })}
        </nav>

        <div className="pt-4 border-t border-line space-y-2">
          {userEmail && (
            <div className="px-2 text-[12px] text-ink-3 truncate" title={userEmail}>
              {userEmail}
            </div>
          )}
          <div className="px-2 text-[12px] text-ink-2 font-medium">
            Private workspace{workspaceName ? ` · ${workspaceName}` : ''}
          </div>
          {userEmail && (
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full min-h-[38px] rounded-[8px] px-2 flex items-center gap-2 text-[14px] text-ink-2 hover:bg-sunken hover:text-ink transition-colors duration-150 cursor-pointer"
            >
              <LogOut className="size-4" strokeWidth={1.75} />
              Sign out
            </button>
          )}
        </div>
      </aside>

      {/* Main Content */}
      <div className="min-w-0 pb-[calc(76px+env(safe-area-inset-bottom))] lg:pb-10">
        <div className="mx-auto max-w-[1200px] px-4 lg:px-8">{children}</div>
      </div>

      {/* Mobile Bottom Nav */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-surface/95 backdrop-blur border-t border-line pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5 h-[60px] items-center px-1">
          <Link
            href="/"
            className={cn(
              'flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[11px] font-medium',
              pathname === '/' || pathname.startsWith('/item/')
                ? 'text-forest font-semibold'
                : 'text-ink-3'
            )}
          >
            <Package className="size-5" strokeWidth={1.75} />
            <span>Inventory</span>
          </Link>

          <Link
            href="/source"
            className={cn(
              'flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[11px] font-medium',
              pathname.startsWith('/source') ? 'text-forest font-semibold' : 'text-ink-3'
            )}
          >
            <Compass className="size-5" strokeWidth={1.75} />
            <span>Source</span>
          </Link>

          <Link
            href="/add"
            className={cn(
              'relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[11px] font-medium',
              pathname.startsWith('/add') ? 'text-forest font-semibold' : 'text-ink-3'
            )}
          >
            <span className="relative size-7 rounded-full bg-forest text-white flex items-center justify-center">
              <Plus className="size-4" strokeWidth={2} />
              {stagedCount > 0 && (
                <span
                  aria-label={`${stagedCount} unsorted photos`}
                  className="absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-full bg-brass text-white text-[10px] font-semibold tabular-nums flex items-center justify-center leading-none border border-surface"
                >
                  {stagedCount > 99 ? '99+' : stagedCount}
                </span>
              )}
            </span>
            <span>Add</span>
          </Link>

          <Link
            href="/ledger"
            className={cn(
              'flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[11px] font-medium',
              pathname.startsWith('/ledger') ? 'text-forest font-semibold' : 'text-ink-3'
            )}
          >
            <BookOpen className="size-5" strokeWidth={1.75} />
            <span>Ledger</span>
          </Link>

          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            className="flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[11px] font-medium text-ink-3 cursor-pointer"
          >
            <MoreHorizontal className="size-5" strokeWidth={1.75} />
            <span>More</span>
          </button>
        </div>
      </nav>

      {/* Mobile More Sheet */}
      {moreOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-ink/40 flex items-end"
          role="dialog"
          aria-modal="true"
          aria-label="More options"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="w-full rounded-t-[20px] bg-surface p-5 pb-[calc(20px+env(safe-area-inset-bottom))] shadow-e3 space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 border-b border-line">
              <span className="font-display text-[18px] font-medium">VintageFolio</span>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Close menu"
                className="size-11 -m-0.5 rounded-[8px] flex items-center justify-center text-ink-2 hover:bg-sunken active:bg-sunken active:opacity-70"
              >
                <X className="size-5" />
              </button>
            </div>

            <Link
              href="/sold"
              onClick={() => setMoreOpen(false)}
              className="min-h-[48px] px-3 rounded-[8px] flex items-center gap-3 text-[16px] text-ink hover:bg-sunken"
            >
              <Archive className="size-5 text-ink-2" strokeWidth={1.75} />
              Sold Vault
            </Link>

            <Link
              href="/listings"
              onClick={() => setMoreOpen(false)}
              className="min-h-[48px] px-3 rounded-[8px] flex items-center gap-3 text-[16px] text-ink hover:bg-sunken"
            >
              <Tag className="size-5 text-ink-2" strokeWidth={1.75} />
              Listings queue
            </Link>

            <Link
              href="/settings"
              onClick={() => setMoreOpen(false)}
              className="min-h-[48px] px-3 rounded-[8px] flex items-center gap-3 text-[16px] text-ink hover:bg-sunken"
            >
              <Settings className="size-5 text-ink-2" strokeWidth={1.75} />
              Settings &amp; Exports
            </Link>

            {userEmail && (
              <>
                <div className="px-3 py-1 text-[13px] text-ink-3">{userEmail}</div>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="w-full min-h-[48px] px-3 rounded-[8px] flex items-center gap-3 text-[16px] text-crit hover:bg-crit-tint/40 cursor-pointer"
                >
                  <LogOut className="size-5" strokeWidth={1.75} />
                  Sign out
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
