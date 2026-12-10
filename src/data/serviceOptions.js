export const AVAILABLE_SERVICES = [
  { id: "erp", label: "Custom ERP Development (SPEC: 01)", slug: "custom-erp-development" },
  { id: "crm", label: "Custom CRM Development (SPEC: 02)", slug: "custom-crm-development" },
  { id: "web-mobile", label: "Web & Mobile Applications (SPEC: 03)", slug: "web-and-mobile-application-development" },
  { id: "ai-agents", label: "AI Business Process Automation (SPEC: 04)", slug: "business-process-automation" },
  { id: "software-modernization", label: "Legacy Software Modernization (SPEC: 05)", slug: "legacy-software-modernization" },
  { id: "security-audit", label: "Application Security Audit (SPEC: 06)", slug: "application-security-audit" },
];

export const SERVICE_ROUTES = AVAILABLE_SERVICES.map((service) => `/services/${service.slug}`);

/**
 * Normalizes assignedServices from Prisma Json, stringified JSON, or string arrays
 * into a deduplicated array of lowercase service keys.
 */
export function parseAssignedServices(raw) {
  let list = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          list = parsed;
        } else if (typeof parsed === "string") {
          list = [parsed];
        }
      } catch {
        list = trimmed.split(",");
      }
    }
  }

  return Array.from(
    new Set(
      list
        .map((item) => (typeof item === "string" ? item.trim().toLowerCase() : ""))
        .filter(Boolean)
    )
  );
}

