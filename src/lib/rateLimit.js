import dns from "node:dns/promises";
import { prisma } from "@/lib/prisma";

// Bucket Policies: Single source of truth for middleware, actions, and dashboard UI
export const BUCKET_POLICIES = {
  AUTH_LOGIN: {
    tier: "AUTH_LOGIN",
    label: "Admin Login (Per IP)",
    capacity: 5,
    refillPerSec: 5 / (15 * 60), // 1 token per 3 min
    windowDesc: "5 burst tokens/IP, refills +1 every 3m",
    persistEveryHit: true,
  },
  AUTH_ACCOUNT: {
    tier: "AUTH_ACCOUNT",
    label: "Admin Login (Per Account)",
    capacity: 10,
    refillPerSec: 10 / (15 * 60), // 1 token per 90 sec across all IPs
    windowDesc: "10 burst tokens/account, refills +1 every 90s",
    persistEveryHit: true,
  },
  AUTH_GLOBAL: {
    tier: "AUTH_GLOBAL",
    label: "Admin Login (Global)",
    capacity: 30,
    refillPerSec: 0.1, // 6 per min across all IPs & handles
    windowDesc: "30 global bursts, refills +1 every 10s",
    persistEveryHit: true,
  },
  PASSWORD_RESET: {
    tier: "PASSWORD_RESET",
    label: "Password Reset",
    capacity: 3,
    refillPerSec: 3 / (60 * 60), // 1 token per 20 min
    windowDesc: "3 burst tokens, refills +1 every 20m",
    persistEveryHit: true,
  },
  LEAD_FORM: {
    tier: "LEAD_FORM",
    label: "Contact / Lead Form",
    capacity: 3,
    refillPerSec: 3 / (15 * 60), // 1 token per 5 min
    windowDesc: "3 burst tokens, refills +1 every 5m",
    persistEveryHit: true,
  },
  PUBLIC_API: {
    tier: "PUBLIC_API",
    label: "Public API Routes",
    capacity: 30,
    refillPerSec: 0.5, // 30 per min sustained
    windowDesc: "30 burst tokens, refills +0.5/sec",
    persistEveryHit: false,
  },
  PUBLIC_PAGE: {
    tier: "PUBLIC_PAGE",
    label: "Public Web Routes",
    capacity: 120,
    refillPerSec: 5, // 300 per min sustained so multi-tab / prefetch browsing never drops
    windowDesc: "120 burst tokens, refills +5/sec",
    persistEveryHit: false,
  },
  SEO_CRAWLER: {
    tier: "SEO_CRAWLER",
    label: "Verified SEO Crawlers",
    capacity: 300,
    refillPerSec: 10, // High throughput after rDNS/fDNS verification
    windowDesc: "300 burst tokens, refills +10/sec",
    persistEveryHit: false,
  },
};

const MAX_MEMORY_BUCKETS = 5000;
const MAX_DNS_CACHE = 2000;
const DNS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const AUDIT_LOG_COOLDOWN_MS = 5 * 60 * 1000;

const g = globalThis;
if (!g.__tokenBucketStore) g.__tokenBucketStore = new Map();
if (!g.__tokenBucketLocks) g.__tokenBucketLocks = new Map();
if (!g.__crawlerDnsCache) g.__crawlerDnsCache = new Map();
if (!g.__throttleAuditCooldown) g.__throttleAuditCooldown = new Map();

const bucketStore = g.__tokenBucketStore;
const keyLocks = g.__tokenBucketLocks;
const crawlerDnsCache = g.__crawlerDnsCache;
const throttleAuditCooldown = g.__throttleAuditCooldown;

function setBounded(map, key, val, maxSize) {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, val);
}

/**
 * Per-key async mutex to eliminate TOCTOU race conditions on DB-backed buckets.
 */
async function withBucketLock(key, fn) {
  const previous = keyLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  keyLocks.set(key, current);
  try {
    await previous;
    return await fn();
  } finally {
    release();
    if (keyLocks.get(key) === current) {
      keyLocks.delete(key);
    }
  }
}

const TRUSTED_CRAWLER_SUFFIXES = [
  ".googlebot.com",
  ".google.com",
  ".search.msn.com",
  ".crawl.yahoo.net",
  ".applebot.apple.com",
  ".yandex.com",
  ".yandex.ru",
  ".yandex.net",
  ".crawl.baidu.com",
];

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error("DNS_TIMEOUT")), ms)),
  ]);
}

/**
 * Verifies legitimate search engine bots via Reverse DNS -> Forward DNS confirmation.
 * Prevents User-Agent spoofing while protecting SEO crawl budget.
 */
export async function isVerifiedSeoCrawler(ip, userAgent = "") {
  if (!ip || !userAgent || typeof userAgent !== "string") return false;
  const ua = userAgent.toLowerCase();

  const claimsSeoBot =
    ua.includes("googlebot") ||
    ua.includes("adsbot-google") ||
    ua.includes("mediapartners-google") ||
    ua.includes("feedfetcher-google") ||
    ua.includes("google-inspectiontool") ||
    ua.includes("googleother") ||
    ua.includes("bingbot") ||
    ua.includes("applebot") ||
    ua.includes("yandexbot") ||
    ua.includes("baiduspider") ||
    ua.includes("slurp");

  if (!claimsSeoBot) return false;
  if (ip === "127.0.0.1" || ip === "::1") return false;

  const now = Date.now();
  const cached = crawlerDnsCache.get(ip);
  if (cached && now - cached.checkedAt < DNS_CACHE_TTL_MS) {
    return cached.verified;
  }

  let verified = false;
  try {
    const hostnames = await withTimeout(dns.reverse(ip), 1200);
    const matchedHost = hostnames.find((h) => {
      const lower = h.toLowerCase();
      return TRUSTED_CRAWLER_SUFFIXES.some((suffix) => lower.endsWith(suffix));
    });

    if (matchedHost) {
      const forwardIps = await withTimeout(
        ip.includes(":") ? dns.resolve6(matchedHost) : dns.resolve4(matchedHost),
        1200
      );
      verified = forwardIps.some((resolvedIp) => resolvedIp.toLowerCase() === ip.toLowerCase());
    }
  } catch {
    verified = false;
  }

  setBounded(crawlerDnsCache, ip, { verified, checkedAt: now }, MAX_DNS_CACHE);
  return verified;
}

function computeRefill(prevTokens, lastRefillMs, nowMs, capacity, refillPerSec) {
  const elapsedSec = Math.max(0, (nowMs - lastRefillMs) / 1000);
  const added = elapsedSec * refillPerSec;
  const currentTokens = Math.min(capacity, prevTokens + added);
  return { currentTokens, elapsedSec, added };
}

async function persistBucketSnapshot(entry) {
  try {
    if (!prisma.rateLimitBucket) return;
    await prisma.rateLimitBucket.upsert({
      where: { bucketKey: entry.bucketKey },
      update: {
        tier: entry.tier,
        ipAddress: entry.ipAddress,
        tokens: entry.tokens,
        capacity: entry.capacity,
        refillPerSec: entry.refillPerSec,
        lastRefillAt: new Date(entry.lastRefillMs),
        consumed: entry.consumed,
        throttled: entry.throttled,
      },
      create: {
        bucketKey: entry.bucketKey,
        tier: entry.tier,
        ipAddress: entry.ipAddress,
        tokens: entry.tokens,
        capacity: entry.capacity,
        refillPerSec: entry.refillPerSec,
        lastRefillAt: new Date(entry.lastRefillMs),
        consumed: entry.consumed,
        throttled: entry.throttled,
      },
    });
  } catch (err) {
    console.error("[RateLimit] Failed to persist bucket:", err.message);
  }
}

async function recordThrottleAudit(ip, tier, identifier, userAgent, country, retryAfterSeconds) {
  const cooldownKey = `${tier}:${ip}`;
  const now = Date.now();
  const lastLogged = throttleAuditCooldown.get(cooldownKey) || 0;
  if (now - lastLogged < AUDIT_LOG_COOLDOWN_MS) return;

  setBounded(throttleAuditCooldown, cooldownKey, now, 2000);

  try {
    if (!prisma.loginAttempt) return;
    await prisma.loginAttempt.create({
      data: {
        ipAddress: ip,
        identifier: identifier || tier,
        userAgent: userAgent || null,
        country: country || null,
        type: "RATE_LIMIT_429",
        reason: `Token bucket exhausted (${tier}). Retry-After: ${retryAfterSeconds}s`,
        success: false,
      },
    });
  } catch (err) {
    console.error("[RateLimit] Failed to record 429 audit log:", err.message);
  }
}

/**
 * Consumes tokens atomically for a given tier and IP.
 * - Critical tiers (persistEveryHit=true) hydrate from DB on cold start and serialize via per-key lock.
 * - High-traffic tiers run synchronously in memory and flush snapshots periodically or on 429 throttle.
 */
export async function consumeTokenBucket({
  tier = "PUBLIC_PAGE",
  ip = "127.0.0.1",
  subjectKey = null,
  cost = 1,
  identifier = null,
  userAgent = null,
  country = null,
  bypass = false,
} = {}) {
  const policy = BUCKET_POLICIES[tier] || BUCKET_POLICIES.PUBLIC_PAGE;
  const normalizedIp = (ip || "127.0.0.1").trim().toLowerCase();
  const keyTarget = String(subjectKey || normalizedIp).trim().toLowerCase().slice(0, 120) || normalizedIp;
  const bucketKey = `${policy.tier}:${keyTarget}`;
  const nowMs = Date.now();

  if (bypass) {
    return {
      allowed: true,
      bypassed: true,
      bucketKey,
      tier: policy.tier,
      capacity: policy.capacity,
      remaining: policy.capacity,
      retryAfterSeconds: 0,
      resetSeconds: 0,
      utilizationPct: 0,
    };
  }

  return withBucketLock(bucketKey, async () => {
    let entry = bucketStore.get(bucketKey);

    // Cold-start hydration for persistent critical buckets (AUTH_LOGIN, PASSWORD_RESET, LEAD_FORM)
    if (!entry && policy.persistEveryHit && prisma.rateLimitBucket) {
      try {
        const dbRow = await prisma.rateLimitBucket.findUnique({ where: { bucketKey } });
        if (dbRow) {
          entry = {
            bucketKey,
            tier: policy.tier,
            ipAddress: keyTarget,
            tokens: dbRow.tokens,
            capacity: policy.capacity,
            refillPerSec: policy.refillPerSec,
            lastRefillMs: new Date(dbRow.lastRefillAt).getTime(),
            consumed: dbRow.consumed,
            throttled: dbRow.throttled,
            hitsSinceSync: 0,
          };
        }
      } catch {
        // Fail open to memory initialization
      }
    }

    if (!entry) {
      entry = {
        bucketKey,
        tier: policy.tier,
        ipAddress: keyTarget,
        tokens: policy.capacity,
        capacity: policy.capacity,
        refillPerSec: policy.refillPerSec,
        lastRefillMs: nowMs,
        consumed: 0,
        throttled: 0,
        hitsSinceSync: 0,
      };
    }

    const { currentTokens } = computeRefill(
      entry.tokens,
      entry.lastRefillMs,
      nowMs,
      policy.capacity,
      policy.refillPerSec
    );

    let allowed = false;
    let remainingTokens = currentTokens;
    let retryAfterSeconds = 0;

    if (currentTokens >= cost) {
      allowed = true;
      remainingTokens = Math.max(0, currentTokens - cost);
      entry.tokens = remainingTokens;
      entry.lastRefillMs = nowMs;
      entry.consumed += 1;
    } else {
      allowed = false;
      entry.tokens = currentTokens;
      entry.lastRefillMs = nowMs;
      entry.throttled += 1;
      const deficit = cost - currentTokens;
      retryAfterSeconds = Math.max(1, Math.ceil(deficit / policy.refillPerSec));
    }

    entry.hitsSinceSync = (entry.hitsSinceSync || 0) + 1;
    setBounded(bucketStore, bucketKey, entry, MAX_MEMORY_BUCKETS);

    const shouldPersist =
      policy.persistEveryHit || !allowed || entry.hitsSinceSync >= 10 || entry.consumed === 1;

    if (shouldPersist) {
      entry.hitsSinceSync = 0;
      if (policy.persistEveryHit) {
        await persistBucketSnapshot(entry);
      } else {
        // Non-blocking snapshot sync for high-volume public tiers
        persistBucketSnapshot(entry).catch(() => {});
      }
    }

    if (!allowed) {
      recordThrottleAudit(
        normalizedIp,
        policy.tier,
        identifier,
        userAgent,
        country,
        retryAfterSeconds
      ).catch(() => {});
    }

    const tokensMissing = Math.max(0, policy.capacity - remainingTokens);
    const resetSeconds = Math.ceil(tokensMissing / policy.refillPerSec);
    const utilizationPct = Math.min(
      100,
      Math.max(0, Math.round(((policy.capacity - remainingTokens) / policy.capacity) * 100))
    );

    return {
      allowed,
      bypassed: false,
      bucketKey,
      tier: policy.tier,
      capacity: policy.capacity,
      remaining: Math.floor(remainingTokens),
      exactRemaining: Number(remainingTokens.toFixed(2)),
      retryAfterSeconds,
      resetSeconds,
      utilizationPct,
    };
  });
}

/**
 * Returns live Token Bucket calculation telemetry for /sudo/security dashboard.
 */
export async function getTokenBucketTelemetry() {
  const nowMs = Date.now();
  const merged = new Map();

  // 1. Load persisted snapshots from DB
  try {
    if (prisma.rateLimitBucket) {
      const dbRows = await prisma.rateLimitBucket.findMany({
        orderBy: { updatedAt: "desc" },
        take: 150,
      });
      for (const row of dbRows) {
        merged.set(row.bucketKey, {
          bucketKey: row.bucketKey,
          tier: row.tier,
          ipAddress: row.ipAddress,
          tokens: row.tokens,
          capacity: row.capacity,
          refillPerSec: row.refillPerSec,
          lastRefillMs: new Date(row.lastRefillAt).getTime(),
          consumed: row.consumed,
          throttled: row.throttled,
          source: "DB",
        });
      }
    }
  } catch (err) {
    console.error("[RateLimit] Failed to load DB buckets:", err.message);
  }

  // 2. Overlay freshest in-memory buckets
  for (const [key, entry] of bucketStore.entries()) {
    merged.set(key, {
      bucketKey: entry.bucketKey,
      tier: entry.tier,
      ipAddress: entry.ipAddress,
      tokens: entry.tokens,
      capacity: entry.capacity,
      refillPerSec: entry.refillPerSec,
      lastRefillMs: entry.lastRefillMs,
      consumed: entry.consumed,
      throttled: entry.throttled,
      source: "LIVE_MEM",
    });
  }

  const tierSummaries = {};
  for (const policy of Object.values(BUCKET_POLICIES)) {
    tierSummaries[policy.tier] = {
      tier: policy.tier,
      label: policy.label,
      capacity: policy.capacity,
      refillPerSec: policy.refillPerSec,
      windowDesc: policy.windowDesc,
      activeBuckets: 0,
      totalConsumed: 0,
      totalThrottled: 0,
      throttledNow: 0,
    };
  }

  const buckets = [];
  for (const item of merged.values()) {
    const policy = BUCKET_POLICIES[item.tier] || {
      capacity: item.capacity,
      refillPerSec: item.refillPerSec,
      label: item.tier,
      windowDesc: "",
    };

    const { currentTokens, elapsedSec, added } = computeRefill(
      item.tokens,
      item.lastRefillMs,
      nowMs,
      policy.capacity,
      policy.refillPerSec
    );

    const utilizationPct = Math.min(
      100,
      Math.max(0, Math.round(((policy.capacity - currentTokens) / policy.capacity) * 100))
    );

    const isThrottledNow = currentTokens < 1;
    const retryAfterSeconds = isThrottledNow
      ? Math.max(1, Math.ceil((1 - currentTokens) / policy.refillPerSec))
      : 0;

    if (tierSummaries[item.tier]) {
      tierSummaries[item.tier].activeBuckets += 1;
      tierSummaries[item.tier].totalConsumed += item.consumed;
      tierSummaries[item.tier].totalThrottled += item.throttled;
      if (isThrottledNow) tierSummaries[item.tier].throttledNow += 1;
    }

    buckets.push({
      bucketKey: item.bucketKey,
      tier: item.tier,
      tierLabel: policy.label,
      ipAddress: item.ipAddress,
      capacity: policy.capacity,
      refillPerSec: Number(policy.refillPerSec.toFixed(5)),
      storedTokens: Number(item.tokens.toFixed(2)),
      elapsedSec: Math.round(elapsedSec),
      refillAdded: Number(added.toFixed(2)),
      currentTokens: Number(currentTokens.toFixed(2)),
      utilizationPct,
      consumed: item.consumed,
      throttled: item.throttled,
      isThrottledNow,
      retryAfterSeconds,
      lastRefillAt: new Date(item.lastRefillMs).toISOString(),
      source: item.source,
    });
  }

  // Sort most utilized / throttled buckets first
  buckets.sort((a, b) => {
    if (b.isThrottledNow !== a.isThrottledNow) return b.isThrottledNow ? 1 : -1;
    if (b.throttled !== a.throttled) return b.throttled - a.throttled;
    return b.utilizationPct - a.utilizationPct;
  });

  const totalThrottled24h = buckets.reduce((sum, b) => sum + b.throttled, 0);
  const totalConsumed = buckets.reduce((sum, b) => sum + b.consumed, 0);

  return {
    policies: Object.values(tierSummaries),
    buckets: buckets.slice(0, 100),
    totals: {
      activeBuckets: buckets.length,
      throttledNow: buckets.filter((b) => b.isThrottledNow).length,
      totalConsumed,
      totalThrottled: totalThrottled24h,
    },
  };
}

/**
 * Resets/refills a specific token bucket (or all buckets if key === "*").
 */
export async function resetTokenBucket(bucketKey) {
  if (!bucketKey) return false;

  if (bucketKey === "*") {
    bucketStore.clear();
    if (prisma.rateLimitBucket) {
      await prisma.rateLimitBucket.deleteMany({}).catch(() => {});
    }
    return true;
  }

  return withBucketLock(bucketKey, async () => {
    bucketStore.delete(bucketKey);
    if (prisma.rateLimitBucket) {
      await prisma.rateLimitBucket.deleteMany({ where: { bucketKey } }).catch(() => {});
    }
    return true;
  });
}

/**
 * Read-only peek of a bucket's current refilled token state without consuming tokens.
 */
export async function peekTokenBucket(tier = "AUTH_LOGIN", ip = "127.0.0.1") {
  const policy = BUCKET_POLICIES[tier] || BUCKET_POLICIES.AUTH_LOGIN;
  const normalizedIp = (ip || "127.0.0.1").trim().toLowerCase();
  const bucketKey = `${policy.tier}:${normalizedIp}`;
  const nowMs = Date.now();

  let entry = bucketStore.get(bucketKey);

  if (!entry && prisma.rateLimitBucket) {
    try {
      const dbRow = await prisma.rateLimitBucket.findUnique({ where: { bucketKey } });
      if (dbRow) {
        entry = {
          bucketKey,
          tier: policy.tier,
          ipAddress: normalizedIp,
          tokens: dbRow.tokens,
          capacity: policy.capacity,
          refillPerSec: policy.refillPerSec,
          lastRefillMs: new Date(dbRow.lastRefillAt).getTime(),
        };
      }
    } catch {
      // Fail open to full capacity view
    }
  }

  if (!entry) {
    return {
      capacity: policy.capacity,
      remaining: policy.capacity,
      retryAfterSeconds: 0,
    };
  }

  const { currentTokens } = computeRefill(
    entry.tokens,
    entry.lastRefillMs,
    nowMs,
    policy.capacity,
    policy.refillPerSec
  );

  const remaining = Math.floor(currentTokens);
  const retryAfterSeconds =
    currentTokens < 1
      ? Math.max(1, Math.ceil((1 - currentTokens) / policy.refillPerSec))
      : 0;

  return {
    capacity: policy.capacity,
    remaining,
    retryAfterSeconds,
  };
}

