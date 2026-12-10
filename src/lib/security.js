import { prisma } from "@/lib/prisma";
import { sendSecurityAlertEmail, sendSecurityDigestEmail } from "@/lib/mail";

// Global in-memory cache for fast, non-blocking perimeter checks
const globalSecurity = globalThis;
if (!globalSecurity.__ipBanCache) {
  globalSecurity.__ipBanCache = new Map();
}
const ipBanCache = globalSecurity.__ipBanCache;

// Sliding window cache for tracking honeypot probe strikes (IP -> Array of timestamps)
if (!globalSecurity.__honeypotStrikeCache) {
  globalSecurity.__honeypotStrikeCache = new Map();
}
const honeypotStrikeCache = globalSecurity.__honeypotStrikeCache;

if (!globalSecurity.__securityLocks) {
  globalSecurity.__securityLocks = new Map();
}
const securityLocks = globalSecurity.__securityLocks;

const MAX_STRIKE_CACHE = 5000;
const MAX_BAN_CACHE = 5000;
const EMERGENCY_COOLDOWN_MS = 60 * 60 * 1000; // Max 1 emergency email per IP per hour

function setBoundedBan(ip, value) {
  if (ipBanCache.has(ip)) {
    ipBanCache.delete(ip);
  } else if (ipBanCache.size >= MAX_BAN_CACHE) {
    const oldest = ipBanCache.keys().next().value;
    if (oldest !== undefined) ipBanCache.delete(oldest);
  }
  ipBanCache.set(ip, value);
}

async function withSecurityLock(key, fn) {
  const previous = securityLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  securityLocks.set(key, current);
  try {
    await previous;
    return await fn();
  } finally {
    release();
    if (securityLocks.get(key) === current) {
      securityLocks.delete(key);
    }
  }
}

// Security configuration thresholds
export const SECURITY_CONFIG = {
  SOFT_LIMIT_ATTEMPTS: 5,            // 5 failed attempts
  SOFT_BLOCK_MINUTES: 15,            // 15-minute temporary cooldown
  HARD_LIMIT_ATTEMPTS: 10,           // 10 failed attempts
  HARD_BLOCK_HOURS: 24,              // 24-hour hard ban
  ATTEMPT_WINDOW_MINUTES: 15,        // Count attempts in a 15-minute sliding window
  PASSWORD_RESET_MAX_HOURLY: 3,      // Max 3 password reset requests per hour
  DUMMY_BCRYPT_HASH: "$2a$12$e8uqf91E6qH8zV4R3K0HKeOqf2H1c5K7U4l0V9Z1m8B2b7X9p0Y0G" // Constant-time salt
};

// Known vulnerability scanner, decoy Next.js/Prisma, & exploit paths
export const HONEYPOT_PATHS = [
  // CMS / Legacy probes (actively scanned in live traffic)
  "/wp-login.php",
  "/wp-admin",
  "/wp-content",
  "/wp-includes",
  "/xmlrpc.php",
  "/phpmyadmin",
  "/admin.php",
  "/phpinfo.php",
  "/server-status",
  "/cgi-bin",
  "/shell.php",
  "/cpanel",
  "/administrator",
  "/telescope",
  // Secrets, dotfiles & DB dumps
  "/.env",
  "/.env.local",
  "/.env.production",
  "/.env.staging",
  "/.git",
  "/.aws",
  "/config.json",
  "/secrets.yml",
  "/backup.sql",
  "/db_backup.zip",
  "/db/backup.sql",
  "/backups",
  // Fake Admin, Internal API & Next.js/Prisma decoys (zero overlap with /sudo)
  "/admin",
  "/dashboard",
  "/internal",
  "/api/internal",
  "/api/v1",
  "/api/v3",
  "/api/staging",
  "/api/graphql",
  "/graphql"
];

/**
 * Detects verified search engine and social preview crawlers
 * to ensure SEO indexing and preview generation are 100% exempt from quarantine.
 */
export function isSearchEngineBot(headersOrRequest) {
  let userAgent = "";
  if (headersOrRequest?.headers) {
    const headers = headersOrRequest.headers;
    userAgent = typeof headers.get === "function" ? headers.get("user-agent") : headers["user-agent"];
  } else if (typeof headersOrRequest?.get === "function") {
    userAgent = headersOrRequest.get("user-agent");
  }

  if (!userAgent || typeof userAgent !== "string") return false;
  const ua = userAgent.toLowerCase();

  const KNOWN_SEO_BOTS = [
    // Google (Search, Inspection, Ads, RSS/Feedfetcher, Gemini/GEO)
    "googlebot",
    "adsbot-google",
    "mediapartners-google",
    "apis-google",
    "feedfetcher-google",
    "google-inspectiontool",
    "googleother",
    "google-extended",
    "google-read-aloud",
    "storebot-google",
    // Microsoft / Bing / Apple / Yahoo / DuckDuckGo / Yandex / Baidu
    "bingbot",
    "adidxbot",
    "applebot",
    "duckduckbot",
    "baiduspider",
    "yandexbot",
    "slurp",
    // AI / GEO / AEO Crawlers (Claude, OpenAI/ChatGPT, Perplexity, Meta, Amazon)
    "claudebot",
    "claude-web",
    "claude-user",
    "claude-searchbot",
    "anthropic-ai",
    "gptbot",
    "oai-searchbot",
    "chatgpt-user",
    "perplexitybot",
    "perplexity-user",
    "meta-externalagent",
    "amazonbot",
    // Social / Link Preview Crawlers
    "facebot",
    "facebookexternalhit",
    "twitterbot",
    "linkedinbot",
    "pinterestbot",
    "slackbot",
    "telegrambot",
    "whatsapp"
  ];

  return KNOWN_SEO_BOTS.some((bot) => ua.includes(bot));
}

function normalizeValidIp(raw) {
  if (!raw || typeof raw !== "string") return null;
  let candidate = raw.trim().toLowerCase();
  if (candidate.startsWith("::ffff:")) {
    candidate = candidate.substring(7);
  }
  // Reject non-IP header junk, spaces, or injection chars
  if (candidate.length > 45 || !/^[0-9a-f:.]+$/.test(candidate)) {
    return null;
  }
  return candidate;
}

/**
 * Safely extracts and normalizes the client's real IP address
 */
export function getClientIp(headersOrRequest) {
  let rawCandidates = [];

  if (headersOrRequest?.headers) {
    const headers = headersOrRequest.headers;
    const cfIp = typeof headers.get === "function" ? headers.get("cf-connecting-ip") : headers["cf-connecting-ip"];
    const realIp = typeof headers.get === "function" ? headers.get("x-real-ip") : headers["x-real-ip"];
    const forwarded = typeof headers.get === "function" ? headers.get("x-forwarded-for") : headers["x-forwarded-for"];
    rawCandidates = [cfIp, realIp, forwarded ? forwarded.split(",")[0] : null, headersOrRequest.ip];
  } else if (typeof headersOrRequest?.get === "function") {
    const cfIp = headersOrRequest.get("cf-connecting-ip");
    const realIp = headersOrRequest.get("x-real-ip");
    const forwarded = headersOrRequest.get("x-forwarded-for");
    rawCandidates = [cfIp, realIp, forwarded ? forwarded.split(",")[0] : null];
  }

  let ip = null;
  for (const candidate of rawCandidates) {
    const valid = normalizeValidIp(candidate);
    if (valid) {
      ip = valid;
      break;
    }
  }

  if (!ip || ip === "::1" || ip === "0.0.0.0") {
    ip = "127.0.0.1";
  }

  return ip;
}

/**
 * Extracts country code from CDN/Proxy headers (e.g. Cloudflare cf-ipcountry)
 */
export function getClientCountry(headersOrRequest) {
  let country = null;

  if (headersOrRequest?.headers) {
    const headers = headersOrRequest.headers;
    country = typeof headers.get === "function" ? headers.get("cf-ipcountry") : headers["cf-ipcountry"];
  } else if (typeof headersOrRequest?.get === "function") {
    country = headersOrRequest.get("cf-ipcountry");
  }

  return country && country.length === 2 ? country.toUpperCase() : null;
}

/**
 * Checks if an IP is whitelisted
 */
export function isIpWhitelisted(ip) {
  const whitelistEnv = process.env.ADMIN_WHITELIST_IPS || "";
  const whitelistedIps = whitelistEnv
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  if (process.env.NODE_ENV !== "production") {
    if (ip === "127.0.0.1" || ip === "::1" || ip === "localhost") {
      return true;
    }
  }

  return whitelistedIps.includes(ip);
}

/**
 * Detects known malicious exploit payloads (SQLi, XSS, Path Traversal)
 */
export function detectMaliciousPayload(input) {
  if (!input || typeof input !== "string") return { isMalicious: false };

  const trimmed = input.trim();

  const sqliPatterns = [
    /('|"|;|--|\/\*|\*\/)/i,
    /\b(or|and)\b\s+['"\d\w]+\s*=\s*['"\d\w]+/i,
    /\bunion\b\s+\bselect\b/i,
    /\bselect\b.+\bfrom\b/i,
    /\bdrop\b\s+\btable\b/i,
    /\binsert\b\s+\binto\b/i,
    /\b(exec|execute)\s*\(|\bxp_cmdshell\b/i
  ];

  for (const pattern of sqliPatterns) {
    if (pattern.test(trimmed)) {
      return {
        isMalicious: true,
        reason: "SQL Injection probe detected in credentials"
      };
    }
  }

  if (/<script|javascript:|data:text\/html|\.\.\/|\.\.\\/i.test(trimmed)) {
    return {
      isMalicious: true,
      reason: "XSS / Path traversal payload detected in credentials"
    };
  }

  return { isMalicious: false };
}

/**
 * Contact/Lead form payload filter: blocks XSS/traversal/obvious SQL commands
 * WITHOUT rejecting legitimate English punctuation (apostrophes, quotes, semicolons).
 */
export function detectContactSpamOrXss(input) {
  if (!input || typeof input !== "string") return { isMalicious: false };

  const trimmed = input.trim();

  const severeSqliPatterns = [
    /\bunion\b\s+\bselect\b/i,
    /\bdrop\b\s+\btable\b/i,
    /\bdelete\b\s+\bfrom\b/i,
    /\binsert\b\s+\binto\b/i,
    /\bxp_cmdshell\b/i,
  ];

  for (const pattern of severeSqliPatterns) {
    if (pattern.test(trimmed)) {
      return {
        isMalicious: true,
        reason: "SQL command pattern detected",
      };
    }
  }

  if (/<script\b|javascript:|data:text\/html|\bon\w+\s*=\s*["']|\.\.\/|\.\.\\/i.test(trimmed)) {
    return {
      isMalicious: true,
      reason: "XSS / script payload detected",
    };
  }

  return { isMalicious: false };
}

/**
 * Checks whether an IP is currently blocked (in-memory cache first, then MySQL)
 */
export async function isIpBlocked(ip) {
  if (!ip || isIpWhitelisted(ip)) {
    return { isBlocked: false };
  }

  const now = Date.now();

  // 1. In-memory cache check
  if (ipBanCache.has(ip)) {
    const cached = ipBanCache.get(ip);
    if (new Date(cached.blockedUntil).getTime() > now) {
      return {
        isBlocked: true,
        reason: cached.reason,
        blockedUntil: cached.blockedUntil,
        country: cached.country
      };
    } else {
      ipBanCache.delete(ip);
    }
  }

  // 2. MySQL fallback query
  try {
    if (prisma.blockedIp) {
      const blockRecord = await prisma.blockedIp.findUnique({
        where: { ipAddress: ip }
      });

      if (blockRecord) {
        if (new Date(blockRecord.blockedUntil).getTime() > now) {
          setBoundedBan(ip, {
            reason: blockRecord.reason,
            blockedUntil: blockRecord.blockedUntil,
            country: blockRecord.country
          });

          return {
            isBlocked: true,
            reason: blockRecord.reason,
            blockedUntil: blockRecord.blockedUntil,
            country: blockRecord.country
          };
        } else {
          await prisma.blockedIp.delete({
            where: { ipAddress: ip }
          }).catch(() => {});
        }
      }
    }
  } catch (error) {
    console.error("[Security] Error checking blocked IP status:", error);
  }

  return { isBlocked: false };
}

async function canSendEmergencyAlert(ip) {
  const now = Date.now();
  try {
    if (!prisma.securityDigestState) return true;
    const state = await prisma.securityDigestState.upsert({
      where: { id: 1 },
      update: {},
      create: { id: 1, emergencyAlertMap: {} },
    });
    const rawMap =
      state.emergencyAlertMap && typeof state.emergencyAlertMap === "object"
        ? state.emergencyAlertMap
        : {};
    const lastSent = Number(rawMap[ip] || 0);
    if (now - lastSent < EMERGENCY_COOLDOWN_MS) {
      return false;
    }

    // Prune stale emergency cooldown entries older than 24h
    const cleanedMap = {};
    for (const [k, ts] of Object.entries(rawMap)) {
      if (now - Number(ts) < 24 * 60 * 60 * 1000) {
        cleanedMap[k] = ts;
      }
    }
    cleanedMap[ip] = now;

    await prisma.securityDigestState.update({
      where: { id: 1 },
      data: { emergencyAlertMap: cleanedMap },
    });
    return true;
  } catch {
    return true;
  }
}

/**
 * Programmatically block an IP address and dispatch emergency security alerts (or queue for 24h digest)
 */
export async function blockIp(ip, reason, durationHours = 24, country = null, metadata = {}) {
  if (!ip || isIpWhitelisted(ip)) return;

  const blockedUntil = new Date(Date.now() + durationHours * 60 * 60 * 1000);
  const alertMode = metadata.alertMode || "EMERGENCY"; // "EMERGENCY" | "DIGEST" | "NONE"

  setBoundedBan(ip, { reason, blockedUntil, country });

  try {
    if (prisma.blockedIp) {
      await prisma.blockedIp.upsert({
        where: { ipAddress: ip },
        update: {
          reason,
          blockedUntil,
          country: country || undefined,
          attemptCount: { increment: 1 }
        },
        create: {
          ipAddress: ip,
          reason,
          country,
          blockedUntil,
          attemptCount: 1
        }
      });
    }

    console.warn(`[Security Alert] IP ${ip} blocked until ${blockedUntil.toISOString()}. Reason: ${reason}`);

    // Only dispatch instant email for real emergencies (SQLi, XSS, brute-force hard ban),
    // deduplicated with a 1-hour per-IP cooldown. Honeypots are batched into the 24h digest.
    if (alertMode === "EMERGENCY" && durationHours >= 24) {
      const allowedToEmail = await canSendEmergencyAlert(ip);
      if (allowedToEmail) {
        sendSecurityAlertEmail({
          ip,
          reason,
          country,
          identifier: metadata.identifier || null,
          userAgent: metadata.userAgent || null,
          duration: `${durationHours} Hours`
        }).catch(console.error);
      }
    }
  } catch (error) {
    console.error("[Security] Failed to persist IP block in database:", error);
  }
}

/**
 * Evaluates honeypot probe frequency for an IP using a serialized 2-strike sliding window.
 * Honeypot quarantines batch into the 24-hour digest email instead of firing instant alerts.
 */
export async function recordHoneypotProbe(ip, path, country = null, metadata = {}) {
  if (!ip || isIpWhitelisted(ip)) {
    return { shouldBan: false, strikes: 0 };
  }

  return withSecurityLock(`honeypot:${ip}`, async () => {
    const now = Date.now();
    const STRIKE_WINDOW_MS = 5 * 60 * 1000;
    const STRIKE_THRESHOLD = 2;

    if (honeypotStrikeCache.size >= MAX_STRIKE_CACHE && !honeypotStrikeCache.has(ip)) {
      const oldestKey = honeypotStrikeCache.keys().next().value;
      if (oldestKey !== undefined) honeypotStrikeCache.delete(oldestKey);
    }

    const existing = honeypotStrikeCache.get(ip) || [];
    const recentStrikes = existing.filter((ts) => (now - ts) < STRIKE_WINDOW_MS);
    recentStrikes.push(now);
    honeypotStrikeCache.set(ip, recentStrikes);

    const strikeCount = recentStrikes.length;
    const isThresholdMet = strikeCount >= STRIKE_THRESHOLD;

    try {
      if (prisma.loginAttempt) {
        await prisma.loginAttempt.create({
          data: {
            ipAddress: ip,
            identifier: path,
            userAgent: metadata.userAgent || null,
            country,
            type: isThresholdMet ? "HONEYPOT_TRAP" : "HONEYPOT_WARNING",
            reason: isThresholdMet
              ? `Automated Scanner Repeated Probing: ${path} (Strike ${strikeCount}/${STRIKE_THRESHOLD})`
              : `Suspicious Probe Warning: ${path} (Strike 1/${STRIKE_THRESHOLD} - 404 Served)`,
            success: false
          }
        });
      }
    } catch (err) {
      console.error("[Security] Failed to log honeypot probe:", err);
    }

    if (isThresholdMet) {
      await blockIp(
        ip,
        `Automated Scanner Trap Triggered: ${path} (${strikeCount} strikes in 5m)`,
        24,
        country,
        { identifier: path, userAgent: metadata.userAgent, alertMode: "DIGEST" }
      );
      honeypotStrikeCache.delete(ip);
      return { shouldBan: true, strikes: strikeCount };
    }

    return { shouldBan: false, strikes: strikeCount };
  });
}

/**
 * Unbans an IP address from both cache and database
 */
export async function unbanIp(ip) {
  if (!ip) return false;

  ipBanCache.delete(ip);

  try {
    if (prisma.blockedIp) {
      await prisma.blockedIp.deleteMany({
        where: { ipAddress: ip }
      });
    }
    return true;
  } catch (error) {
    console.error("[Security] Failed to unban IP in database:", error);
    return false;
  }
}

/**
 * Records a login attempt and checks rate-limiting thresholds
 */
export async function handleFailedLoginAttempt(ip, identifier, userAgent, reason = "INVALID_CREDENTIALS", country = null) {
  if (!ip) return { isBlocked: false };

  const cleanIdentifier = String(identifier || "unknown").trim().toLowerCase().slice(0, 190);

  return withSecurityLock(`login:${ip}`, async () => {
    const now = new Date();
    const windowStart = new Date(now.getTime() - SECURITY_CONFIG.ATTEMPT_WINDOW_MINUTES * 60 * 1000);

    try {
      const recentFailures = await prisma.$transaction(async (tx) => {
        if (tx.loginAttempt) {
          await tx.loginAttempt.create({
            data: {
              ipAddress: ip,
              identifier: cleanIdentifier,
              userAgent: userAgent || null,
              country,
              success: false,
              reason,
              type: "LOGIN"
            }
          });

          return tx.loginAttempt.count({
            where: {
              ipAddress: ip,
              type: "LOGIN",
              success: false,
              createdAt: { gte: windowStart }
            }
          });
        }
        return 1;
      });

      if (isIpWhitelisted(ip)) {
        return { isBlocked: false };
      }

      if (recentFailures >= SECURITY_CONFIG.HARD_LIMIT_ATTEMPTS) {
        const banReason = `Exceeded ${SECURITY_CONFIG.HARD_LIMIT_ATTEMPTS} failed attempts within ${SECURITY_CONFIG.ATTEMPT_WINDOW_MINUTES} minutes`;
        await blockIp(ip, banReason, SECURITY_CONFIG.HARD_BLOCK_HOURS, country, { identifier: cleanIdentifier, userAgent, alertMode: "EMERGENCY" });
        return {
          isBlocked: true,
          tier: "HARD",
          duration: "24 hours",
          reason: banReason
        };
      } else if (recentFailures >= SECURITY_CONFIG.SOFT_LIMIT_ATTEMPTS) {
        const cooldownReason = `Exceeded ${SECURITY_CONFIG.SOFT_LIMIT_ATTEMPTS} failed attempts. Cooldown activated.`;
        await blockIp(ip, cooldownReason, SECURITY_CONFIG.SOFT_BLOCK_MINUTES / 60, country, { identifier: cleanIdentifier, userAgent, alertMode: "NONE" });
        return {
          isBlocked: true,
          tier: "SOFT",
          duration: "15 minutes",
          reason: cooldownReason
        };
      }

      return {
        isBlocked: false,
        attemptsRemaining: Math.max(0, SECURITY_CONFIG.SOFT_LIMIT_ATTEMPTS - recentFailures)
      };
    } catch (error) {
      console.error("[Security] Error evaluating login attempt:", error);
      return { isBlocked: false };
    }
  });
}

/**
 * Records a successful login and clears soft failures
 */
export async function recordSuccessfulLogin(ip, identifier, userAgent, country = null) {
  const cleanIdentifier = String(identifier || "unknown").trim().toLowerCase().slice(0, 190);
  try {
    if (prisma.loginAttempt) {
      await prisma.loginAttempt.create({
        data: {
          ipAddress: ip,
          identifier: cleanIdentifier,
          userAgent: userAgent || null,
          country,
          success: true,
          reason: "AUTHENTICATED",
          type: "LOGIN"
        }
      });
    }

    ipBanCache.delete(ip);
    if (prisma.blockedIp) {
      await prisma.blockedIp.deleteMany({
        where: { ipAddress: ip }
      }).catch(() => {});
    }
  } catch (error) {
    console.error("[Security] Error recording successful login:", error);
  }
}

/**
 * Checks rate limits for password reset requests
 */
export async function checkPasswordResetRateLimit(ip, identifier, country = null) {
  if (isIpWhitelisted(ip)) return { allowed: true };

  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

  try {
    if (prisma.loginAttempt) {
      const ipAttempts = await prisma.loginAttempt.count({
        where: {
          ipAddress: ip,
          type: "PASSWORD_RESET",
          createdAt: { gte: oneHourAgo }
        }
      });

      if (ipAttempts >= SECURITY_CONFIG.PASSWORD_RESET_MAX_HOURLY) {
        return {
          allowed: false,
          error: "Too many password reset requests from this IP. Please wait 1 hour before trying again."
        };
      }

      const cleanIdentifier = identifier ? String(identifier).trim().toLowerCase().slice(0, 190) : "";

      if (cleanIdentifier) {
        const identifierAttempts = await prisma.loginAttempt.count({
          where: {
            identifier: cleanIdentifier,
            type: "PASSWORD_RESET",
            createdAt: { gte: oneHourAgo }
          }
        });

        if (identifierAttempts >= SECURITY_CONFIG.PASSWORD_RESET_MAX_HOURLY) {
          return {
            allowed: false,
            error: "Too many password reset requests for this account. Please wait 1 hour before trying again."
          };
        }
      }

      await prisma.loginAttempt.create({
        data: {
          ipAddress: ip,
          identifier: cleanIdentifier || "unknown",
          country,
          success: true,
          reason: "RESET_REQUESTED",
          type: "PASSWORD_RESET"
        }
      });
    }

    return { allowed: true };
  } catch (error) {
    console.error("[Security] Error checking password reset rate limit:", error);
    return { allowed: true };
  }
}

/**
 * Account-level distributed attack check (detects multi-IP brute force / spraying against a single handle).
 * Returns progressive backoff delay and dispatches a deduplicated 1h emergency alert when under attack.
 */
export async function checkAccountLockout(identifier, latestIp = null, metadata = {}) {
  if (!identifier) return { isUnderAttack: false, failures: 0, distinctIps: 0, delayMs: 0 };

  const cleanIdentifier = String(identifier).trim().toLowerCase().slice(0, 190);
  const windowStart = new Date(Date.now() - SECURITY_CONFIG.ATTEMPT_WINDOW_MINUTES * 60 * 1000);

  try {
    if (prisma.loginAttempt) {
      const recentRows = await prisma.loginAttempt.findMany({
        where: {
          identifier: cleanIdentifier,
          type: "LOGIN",
          success: false,
          createdAt: { gte: windowStart }
        },
        select: { ipAddress: true },
        take: 100,
      });

      const failures = recentRows.length;
      const distinctIps = new Set(recentRows.map((r) => r.ipAddress)).size;

      if (failures >= 10) {
        const delayMs = Math.min(4000, 1500 + (failures - 10) * 250);
        const alertKey = `acct:${cleanIdentifier}`;
        const canAlert = await canSendEmergencyAlert(alertKey);
        if (canAlert) {
          sendSecurityAlertEmail({
            ip: latestIp || "Distributed Proxies",
            reason: `Distributed Brute-Force / Password Spraying detected (${failures} failed attempts across ${distinctIps} IP(s) in 15m)`,
            country: metadata.country || null,
            identifier: cleanIdentifier,
            userAgent: metadata.userAgent || null,
            duration: "Active Throttling (AUTH_ACCOUNT + AUTH_GLOBAL)",
          }).catch(console.error);
        }

        return {
          isUnderAttack: true,
          failures,
          distinctIps,
          delayMs,
          message: "Account security lock: Multiple unauthorized attempts detected. Progressive delay active."
        };
      }
    }
  } catch (error) {
    console.error("[Security] Error checking account lockout:", error);
  }

  return { isUnderAttack: false, failures: 0, distinctIps: 0, delayMs: 0 };
}

/**
 * Maintenance: Purges expired IP bans and old login attempts (> daysToKeep)
 */
export async function purgeOldSecurityData(daysToKeep = 30) {
  const cutoffDate = new Date(Date.now() - daysToKeep * 24 * 60 * 60 * 1000);
  const now = new Date();

  try {
    let deletedAttempts = 0;
    let deletedBans = 0;

    if (prisma.loginAttempt) {
      const attemptsResult = await prisma.loginAttempt.deleteMany({
        where: { createdAt: { lt: cutoffDate } }
      });
      deletedAttempts = attemptsResult.count;
    }

    if (prisma.blockedIp) {
      const bansResult = await prisma.blockedIp.deleteMany({
        where: { blockedUntil: { lt: now } }
      });
      deletedBans = bansResult.count;
    }

    if (prisma.rateLimitBucket) {
      await prisma.rateLimitBucket.deleteMany({
        where: { updatedAt: { lt: cutoffDate } }
      }).catch(() => {});
    }

    return {
      success: true,
      deletedAttempts,
      deletedBans,
      message: `Cleaned up ${deletedAttempts} old audit log(s) and ${deletedBans} expired ban record(s).`
    };
  } catch (error) {
    console.error("[Security] Failed to purge old security data:", error);
    return { success: false, error: "Failed to purge security logs." };
  }
}

/**
 * Runs the 24-hour honeypot & firewall digest report.
 * Sends a single summary email if at least 24 hours have passed (or force=true) and >=1 event occurred.
 */
export async function runSecurityDigest({ force = false } = {}) {
  return withSecurityLock("security-digest", async () => {
    const now = new Date();
    const state = await prisma.securityDigestState.upsert({
      where: { id: 1 },
      update: {},
      create: { id: 1, emergencyAlertMap: {} },
    });

    const hoursSinceLast = state.lastDigestAt
      ? (now.getTime() - new Date(state.lastDigestAt).getTime()) / (1000 * 60 * 60)
      : 24;

    if (!force && state.lastDigestAt && hoursSinceLast < 24) {
      return {
        sent: false,
        skipped: true,
        reason: "24h window not yet elapsed",
        hoursRemaining: Number((24 - hoursSinceLast).toFixed(2)),
      };
    }

    const windowStart = state.lastDigestAt && !force
      ? new Date(state.lastDigestAt)
      : new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const [honeypotLogs, rateLimitCount, recentBans] = await Promise.all([
      prisma.loginAttempt.findMany({
        where: {
          type: { in: ["HONEYPOT_WARNING", "HONEYPOT_TRAP"] },
          createdAt: { gte: windowStart },
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.loginAttempt.count({
        where: {
          type: "RATE_LIMIT_429",
          createdAt: { gte: windowStart },
        },
      }),
      prisma.blockedIp.findMany({
        where: { updatedAt: { gte: windowStart } },
        orderBy: { updatedAt: "desc" },
        take: 25,
      }),
    ]);

    const totalHoneypotProbes = honeypotLogs.length;
    const totalQuarantines = recentBans.length;

    if (totalHoneypotProbes === 0 && totalQuarantines === 0 && rateLimitCount === 0 && !force) {
      await prisma.securityDigestState.update({
        where: { id: 1 },
        data: { lastDigestAt: now },
      });
      return { sent: false, skipped: true, reason: "Zero security events in window" };
    }

    const uniqueIpSet = new Set([
      ...honeypotLogs.map((l) => l.ipAddress),
      ...recentBans.map((b) => b.ipAddress),
    ]);

    const pathCounts = new Map();
    const countryCounts = new Map();
    for (const log of honeypotLogs) {
      if (log.identifier) {
        pathCounts.set(log.identifier, (pathCounts.get(log.identifier) || 0) + 1);
      }
      if (log.country) {
        countryCounts.set(log.country, (countryCounts.get(log.country) || 0) + 1);
      }
    }

    const topPaths = [...pathCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([path, count]) => ({ path, count }));

    const topCountries = [...countryCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([country, count]) => ({ country, count }));

    await sendSecurityDigestEmail({
      windowHours: 24,
      totalHoneypotProbes,
      totalQuarantines,
      totalRateLimit429: rateLimitCount,
      uniqueIps: uniqueIpSet.size,
      topPaths,
      topCountries,
      recentBans,
    });

    await prisma.securityDigestState.update({
      where: { id: 1 },
      data: { lastDigestAt: now },
    });

    return {
      sent: true,
      totalHoneypotProbes,
      totalQuarantines,
      totalRateLimit429: rateLimitCount,
      uniqueIps: uniqueIpSet.size,
    };
  });
}
