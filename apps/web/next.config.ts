import type { NextConfig } from 'next';

const isVercel = process.env.VERCEL === '1' || process.env.NOW_BUILDER === '1';

const nextConfig: NextConfig = {
  // Standalone output is strictly for Docker / self-hosted environments.
  // Vercel manages and optimizes serverless bundling automatically.
  ...(isVercel ? {} : { output: 'standalone' }),
  images: {
    deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048, 3840],
  },
  async headers() {
    let apiOrigin = 'http://localhost:4000';
    if (process.env.NEXT_PUBLIC_API_URL) {
      try {
        apiOrigin = new URL(process.env.NEXT_PUBLIC_API_URL).origin;
      } catch {
        // Fallback
      }
    }

    let supabaseOrigin = 'https://*.supabase.co';
    let supabaseWsOrigin = 'wss://*.supabase.co';
    if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
      try {
        const parsed = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
        supabaseOrigin = parsed.origin;
        supabaseWsOrigin = parsed.origin.replace(/^http/, 'ws');
      } catch {
        // Fallback to wildcard supabase subdomain
      }
    }

    const securityHeaders = [
      {
        key: 'X-DNS-Prefetch-Control',
        value: 'on',
      },
      {
        key: 'Strict-Transport-Security',
        value: 'max-age=63072000; includeSubDomains; preload',
      },
      {
        key: 'X-Frame-Options',
        value: 'DENY',
      },
      {
        key: 'X-Content-Type-Options',
        value: 'nosniff',
      },
      {
        key: 'Referrer-Policy',
        value: 'strict-origin-when-cross-origin',
      },
      {
        key: 'Permissions-Policy',
        value: 'camera=(), microphone=(), geolocation=()',
      },
      {
        key: 'Content-Security-Policy',
        value: `default-src 'self'; script-src 'self' 'unsafe-inline' https://va.vercel-scripts.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: https: blob:; font-src 'self' https://fonts.gstatic.com; connect-src 'self' ${apiOrigin} ${supabaseOrigin} ${supabaseWsOrigin} https://vitals.vercel-insights.com; media-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none';`,
      },
    ];
    return [
      {
        source: '/:path*',
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
