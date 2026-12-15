import os from 'node:os';
import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config';

describe('next dev origin allowlist', () => {
  it('allows loopback hosts so 127.0.0.1 and localhost both hydrate', () => {
    const origins = nextConfig.allowedDevOrigins ?? [];
    expect(origins).toContain('localhost');
    expect(origins).toContain('127.0.0.1');
  });

  it('allows every non-internal IPv4 address so LAN access can hydrate', () => {
    const origins = nextConfig.allowedDevOrigins ?? [];
    const lan = Object.values(os.networkInterfaces())
      .flatMap((entries) => entries ?? [])
      .filter((entry) => entry.family === 'IPv4' && !entry.internal)
      .map((entry) => entry.address);
    for (const ip of lan) {
      expect(origins).toContain(ip);
    }
  });
});
