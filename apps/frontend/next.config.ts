import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@twiggy/core', '@twiggy/backend'],
  serverExternalPackages: ['argon2', 'pg'],
  webpack: (config, { isServer }) => {
    if (isServer) {
      config.externals = [...(config.externals ?? []), 'argon2', 'pg'];
    }
    return config;
  },
};

export default nextConfig;
