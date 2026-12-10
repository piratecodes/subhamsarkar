"use server";

import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { deleteMediaFiles } from "@/actions/media";
import { sendPasswordResetEmail } from "@/lib/mail";
import { consumeTokenBucket, resetTokenBucket, peekTokenBucket } from "@/lib/rateLimit";
import { 
  getClientIp, 
  getClientCountry,
  isIpWhitelisted,
  isIpBlocked, 
  blockIp, 
  unbanIp, 
  detectMaliciousPayload, 
  handleFailedLoginAttempt, 
  recordSuccessfulLogin, 
  checkPasswordResetRateLimit, 
  checkAccountLockout,
  SECURITY_CONFIG
} from "@/lib/security";

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (process.env.NODE_ENV === "production" && (!secret || secret === "super_secret_key_change_me_in_production")) {
    throw new Error("FATAL: JWT_SECRET environment variable must be configured in production.");
  }
  return new TextEncoder().encode(secret || "super_secret_key_change_me_in_production");
}

export async function getLoginAttemptStatus() {
  try {
    const headerList = await headers();
    const ip = getClientIp(headerList);
    const whitelisted = isIpWhitelisted(ip);

    const blockStatus = await isIpBlocked(ip);
    if (blockStatus.isBlocked) {
      const blockedMinutes = Math.max(
        1,
        Math.ceil((new Date(blockStatus.blockedUntil).getTime() - Date.now()) / (1000 * 60))
      );
      return {
        maxAttempts: SECURITY_CONFIG.SOFT_LIMIT_ATTEMPTS,
        attemptsRemaining: 0,
        retryAfterSeconds: blockedMinutes * 60,
        isBlocked: true,
        blockedMinutes,
        blockReason: blockStatus.reason || "Security cooldown active",
        whitelisted,
      };
    }

    const bucket = await peekTokenBucket("AUTH_LOGIN", ip);
    const windowStart = new Date(Date.now() - SECURITY_CONFIG.ATTEMPT_WINDOW_MINUTES * 60 * 1000);
    const recentFailures = prisma.loginAttempt
      ? await prisma.loginAttempt.count({
          where: {
            ipAddress: ip,
            type: "LOGIN",
            success: false,
            createdAt: { gte: windowStart },
          },
        })
      : 0;

    const lockoutRemaining = whitelisted
      ? SECURITY_CONFIG.SOFT_LIMIT_ATTEMPTS
      : Math.max(0, SECURITY_CONFIG.SOFT_LIMIT_ATTEMPTS - recentFailures);
    const attemptsRemaining = whitelisted
      ? SECURITY_CONFIG.SOFT_LIMIT_ATTEMPTS
      : Math.max(0, Math.min(bucket.remaining, lockoutRemaining));

    return {
      maxAttempts: SECURITY_CONFIG.SOFT_LIMIT_ATTEMPTS,
      attemptsRemaining,
      retryAfterSeconds: whitelisted ? 0 : bucket.retryAfterSeconds,
      isBlocked: false,
      blockedMinutes: 0,
      blockReason: null,
      whitelisted,
    };
  } catch (error) {
    console.error("Attempt status check error:", error);
    return {
      maxAttempts: SECURITY_CONFIG.SOFT_LIMIT_ATTEMPTS,
      attemptsRemaining: SECURITY_CONFIG.SOFT_LIMIT_ATTEMPTS,
      retryAfterSeconds: 0,
      isBlocked: false,
      blockedMinutes: 0,
      blockReason: null,
      whitelisted: false,
    };
  }
}

export async function login(formData) {
  try {
    const headerList = await headers();
    const ip = getClientIp(headerList);
    const country = getClientCountry(headerList);
    const userAgent = headerList.get("user-agent") || "Web Browser";

    // 1. Perimeter Gate: Check if IP is currently banned
    const blockStatus = await isIpBlocked(ip);
    if (blockStatus.isBlocked) {
      const remainingMinutes = Math.max(1, Math.ceil((new Date(blockStatus.blockedUntil).getTime() - Date.now()) / (1000 * 60)));
      return { 
        success: false, 
        error: `Access Suspended: Your IP is restricted for another ${remainingMinutes} minute(s). Reason: ${blockStatus.reason}` 
      };
    }

    const identifier = formData.get("identifier")?.toString().trim();
    const password = formData.get("password")?.toString();

    if (!identifier || !password) {
      return { success: false, error: "Please enter your credentials." };
    }

    // 2. Exploit Probe Detection: Instant ban on malicious injection attempts
    const payloadCheck = detectMaliciousPayload(identifier);
    if (payloadCheck.isMalicious) {
      await blockIp(ip, payloadCheck.reason, 24, country, { identifier, userAgent });
      return { success: false, error: "Access Denied: Malicious activity detected. Your IP has been banned for 24 hours." };
    }

    const whitelisted = isIpWhitelisted(ip);

    // 2.5 Atomic Multi-Layer Token Buckets:
    //     a) Global login ceiling (stops distributed multi-IP x multi-username spraying)
    //     b) Per-IP login bucket (stops single-IP credential stuffing across many usernames)
    //     c) Per-account normalized bucket (stops distributed multi-IP attacks on one username)
    const globalBucket = await consumeTokenBucket({
      tier: "AUTH_GLOBAL",
      ip,
      subjectKey: "global-login",
      identifier,
      userAgent,
      country,
      bypass: whitelisted,
    });
    if (!globalBucket.allowed) {
      return {
        success: false,
        error: `High authentication traffic detected. Please retry in ${globalBucket.retryAfterSeconds} second(s).`,
      };
    }

    const bucket = await consumeTokenBucket({
      tier: "AUTH_LOGIN",
      ip,
      identifier,
      userAgent,
      country,
      bypass: whitelisted,
    });
    if (!bucket.allowed) {
      return {
        success: false,
        error: `Rate limit exceeded: Too many login attempts. Retry in ${bucket.retryAfterSeconds} second(s).`,
      };
    }

    const normalizedAccount = identifier.toLowerCase();
    const accountBucket = await consumeTokenBucket({
      tier: "AUTH_ACCOUNT",
      ip,
      subjectKey: `acct:${normalizedAccount}`,
      identifier: normalizedAccount,
      userAgent,
      country,
      bypass: whitelisted,
    });
    if (!accountBucket.allowed) {
      return {
        success: false,
        error: `Rate limit active for this account due to repeated attempts. Retry in ${accountBucket.retryAfterSeconds} second(s).`,
      };
    }

    // 3. Distributed Botnet Protection: Check account-level lockout & progressive delay
    const accountStatus = await checkAccountLockout(normalizedAccount, ip, { userAgent, country });
    if (accountStatus.isUnderAttack) {
      await new Promise((r) => setTimeout(r, accountStatus.delayMs || 1500));
    }

    const user = await prisma.user.findFirst({
      where: {
        OR: [
          { email: normalizedAccount },
          { username: normalizedAccount },
          { email: identifier },
          { username: identifier }
        ]
      }
    });

    // 4. Timing & Enumeration Neutralization: Uniform error message + constant bcrypt latency for missing or inactive handles
    if (!user || !user.isActive) {
      await bcrypt.compare(password, SECURITY_CONFIG.DUMMY_BCRYPT_HASH);
      const failureReason = !user ? "USER_NOT_FOUND" : "ACCOUNT_INACTIVE";
      const attempt = await handleFailedLoginAttempt(ip, normalizedAccount, userAgent, failureReason, country);
      if (attempt.isBlocked) {
        return { success: false, error: `Access Suspended: Too many failed attempts. Your IP has been banned for ${attempt.duration}.` };
      }
      const attemptsMsg = attempt.attemptsRemaining !== undefined ? ` (${attempt.attemptsRemaining} attempt${attempt.attemptsRemaining === 1 ? '' : 's'} remaining)` : '';
      return { success: false, error: `Invalid login credentials.${attemptsMsg}` };
    }

    const isValid = await bcrypt.compare(password, user.passwordHash);
    if (!isValid) {
      const attempt = await handleFailedLoginAttempt(ip, normalizedAccount, userAgent, "INCORRECT_PASSWORD", country);
      if (attempt.isBlocked) {
        return { success: false, error: `Access Suspended: Too many failed attempts. Your IP has been banned for ${attempt.duration}.` };
      }
      const attemptsMsg = attempt.attemptsRemaining !== undefined ? ` (${attempt.attemptsRemaining} attempt${attempt.attemptsRemaining === 1 ? '' : 's'} remaining)` : '';
      return { success: false, error: `Invalid login credentials.${attemptsMsg}` };
    }

    // Login successful: record telemetry, clear soft cooldowns, and restore IP + account buckets
    await recordSuccessfulLogin(ip, user.username || user.email, userAgent, country);
    await Promise.all([
      resetTokenBucket(`AUTH_LOGIN:${ip.trim().toLowerCase()}`).catch(() => {}),
      resetTokenBucket(`AUTH_ACCOUNT:acct:${normalizedAccount}`.slice(0, 133)).catch(() => {}),
      user.email ? resetTokenBucket(`AUTH_ACCOUNT:acct:${user.email.toLowerCase()}`.slice(0, 133)).catch(() => {}) : Promise.resolve(),
      user.username ? resetTokenBucket(`AUTH_ACCOUNT:acct:${user.username.toLowerCase()}`.slice(0, 133)).catch(() => {}) : Promise.resolve(),
    ]);

    const jwtSecret = getJwtSecret();

    // Create long-lived refresh token (7 days)
    const refreshToken = await new SignJWT({ userId: user.id, type: "refresh" })
      .setProtectedHeader({ alg: "HS256" })
      .setExpirationTime("7d")
      .sign(jwtSecret);

    // Save session in DB first so short-lived access token carries sessionId for instant revocation
    const createdSession = await prisma.session.create({
      data: {
        userId: user.id,
        token: refreshToken,
        device: userAgent.substring(0, 255),
        ipAddress: ip
      }
    });

    // Create short-lived access token (15 mins) bound to DB sessionId & explicit token type
    const token = await new SignJWT({
      userId: user.id,
      role: user.role,
      sessionId: createdSession.id,
      type: "access",
    })
      .setProtectedHeader({ alg: "HS256" })
      .setExpirationTime("15m")
      .sign(jwtSecret);

    // Update last login
    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() }
    });

    // Set HTTP-only cookies
    const cookieStore = await cookies();
    cookieStore.set("opt_access", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge: 60 * 15 // 15 minutes
    });

    cookieStore.set("opt_refresh", refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge: 60 * 60 * 24 * 7 // 7 days
    });

    return { success: true };
  } catch (error) {
    console.error("Login Error:", error);
    return { success: false, error: "An error occurred during authentication." };
  }
}

export async function verifySession() {
  const cookieStore = await cookies();
  const token = cookieStore.get("opt_access")?.value;
  const refreshToken = cookieStore.get("opt_refresh")?.value;

  // If no tokens exist, user is definitely logged out
  if (!token && !refreshToken) return null;

  const jwtSecret = getJwtSecret();

  try {
    // 1. Try to verify the access token (reject refresh-token misuse & confirm DB session is active)
    if (token) {
      const { payload } = await jwtVerify(token, jwtSecret);
      if (payload?.type === "refresh") {
        throw new Error("Invalid token type for access cookie");
      }
      if (payload?.sessionId) {
        const activeSession = await prisma.session.findUnique({
          where: { id: payload.sessionId },
          select: { isRevoked: true, createdAt: true },
        });
        const maxSessionAgeMs = 7 * 24 * 60 * 60 * 1000;
        if (
          !activeSession ||
          activeSession.isRevoked ||
          Date.now() - new Date(activeSession.createdAt).getTime() > maxSessionAgeMs
        ) {
          return null;
        }
      }
      return payload;
    }
  } catch (error) {
    // Token expired or invalid, fall through to refresh logic
  }

  // 2. If access token is missing or expired, validate refresh token strictly against DB session
  if (refreshToken) {
    try {
      const { payload } = await jwtVerify(refreshToken, jwtSecret);
      if (payload?.type !== "refresh" || !payload?.userId) {
        return null;
      }

      const dbSession = await prisma.session.findUnique({ where: { token: refreshToken } });
      const maxSessionAgeMs = 7 * 24 * 60 * 60 * 1000;
      if (
        !dbSession ||
        dbSession.isRevoked ||
        dbSession.userId !== payload.userId ||
        Date.now() - new Date(dbSession.createdAt).getTime() > maxSessionAgeMs
      ) {
        return null;
      }

      const dbUser = await prisma.user.findUnique({ where: { id: payload.userId } });
      if (!dbUser || !dbUser.isActive) {
        return null;
      }
      const actualRole = dbUser.role;

      // Generate a NEW short-lived access token bound to DB sessionId
      const newAccessToken = await new SignJWT({
        userId: payload.userId,
        role: actualRole,
        sessionId: dbSession.id,
        type: "access",
      })
        .setProtectedHeader({ alg: "HS256" })
        .setExpirationTime("15m")
        .sign(jwtSecret);

      try {
        cookieStore.set("opt_access", newAccessToken, {
          httpOnly: true,
          secure: process.env.NODE_ENV === "production",
          sameSite: "strict",
          maxAge: 60 * 15 // 15 minutes
        });
      } catch (e) {
        // Ignored when called from Server Components
      }

      // Throttle lastActive writes to once every 5 minutes to avoid DB churn on navigations
      const lastActiveAgeMs = Date.now() - new Date(dbSession.lastActive).getTime();
      if (lastActiveAgeMs > 5 * 60 * 1000) {
        await prisma.session.update({
          where: { id: dbSession.id },
          data: { lastActive: new Date() }
        }).catch(() => {});
      }

      return { userId: payload.userId, role: actualRole, sessionId: dbSession.id };
    } catch (err) {
      // Refresh token is invalid/expired
      return null;
    }
  }

  return null;
}

export async function getAuthUser() {
  const session = await verifySession();
  if (!session) return null;

  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: {
      id: true,
      username: true,
      firstName: true,
      lastName: true,
      email: true,
      role: true,
      isActive: true,
      profileImage: true,
      designation: true,
      bio: true,
    }
  });

  if (!user || !user.isActive) return null;

  return user;
}

export async function logout() {
  const cookieStore = await cookies();
  const refreshToken = cookieStore.get("opt_refresh")?.value;

  if (refreshToken) {
    await prisma.session.updateMany({
      where: { token: refreshToken },
      data: { isRevoked: true }
    });
  }

  cookieStore.delete("opt_access");
  cookieStore.delete("opt_refresh");
}

export async function resetPasswordRequest(identifier) {
  try {
    const headerList = await headers();
    const ip = getClientIp(headerList);
    const country = getClientCountry(headerList);
    const userAgent = headerList.get("user-agent") || "Web Browser";
    const cleanIdentifier = typeof identifier === "string" ? identifier.trim() : "";

    if (!cleanIdentifier) {
      return { success: false, error: "Please provide a valid username or email." };
    }

    // Atomic Token Bucket gate for password reset (3 burst tokens, refills +1 every 20m)
    const bucket = await consumeTokenBucket({
      tier: "PASSWORD_RESET",
      ip,
      identifier: cleanIdentifier,
      userAgent,
      country,
      bypass: isIpWhitelisted(ip),
    });
    if (!bucket.allowed) {
      return {
        success: false,
        error: `Too many password reset requests. Please retry in ${bucket.retryAfterSeconds} second(s).`,
      };
    }

    // Account & IP hourly quota telemetry check
    const rateLimitCheck = await checkPasswordResetRateLimit(ip, cleanIdentifier, country);
    if (!rateLimitCheck.allowed) {
      return { success: false, error: rateLimitCheck.error };
    }

    const user = await prisma.user.findFirst({ 
      where: { 
        OR: [
          { email: cleanIdentifier },
          { username: cleanIdentifier }
        ]
      } 
    });

    if (!user || !user.isActive) {
      // Return success anyway to prevent user or account-status enumeration
      return { success: true, message: "If this account exists, a reset link has been dispatched." };
    }

    // Generate cryptographically random token and store only its SHA-256 hash in the DB
    const resetToken = crypto.randomBytes(32).toString("hex");
    const resetTokenHash = crypto.createHash("sha256").update(resetToken).digest("hex");
    const resetTokenExpiry = new Date(Date.now() + 1000 * 60 * 15); // 15 minutes

    await prisma.user.update({
      where: { id: user.id },
      data: { resetToken: resetTokenHash, resetTokenExpiry }
    });

    const hostUrl = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";

    // Dispatch HTML reset email asynchronously to primary email (never log raw token/URL)
    sendPasswordResetEmail(user.email, resetToken, hostUrl).catch((err) =>
      console.error("Failed to dispatch primary reset email:", err.message)
    );

    if (user.alternateEmail) {
      sendPasswordResetEmail(user.alternateEmail, resetToken, hostUrl).catch((err) =>
        console.error("Failed to dispatch alternate reset email:", err.message)
      );
    }

    return {
      success: true,
      message: "If this account exists, a 15-minute reset link has been dispatched to your primary and alternative email addresses."
    };
  } catch (error) {
    console.error("Reset Password Error:", error);
    return { success: false, error: "An error occurred during the password reset request." };
  }
}

export async function resetPasswordWithToken(token, newPassword) {
  try {
    const headerList = await headers();
    const ip = getClientIp(headerList);

    if (!token || typeof token !== "string" || token.length < 32) {
      return { success: false, error: "This password reset link is invalid or has expired." };
    }

    const resetTokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const user = await prisma.user.findUnique({ where: { resetToken: resetTokenHash } });

    if (!user || !user.isActive || !user.resetTokenExpiry || user.resetTokenExpiry < new Date()) {
      return { success: false, error: "This password reset link is invalid or has expired." };
    }

    const passError = await validatePassword(newPassword);
    if (passError) {
      return { success: false, error: passError };
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);

    // Atomic single-use token consumption + session revocation prevents parallel race reuse
    const consumed = await prisma.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: {
          id: user.id,
          resetToken: resetTokenHash,
          isActive: true,
          resetTokenExpiry: { gt: new Date() },
        },
        data: {
          passwordHash,
          resetToken: null,
          resetTokenExpiry: null,
        },
      });

      if (updated.count === 0) {
        return false;
      }

      await tx.session.updateMany({
        where: { userId: user.id, isRevoked: false },
        data: { isRevoked: true },
      });

      return true;
    });

    if (!consumed) {
      return { success: false, error: "This password reset link has already been used or expired." };
    }

    // Emergency Self-Healing: Unban caller IP and clear login buckets for this IP/account
    await Promise.all([
      unbanIp(ip),
      resetTokenBucket(`AUTH_LOGIN:${ip.trim().toLowerCase()}`).catch(() => {}),
      user.email ? resetTokenBucket(`AUTH_ACCOUNT:acct:${user.email.toLowerCase()}`.slice(0, 133)).catch(() => {}) : Promise.resolve(),
      user.username ? resetTokenBucket(`AUTH_ACCOUNT:acct:${user.username.toLowerCase()}`.slice(0, 133)).catch(() => {}) : Promise.resolve(),
    ]);

    return { success: true, message: "Password has been reset successfully. You have been logged out of all devices." };
  } catch (error) {
    console.error("Token Reset Error:", error);
    return { success: false, error: "An error occurred while resetting the password." };
  }
}

export async function updateProfile(formData) {
  const session = await verifySession();
  if (!session) return { success: false, error: "Unauthorized" };

  try {
    const data = {};
    const firstName = formData.get("firstName");
    const lastName = formData.get("lastName");
    const email = formData.get("email");
    const alternateEmail = formData.get("alternateEmail");
    const designation = formData.get("designation");
    const bio = formData.get("bio");
    const profileImage = formData.get("profileImage");

    const oldUser = await prisma.user.findUnique({ where: { id: session.userId } });

    if (firstName) data.firstName = firstName;
    if (lastName) data.lastName = lastName;
    if (email) data.email = email;
    if (alternateEmail !== null) data.alternateEmail = alternateEmail;
    if (designation !== null) data.designation = designation;
    if (bio !== null) data.bio = bio;
    if (profileImage !== null) {
      data.profileImage = profileImage;
      if (oldUser.profileImage && oldUser.profileImage !== profileImage) {
        // Run without awaiting so it doesn't block
        deleteMediaFiles([oldUser.profileImage]).catch(console.error);
      }
    }

    await prisma.user.update({
      where: { id: session.userId },
      data
    });

    revalidatePath('/', 'layout');

    return { success: true };
  } catch (error) {
    console.error("Profile Update Error:", error);
    return { success: false, error: "Failed to update profile." };
  }
}

export async function getActiveSessions() {
  const session = await verifySession();
  if (!session) return { success: false, error: "Unauthorized" };

  try {
    const sessions = await prisma.session.findMany({
      where: { userId: session.userId, isRevoked: false },
      orderBy: { lastActive: "desc" }
    });

    const cookieStore = await cookies();
    const currentRefreshToken = cookieStore.get("opt_refresh")?.value;

    return {
      success: true,
      sessions: sessions.map(s => ({
        id: s.id,
        device: s.device,
        ipAddress: s.ipAddress,
        lastActive: s.lastActive,
        isCurrent: s.token === currentRefreshToken
      }))
    };
  } catch (error) {
    return { success: false, error: "Failed to fetch sessions." };
  }
}

export async function revokeAllSessions() {
  const session = await verifySession();
  if (!session) return { success: false, error: "Unauthorized" };

  try {
    const cookieStore = await cookies();
    const currentRefreshToken = cookieStore.get("opt_refresh")?.value;

    const updateQuery = {
      where: { userId: session.userId, isRevoked: false },
      data: { isRevoked: true }
    };

    if (currentRefreshToken) {
      updateQuery.where.token = { not: currentRefreshToken };
    }

    await prisma.session.updateMany(updateQuery);

    return { success: true, message: "All other sessions revoked successfully." };
  } catch (error) {
    console.error("Revoke All Error:", error);
    return { success: false, error: "Failed to revoke sessions." };
  }
}

export async function revokeSession(sessionId) {
  const session = await verifySession();
  if (!session) return { success: false, error: "Unauthorized" };

  try {
    await prisma.session.update({
      where: { id: sessionId, userId: session.userId },
      data: { isRevoked: true }
    });
    return { success: true };
  } catch (error) {
    return { success: false, error: "Failed to revoke session." };
  }
}

export async function changePassword(formData) {
  const session = await verifySession();
  if (!session) return { success: false, error: "Unauthorized" };

  try {
    const currentPassword = formData.get("currentPassword");
    const newPassword = formData.get("newPassword");

    const user = await prisma.user.findUnique({ where: { id: session.userId } });
    if (!user) return { success: false, error: "User not found." };

    const isValid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!isValid) return { success: false, error: "Incorrect current password." };

    const passError = await validatePassword(newPassword);
    if (passError) {
      return { success: false, error: passError };
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    await prisma.user.update({
      where: { id: session.userId },
      data: { passwordHash }
    });

    return { success: true };
  } catch (error) {
    return { success: false, error: "Failed to change password." };
  }
}


export async function verifyAdminSession() {
  const session = await verifySession();
  if (!session) return null;
  if (session.role === 'MEMBER') return null;
  return session;
}

export async function validatePassword(password) {
  if (!password || password.length < 8 || password.length > 32) {
    return "Password must be between 8 and 32 characters long.";
  }
  if (!/[A-Z]/.test(password)) {
    return "Password must contain at least one uppercase letter.";
  }
  if (!/[a-z]/.test(password)) {
    return "Password must contain at least one lowercase letter.";
  }
  if (!/\d/.test(password)) {
    return "Password must contain at least one number.";
  }
  if (!/[!@#$%^&*(),.?":{}|<>]/.test(password)) {
    return "Password must contain at least one special character.";
  }
  return null;
}
