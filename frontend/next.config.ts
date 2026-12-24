import type { NextConfig } from 'next';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:4000';

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      { source: '/api/:path*', destination: `${BACKEND_URL}/api/:path*` },
      { source: '/mcp', destination: `${BACKEND_URL}/mcp` },
      { source: '/health', destination: `${BACKEND_URL}/health` },
    ];
  },
};

export default nextConfig;
