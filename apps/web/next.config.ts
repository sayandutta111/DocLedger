import type { NextConfig } from 'next';

const apiUrl = process.env.API_URL || 'http://127.0.0.1:4000';

const nextConfig: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR || '.next',
  experimental: {
    middlewareClientMaxBodySize: '50mb',
    proxyTimeout: 120_000,
  },
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${apiUrl}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
