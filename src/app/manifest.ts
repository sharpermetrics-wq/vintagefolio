import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'VintageFolio',
    short_name: 'VintageFolio',
    description: 'Vintage resale inventory, AI pricing research, listings, and a cash-basis ledger for your shop.',
    start_url: '/',
    display: 'standalone',
    background_color: '#F5F1E8',
    theme_color: '#1F3B2C',
    orientation: 'portrait-primary',
    shortcuts: [
      {
        name: 'Quick check',
        short_name: 'Quick check',
        description: 'Open Sourcing mode camera for a quick thrift-store check',
        url: '/source',
        icons: [
          {
            src: '/icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
        ],
      },
    ],
    icons: [
      {
        src: '/icons/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
      },
      {
        src: '/icons/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
