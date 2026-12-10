export default function robots() {
  return {
    rules: {
      userAgent: [
        '*', 
        'Applebot', 
        'Bingbot', 
        'Googlebot', 
        'GPTBot', 
        'Google-Extended', 
        'Claude-Web', 
        'PerplexityBot', 
        'CCBot', 
        'Mediapartners-Google', 
        'AdsBot-Google', 
        'Googlebot-Image', 
        'Googlebot-News', 
        'Googlebot-Video'
      ],
      allow: '/',
      disallow: [
        '/sudo/',
        '/sudo',
        '/api/',
        '/cdn-cgi/',
        '/~subhamsarkar.dev/',
        '/api/internal/prisma-studio',
        '/api/internal/config-export',
        '/dashboard/analytics/raw',
      ],
    },
    sitemap: [
      'https://subhamsarkar.dev/sitemap.xml',
      'https://subhamsarkar.dev/rss.xml',
    ],
  }
}
