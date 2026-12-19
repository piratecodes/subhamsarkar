import { execSync } from 'node:child_process';

const isProd = process.env.NODE_ENV === 'production';
const ContentSecurityPolicy = `
  default-src 'self';
  script-src 'self' 'unsafe-eval' 'unsafe-inline' https://www.googletagmanager.com https://tagassistant.google.com https://www.google-analytics.com https://static.cloudflareinsights.com https://browser-update.org https://assets.apollo.io https://*.clarity.ms https://c.bing.com;
  style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://tagassistant.google.com;
  img-src 'self' blob: data: https: https://*.clarity.ms https://c.bing.com;
  font-src 'self' https://fonts.gstatic.com data:;
  connect-src 'self' https: wss: ws: https://www.google-analytics.com https://analytics.google.com https://stats.g.doubleclick.net https://cloudflareinsights.com https://*.apollo.io https://assets.apollo.io https://app.apollo.io https://*.clarity.ms https://c.bing.com;
  worker-src 'self' blob:;
  child-src 'self' blob:;
  media-src 'self' https: blob: data:;
  frame-src 'self' https://www.googletagmanager.com https://tagassistant.google.com https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com;
  object-src 'none';
  base-uri 'self';
  form-action 'self';
  frame-ancestors 'self' https://tagassistant.google.com;
  ${isProd ? 'upgrade-insecure-requests;' : ''}
`;


const securityHeaders = [
    {
        key: 'X-DNS-Prefetch-Control',
        value: 'on'
    },
    {
        key: 'Strict-Transport-Security',
        value: 'max-age=63072000; includeSubDomains; preload'
    },
    {
        key: 'X-XSS-Protection',
        value: '0'
    },
    {
        key: 'X-Frame-Options',
        value: 'SAMEORIGIN'
    },
    {
        key: 'Permissions-Policy',
        value: 'camera=(), microphone=(), geolocation=(self)'
    },
    {
        key: 'X-Content-Type-Options',
        value: 'nosniff'
    },
    {
        key: 'Referrer-Policy',
        value: 'strict-origin-when-cross-origin'
    },
    {
        key: 'Content-Security-Policy',
        value: ContentSecurityPolicy.replace(/\s{2,}/g, ' ').trim()
    }
]



/** @type {import('next').NextConfig} */
const nextConfig = {
  /* config options here */
  async headers() {
      return [
          {
              source: '/(.*)',
              headers: securityHeaders,
          },
          {
              source: '/icons/:path*',
              headers: [
                  {
                      key: 'Cache-Control',
                      value: 'public, max-age=31536000, immutable',
                  },
              ],
          },
          {
              source: '/splash/:path*',
              headers: [
                  {
                      key: 'Cache-Control',
                      value: 'public, max-age=31536000, immutable',
                  },
              ],
          },
          {
              source: '/~subhamsarkar.dev/:path*',
              headers: [
                  {
                      key: 'Cache-Control',
                      value: 'public, max-age=31536000, immutable',
                  },
              ],
          },
          {
              source: '/rss.xml',
              headers: [
                  {
                      key: 'Cache-Control',
                      value: 'public, max-age=300, s-maxage=300, stale-while-revalidate=600',
                  },
              ],
          },
          {
              source: '/sitemap.xml',
              headers: [
                  {
                      key: 'Cache-Control',
                      value: 'public, max-age=300, s-maxage=300, stale-while-revalidate=600',
                  },
              ],
          },
          {
              source: '/robots.txt',
              headers: [
                  {
                      key: 'Cache-Control',
                      value: 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
                  },
              ],
          },
          {
              source: '/llms.txt',
              headers: [
                  {
                      key: 'Cache-Control',
                      value: 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
                  },
              ],
          },
          {
              source: '/llms-full.txt',
              headers: [
                  {
                      key: 'Cache-Control',
                      value: 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
                  },
              ],
          },
      ]
  },
  async redirects() {
      return [
          {
              source: '/sitemap',
              destination: '/sitemap.xml',
              permanent: true,
          },
          {
              source: '/privacy',
              destination: '/privacy-policy',
              permanent: true,
          },
          {
              source: '/terms',
              destination: '/terms-and-conditions',
              permanent: true,
          },
      ];
  },
  reactStrictMode: true,
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'res.cloudinary.com',
        port: '',
        pathname: '/**',
      },
    ],
  },
  output: 'standalone',
  reactCompiler: true,
  productionBrowserSourceMaps: false,
  useFileSystemPublicRoutes: true,
  poweredByHeader: false,
  allowedDevOrigins: process.env.ALLOWED_DEV_ORIGINS
    ? process.env.ALLOWED_DEV_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
    : [],
  experimental: {
    optimizePackageImports: ['lucide-react', 'recharts', 'date-fns', '@headlessui/react', 'framer-motion'],
  },
  generateBuildId: async () => {
    if (process.env.BUILD_ID?.trim()) {
      return process.env.BUILD_ID.trim();
    }
    try {
      return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
        .toString()
        .trim();
    } catch {
      return `build-${Date.now()}`;
    }
  },
};

export default nextConfig;
