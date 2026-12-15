'use client';

let registration: Promise<ServiceWorkerRegistration | null> | null = null;

/** Registers /sw.js (PWA lifecycle only) once per page load. Safe to call repeatedly. */
export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return Promise.resolve(null);
  registration ??= navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => null);
  return registration;
}
