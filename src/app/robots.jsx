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
        'Googlebot-Video',
        'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Applebot-Extended', 'Meta-ExternalAgent', 'Amazonbot'
      ],
      allow: '/',
      disallow: [
        '/sudo/',
        '/sudo',
        '/api/',
        '/cdn-cgi/',
        '/~subhamsarkar.dev/',
        '/api',
        '/dashboard',
        '/*?utm_'
      ],
    },
    sitemap: [
      'https://subhamsarkar.dev/sitemap.xml',
      'https://subhamsarkar.dev/rss.xml',
    ],
  }
}
