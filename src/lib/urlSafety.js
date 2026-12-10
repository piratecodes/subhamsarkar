const DEFAULT_ALLOWED_HOSTNAMES = new Set([
  "subhamsarkar.dev",
  "www.subhamsarkar.dev",
]);

/**
 * Validates and resolves push/click redirect targets against same-origin
 * or explicitly allowlisted domain names to prevent open redirects.
 */
export function resolveSafeRedirectUrl(rawUrl, requestUrl, allowedHostnames = DEFAULT_ALLOWED_HOSTNAMES) {
  if (!rawUrl || typeof rawUrl !== "string") {
    return new URL("/", requestUrl);
  }

  const trimmed = rawUrl.trim();

  // Only allow safe root-relative paths (reject protocol-relative "//evil.com" or "/\evil.com")
  if (trimmed.startsWith("/") && !trimmed.startsWith("//") && !trimmed.startsWith("/\\")) {
    try {
      const parsed = new URL(trimmed, requestUrl);
      const base = new URL(requestUrl);
      if (parsed.origin === base.origin) {
        return parsed;
      }
    } catch {
      return new URL("/", requestUrl);
    }
  }

  try {
    const base = new URL(requestUrl);
    const parsed = new URL(trimmed);
    const isSameOrigin = parsed.origin === base.origin;
    const isAllowedDomain =
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      allowedHostnames.has(parsed.hostname.toLowerCase());

    if (isSameOrigin || isAllowedDomain) {
      return parsed;
    }
  } catch {
    return new URL("/", requestUrl);
  }

  return new URL("/", requestUrl);
}

