import { NextResponse } from 'next/server';
import { jwtVerify } from 'jose';
import { getClientIp, getClientCountry, isIpBlocked, isIpWhitelisted, HONEYPOT_PATHS, isSearchEngineBot, recordHoneypotProbe } from '@/lib/security';
import { consumeTokenBucket, isVerifiedSeoCrawler } from '@/lib/rateLimit';

if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  console.error('[Security Critical] JWT_SECRET environment variable is missing in production.');
}

const JWT_SECRET = new TextEncoder().encode(
  process.env.JWT_SECRET || (process.env.NODE_ENV !== 'production' ? 'dev_only_fallback_secret' : '')
);

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function applyRateLimitHeaders(response, bucket) {
  if (!bucket) return response;
  response.headers.set('RateLimit-Limit', String(bucket.capacity));
  response.headers.set('RateLimit-Remaining', String(bucket.remaining));
  response.headers.set('RateLimit-Reset', String(bucket.resetSeconds));
  return response;
}

function buildRateLimitResponse(bucket, isApi) {
  const headers = {
    'Retry-After': String(bucket.retryAfterSeconds),
    'RateLimit-Limit': String(bucket.capacity),
    'RateLimit-Remaining': '0',
    'RateLimit-Reset': String(bucket.resetSeconds),
    'Cache-Control': 'no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
  };

  if (isApi) {
    return NextResponse.json(
      {
        error: 'Too Many Requests',
        message: `Rate limit exceeded. Please retry after ${bucket.retryAfterSeconds} second(s).`,
        retryAfter: bucket.retryAfterSeconds,
      },
      { status: 429, headers }
    );
  }

  return new NextResponse(
    `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>429 - Too Many Requests</title><style>body{margin:0;background:#090a0f;color:#e2e8f0;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh}.box{max-width:440px;padding:32px;border-radius:20px;background:rgba(18,22,34,.9);border:1px solid rgba(149,57,24,.35);text-align:center}h1{margin:0 0 10px;font-size:20px}p{margin:0;color:#94a3b8;font-size:14px;line-height:1.5}</style></head><body><div class="box"><h1>Too Many Requests (429)</h1><p>Please slow down and retry in ${bucket.retryAfterSeconds} second(s).</p></div></body></html>`,
    { status: 429, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } }
  );
}

export async function proxy(request) {
  const { pathname, searchParams } = request.nextUrl;
  const clientIp = getClientIp(request);
  const country = getClientCountry(request);
  const userAgent = request.headers.get('user-agent') || '';
  const whitelisted = isIpWhitelisted(clientIp);

  // 1. Automated Scanner Honeypot Traps: 2-Strike Protection Policy
  const isHoneypot = HONEYPOT_PATHS.some(
    (trap) => pathname === trap || pathname.startsWith(`${trap}/`) || pathname.endsWith(trap)
  );

  if (isHoneypot) {
    if (isSearchEngineBot(request)) {
      return new NextResponse('Not Found', {
        status: 404,
        headers: { 'Content-Type': 'text/plain' }
      });
    }

    const { shouldBan } = await recordHoneypotProbe(clientIp, pathname, country, { userAgent });

    if (shouldBan) {
      return new NextResponse('Access Denied: Vulnerability scan probe detected and quarantined.', {
        status: 403,
        headers: { 'Content-Type': 'text/plain' }
      });
    }

    return new NextResponse('Not Found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain' }
    });
  }

  // 2. Sensitive API Perimeter: Block banned IPs & apply Token Bucket on /api/*
  if (pathname.startsWith('/api')) {
    if (pathname === '/api/health') {
      return NextResponse.next();
    }

    const isCronApi = pathname.startsWith('/api/cron/');
    const isPublicApi =
      pathname.startsWith('/api/media') ||
      pathname === '/api/track' ||
      pathname === '/api/push/track';

    if (!isPublicApi && !isCronApi) {
      const blockStatus = await isIpBlocked(clientIp);
      if (blockStatus.isBlocked) {
        return NextResponse.json(
          { error: 'Perimeter Access Suspended: Your IP is quarantined.' },
          {
            status: 403,
            headers: {
              'X-Content-Type-Options': 'nosniff',
              'Cache-Control': 'no-store, max-age=0'
            }
          }
        );
      }
    }

    if (!isCronApi) {
      // Allow SEO/GEO/AEO & social preview bots to read public media assets cleanly without throttling
      if (
        pathname.startsWith('/api/media') &&
        (request.method === 'GET' || request.method === 'HEAD') &&
        isSearchEngineBot(request)
      ) {
        return NextResponse.next();
      }

      const verifiedCrawler = await isVerifiedSeoCrawler(clientIp, userAgent);
      const bucket = await consumeTokenBucket({
        tier: verifiedCrawler ? 'SEO_CRAWLER' : 'PUBLIC_API',
        ip: clientIp,
        identifier: pathname,
        userAgent,
        country,
        bypass: whitelisted,
      });
      if (!bucket.allowed) {
        return buildRateLimitResponse(bucket, true);
      }
      const res = NextResponse.next();
      if (pathname.startsWith('/api/subscribers') || pathname === '/api/push/send') {
        res.headers.set('Cache-Control', 'private, no-store, max-age=0');
        res.headers.set('Pragma', 'no-cache');
        res.headers.set('X-Robots-Tag', 'noindex, nofollow');
      }
      return applyRateLimitHeaders(res, bucket);
    }

    return NextResponse.next();
  }

  // 3. Perimeter Gate: Check if client IP is blocked on /sudo routes
  if (pathname.startsWith('/sudo')) {
    const blockStatus = await isIpBlocked(clientIp);

    if (blockStatus.isBlocked) {
      const remainingMins = Math.max(1, Math.ceil((new Date(blockStatus.blockedUntil).getTime() - Date.now()) / (1000 * 60)));
      return new NextResponse(
        `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>403 - Perimeter Access Suspended</title>
  <style>
    body {
      margin: 0;
      padding: 0;
      background: #090a0f;
      color: #e2e8f0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, monospace;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
    }
    .shield-box {
      background: rgba(18, 22, 34, 0.85);
      border: 1px solid rgba(239, 68, 68, 0.3);
      box-shadow: 0 0 50px rgba(239, 68, 68, 0.15);
      border-radius: 24px;
      padding: 48px;
      max-width: 480px;
      width: 90%;
      text-align: center;
    }
    .badge {
      display: inline-block;
      background: rgba(239, 68, 68, 0.15);
      color: #ef4444;
      border: 1px solid rgba(239, 68, 68, 0.3);
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.2em;
      text-transform: uppercase;
      padding: 6px 16px;
      border-radius: 9999px;
      margin-bottom: 24px;
    }
    h1 {
      font-size: 22px;
      font-weight: 900;
      letter-spacing: 0.05em;
      margin: 0 0 12px;
      color: #ffffff;
    }
    p {
      font-size: 13px;
      line-height: 1.6;
      color: #94a3b8;
      margin: 0 0 24px;
    }
    .info-card {
      background: rgba(255, 255, 255, 0.03);
      border: 1px solid rgba(255, 255, 255, 0.06);
      border-radius: 12px;
      padding: 16px;
      text-align: left;
      font-size: 12px;
      font-family: monospace;
      margin-bottom: 24px;
    }
    .info-row {
      display: flex;
      justify-content: space-between;
      margin-bottom: 6px;
    }
    .info-row:last-child {
      margin-bottom: 0;
    }
    .info-label {
      color: #64748b;
    }
    .info-val {
      color: #f1f5f9;
      font-weight: bold;
    }
    .footer-note {
      font-size: 11px;
      color: #64748b;
    }
  </style>
</head>
<body>
  <div class="shield-box">
    <div class="badge">Shield Triggered // 403</div>
    <h1>Perimeter Access Suspended</h1>
    <p>Multiple unauthorized access attempts or suspicious network behavior detected from your IP address. Administrative access has been temporarily blocked.</p>
    <div class="info-card">
      <div class="info-row"><span class="info-label">Client IP:</span><span class="info-val">${escapeHtml(clientIp)}</span></div>
      <div class="info-row"><span class="info-label">Country:</span><span class="info-val">${escapeHtml(country || "Unknown")}</span></div>
      <div class="info-row"><span class="info-label">Reason:</span><span class="info-val">${escapeHtml(blockStatus.reason || "Excessive Failed Attempts")}</span></div>
      <div class="info-row"><span class="info-label">Cooldown:</span><span class="info-val">${remainingMins} minute(s) remaining</span></div>
    </div>
    <div class="footer-note">Contact the system administrator or check back after the cooldown period.</div>
  </div>
</body>
</html>`,
        {
          status: 403,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store, max-age=0',
            'X-Frame-Options': 'DENY',
            'X-Content-Type-Options': 'nosniff'
          }
        }
      );
    }
  }

  // If instructed to clear cookies
  if (searchParams.get('clear') === '1') {
    const response = NextResponse.redirect(new URL('/sudo/login', request.url));
    response.cookies.delete('opt_access');
    response.cookies.delete('opt_refresh');
    return response;
  }
  
  // Protect /sudo routes
  if (pathname.startsWith('/sudo')) {
    const isLoginPage = pathname === '/sudo/login' || pathname.startsWith('/sudo/reset-password');
    const token = request.cookies.get('opt_access')?.value;
    const refreshToken = request.cookies.get('opt_refresh')?.value;

    let isValidSession = false;

    // 1. Check primary short-lived access token (15 mins)
    if (token) {
      try {
        const { payload } = await jwtVerify(token, JWT_SECRET);
        if (payload?.userId && payload?.type !== 'refresh') {
          isValidSession = true;
        }
      } catch {
        isValidSession = false;
      }
    }

    // 2. Seamless Fallback: If access token is expired or missing, check long-lived refresh token (7 days)
    if (!isValidSession && refreshToken) {
      try {
        const { payload } = await jwtVerify(refreshToken, JWT_SECRET);
        if (payload?.userId && payload?.type === 'refresh') {
          isValidSession = true;
        }
      } catch {
        isValidSession = false;
      }
    }

    if (!isValidSession && !isLoginPage) {
      const loginUrl = new URL('/sudo/login', request.url);
      const response = NextResponse.redirect(loginUrl);
      // Clean up stale cookies if tokens were invalid/expired
      if (token || refreshToken) {
        response.cookies.delete('opt_access');
        response.cookies.delete('opt_refresh');
      }
      return response;
    }

    if (isValidSession && isLoginPage) {
      const dashboardUrl = new URL('/sudo', request.url);
      return NextResponse.redirect(dashboardUrl);
    }

    const sudoRes = NextResponse.next();
    sudoRes.headers.set('Cache-Control', 'private, no-store, max-age=0');
    sudoRes.headers.set('Pragma', 'no-cache');
    sudoRes.headers.set('X-Robots-Tag', 'noindex, nofollow');
    if (pathname.startsWith('/sudo/reset-password')) {
      sudoRes.headers.set('Referrer-Policy', 'no-referrer');
    }
    return sudoRes;
  }

  // 4. Public Routes: Never throttle or add DNS latency to SEO / GEO / AEO crawlers on GET/HEAD pages
  const isReadMethod = request.method === 'GET' || request.method === 'HEAD';
  const isSeoGeoAeoBot = isReadMethod && isSearchEngineBot(request);

  if (isSeoGeoAeoBot) {
    return NextResponse.next();
  }

  const pageBucket = await consumeTokenBucket({
    tier: 'PUBLIC_PAGE',
    ip: clientIp,
    identifier: pathname,
    userAgent,
    country,
    bypass: whitelisted,
  });

  if (!pageBucket.allowed) {
    return buildRateLimitResponse(pageBucket, false);
  }

  const response = NextResponse.next();
  return applyRateLimitHeaders(response, pageBucket);
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|icons/|splash/|~subhamsarkar\\.dev/|sw\\.js|manifest\\.webmanifest|robots\\.txt|sitemap\\.xml|rss\\.xml|llms\\.txt|llms-full\\.txt).*)',
  ],
};
