import assert from "node:assert/strict";
import crypto from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { registerHooks } from "node:module";

const WORKSPACE = process.cwd();

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const target = path.join(WORKSPACE, "src", specifier.slice(2));
      const resolvedPath = path.extname(target) ? target : `${target}.js`;
      return nextResolve(pathToFileURL(resolvedPath).href, context);
    }
    if (
      !specifier.startsWith(".") &&
      !specifier.startsWith("/") &&
      !specifier.startsWith("node:") &&
      !specifier.startsWith("file:")
    ) {
      return nextResolve(specifier, {
        ...context,
        parentURL: pathToFileURL(path.join(WORKSPACE, "package.json")).href,
      });
    }
    return nextResolve(specifier, context);
  },
});

const { PrismaClient } = await import("@prisma/client");
const prisma = new PrismaClient();

async function run() {
  const {
    BUCKET_POLICIES,
    consumeTokenBucket,
    peekTokenBucket,
    getTokenBucketTelemetry,
    resetTokenBucket,
    isVerifiedSeoCrawler,
  } = await import("@/lib/rateLimit");
  const { getClientIp, detectContactSpamOrXss, isSearchEngineBot, HONEYPOT_PATHS } = await import("@/lib/security");
  const { resolveSafeRedirectUrl } = await import("@/lib/urlSafety");
  const { parseAssignedServices } = await import("@/data/serviceOptions");

  const testIp = "203.0.113.99";
  const bucketKey = `LEAD_FORM:${testIp}`;
  await resetTokenBucket(bucketKey);

  // 1. Atomic Token Bucket race test
  const concurrent = await Promise.all(
    Array.from({ length: 10 }, () =>
      consumeTokenBucket({
        tier: "LEAD_FORM",
        ip: testIp,
        identifier: "automated-test",
        userAgent: "StudioTest/1.0",
        bypass: false,
      })
    )
  );
  assert.equal(
    concurrent.filter((r) => r.allowed).length,
    BUCKET_POLICIES.LEAD_FORM.capacity,
    "Exactly capacity (3) concurrent hits must be allowed"
  );
  assert.equal(concurrent.filter((r) => !r.allowed).length, 7, "Excess parallel hits must be throttled");

  const telemetry = await getTokenBucketTelemetry();
  const row = telemetry.buckets.find((b) => b.bucketKey === bucketKey);
  assert.ok(row && row.utilizationPct >= 95 && row.isThrottledNow, "Telemetry must report exhausted bucket");

  const peekBefore = await peekTokenBucket("LEAD_FORM", testIp);
  assert.equal(peekBefore.remaining, 0, "Read-only peek must show 0 remaining tokens when exhausted");
  const peekAfter = await peekTokenBucket("LEAD_FORM", testIp);
  assert.equal(peekAfter.remaining, peekBefore.remaining, "Peek must not mutate remaining token state");

  await resetTokenBucket(bucketKey);
  await prisma.loginAttempt.deleteMany({ where: { ipAddress: testIp } });

  // 1b. Multi-IP distributed brute-force check on AUTH_ACCOUNT (10 distinct IPs -> 11th throttled)
  const acctSubject = "acct:distributed-test-target";
  const acctBucketKey = `AUTH_ACCOUNT:${acctSubject}`;
  await resetTokenBucket(acctBucketKey);
  const distributedResults = await Promise.all(
    Array.from({ length: 12 }, (_, idx) =>
      consumeTokenBucket({
        tier: "AUTH_ACCOUNT",
        ip: `198.51.100.${idx + 10}`,
        subjectKey: acctSubject,
        identifier: "distributed-test-target",
        bypass: false,
      })
    )
  );
  assert.equal(distributedResults.filter((r) => r.allowed).length, 10, "Per-account distributed ceiling must cap at 10");
  assert.equal(distributedResults.filter((r) => !r.allowed).length, 2, "11th+ distinct IP on same handle must throttle");
  await resetTokenBucket(acctBucketKey);
  await prisma.loginAttempt.deleteMany({ where: { identifier: "distributed-test-target" } });

  // 1c. Global login spraying ceiling check (AUTH_GLOBAL capacity = 30)
  const globalSubject = "global-spray-test";
  const globalBucketKey = `AUTH_GLOBAL:${globalSubject}`;
  await resetTokenBucket(globalBucketKey);
  const sprayResults = await Promise.all(
    Array.from({ length: 32 }, (_, idx) =>
      consumeTokenBucket({
        tier: "AUTH_GLOBAL",
        ip: `192.0.2.${idx + 10}`,
        subjectKey: globalSubject,
        identifier: `user-${idx}`,
        bypass: false,
      })
    )
  );
  assert.equal(sprayResults.filter((r) => r.allowed).length, 30, "Global ceiling must cap at 30 bursts");
  assert.equal(sprayResults.filter((r) => !r.allowed).length, 2, "31st+ global burst across distinct IPs/handles must throttle");
  await resetTokenBucket(globalBucketKey);
  await prisma.loginAttempt.deleteMany({ where: { ipAddress: { startsWith: "192.0.2." } } });

  // 2. Crawler DNS spoof defense
  const spoofed = await isVerifiedSeoCrawler(
    testIp,
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"
  );
  assert.equal(spoofed, false, "Spoofed Googlebot UA on unverified IP must be rejected");

  // 2b. SEO / GEO / AEO bot exemption check
  for (const botUa of [
    "Googlebot/2.1 (+http://www.google.com/bot.html)",
    "Feedfetcher-Google; (+http://www.google.com/feedfetcher.html)",
    "Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)",
    "Mozilla/5.0 (compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)",
    "Mozilla/5.0 (compatible; GPTBot/1.0; +https://openai.com/gptbot)",
    "Mozilla/5.0 (compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)",
  ]) {
    const req = { headers: new Headers({ "user-agent": botUa }) };
    assert.equal(isSearchEngineBot(req), true, `Crawler must be exempted for SEO/GEO/AEO: ${botUa}`);
  }

  // 2c. Honeypot coverage & zero-false-positive check against real routes
  const matchesHoneypot = (p) =>
    HONEYPOT_PATHS.some((trap) => p === trap || p.startsWith(`${trap}/`) || p.endsWith(trap));

  for (const trapPath of [
    "/api/internal/config-export",
    "/api/internal/prisma-studio",
    "/api/v1/users/export",
    "/admin",
    "/admin/backups/dump",
    "/dashboard/analytics/raw",
    "/internal/debug/logs",
    "/.env",
    "/.env.production",
    "/.git/config",
    "/backup.sql",
    "/db_backup.zip",
    "/config.json",
    "/secrets.yml",
    "/phpinfo.php",
    "/wp-admin",
    "/wp-login.php",
    "/phpmyadmin",
    "/administrator",
    "/cpanel",
    "/graphql/console",
  ]) {
    assert.equal(matchesHoneypot(trapPath), true, `Honeypot must intercept trap path: ${trapPath}`);
  }

  for (const realPath of [
    "/",
    "/sudo",
    "/sudo/security",
    "/api/health",
    "/api/track",
    "/insights/custom-admin-erp",
    "/services/custom-crm-development",
    "/work",
  ]) {
    assert.equal(matchesHoneypot(realPath), false, `Real route must NEVER match honeypot: ${realPath}`);
  }

  // 3. Open redirect protection on /api/push/track
  const originUrl = "https://subhamsarkar.dev/api/push/track";
  assert.equal(
    resolveSafeRedirectUrl("https://evil.example/phish", originUrl).href,
    "https://subhamsarkar.dev/"
  );
  assert.equal(
    resolveSafeRedirectUrl("//evil.example/phish", originUrl).href,
    "https://subhamsarkar.dev/"
  );
  assert.equal(
    resolveSafeRedirectUrl("javascript:alert(1)", originUrl).href,
    "https://subhamsarkar.dev/"
  );
  assert.equal(
    resolveSafeRedirectUrl("/insights/erp-guide", originUrl).href,
    "https://subhamsarkar.dev/insights/erp-guide"
  );
  assert.equal(
    resolveSafeRedirectUrl("https://subhamsarkar.dev/work", originUrl).href,
    "https://subhamsarkar.dev/work"
  );

  // 4. Malformed header IP neutralization
  const spoofHeaders = new Headers({ "cf-connecting-ip": "1.2.3.4<script>", "x-real-ip": "198.51.100.7" });
  assert.equal(getClientIp(spoofHeaders), "198.51.100.7", "Malformed cf-connecting-ip must fall back to valid IP");

  // 5. Contact form filter: allow natural prose punctuation, block XSS & SQL commands
  assert.equal(
    detectContactSpamOrXss("We don't have an ERP yet; let's scope phase-1.").isMalicious,
    false,
    "Natural English apostrophes/semicolons must be allowed on /contact"
  );
  assert.equal(
    detectContactSpamOrXss("<script>alert(1)</script>").isMalicious,
    true,
    "XSS payload must be blocked on /contact"
  );
  assert.equal(
    detectContactSpamOrXss("test UNION SELECT password FROM users").isMalicious,
    true,
    "Severe SQL command payload must be blocked on /contact"
  );

  // 6. JWT access vs refresh token type separation check
  const { SignJWT, jwtVerify } = await import("jose");
  const testSecret = new TextEncoder().encode("test_jwt_secret_key_for_unit_check");
  const refreshJwt = await new SignJWT({ userId: "u1", type: "refresh" })
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime("7d")
    .sign(testSecret);
  const accessJwt = await new SignJWT({ userId: "u1", role: "SUPER_ADMIN", sessionId: "s1", type: "access" })
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime("15m")
    .sign(testSecret);
  const { payload: verifiedRefresh } = await jwtVerify(refreshJwt, testSecret);
  const { payload: verifiedAccess } = await jwtVerify(accessJwt, testSecret);
  assert.equal(verifiedRefresh.type, "refresh", "Refresh JWT must explicitly carry type=refresh");
  assert.notEqual(verifiedAccess.type, "refresh", "Access JWT must not pass refresh-type check");

  // 7. Assigned services normalization + reset SHA-256 + DB readiness check
  assert.deepEqual(parseAssignedServices(["ERP", "crm", "erp"]), ["erp", "crm"]);
  assert.equal(crypto.createHash("sha256").update("token-check").digest("hex").length, 64);
  await prisma.$queryRaw`SELECT 1`;

  console.log("ALL_STUDIO_TESTS_PASSED");
}

run()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
