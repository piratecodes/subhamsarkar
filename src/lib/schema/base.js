/**
 * Base Schema.org entities and constants for subhamsarkar.dev
 * Person and WebSite are defined once in the root layout.
 * AREA_SERVED is defined once and reused in Service nodes and ContactPoint.
 */

export const BASE_URL = "https://subhamsarkar.dev";

export const PERSON_SAME_AS = [
  "https://github.com/piratecodes",
  "https://x.com/subhamsarkar99",
  "https://dev.to/subhamsarkar99",
  "https://linkedin.com/in/subhamsarkar99",
  "https://medium.com/@subhamsarkar99",
  "https://hashnode.com/@subhamsarkar99",
  "https://www.threads.com/@subhamsarkar99",
  "https://instagram.com/subhamsarkar99",
  "https://facebook.com/subhamsarkar1999"
];

export const AREA_SERVED = [ { "@type": "Country", name: "India" }, "Worldwide" ];

function addUniqueSameAsUrl(set, rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return;
  const trimmed = rawUrl.trim();
  if (!trimmed) return;
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    set.add(trimmed);
  }
}

export function getPersonSchema(settings) {
  const sameAsSet = new Set(PERSON_SAME_AS);

  addUniqueSameAsUrl(sameAsSet, settings?.github);
  addUniqueSameAsUrl(sameAsSet, settings?.linkedin);
  addUniqueSameAsUrl(sameAsSet, settings?.instagram);
  addUniqueSameAsUrl(sameAsSet, settings?.medium);
  addUniqueSameAsUrl(sameAsSet, settings?.devto);

  const xCandidate = settings?.twitter || settings?.x;
  if (xCandidate && typeof xCandidate === "string" && xCandidate.trim()) {
    const trimmed = xCandidate.trim();
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      sameAsSet.add(trimmed);
    } else if (trimmed.startsWith("x.com/") || trimmed.startsWith("twitter.com/")) {
      sameAsSet.add(`https://${trimmed}`);
    } else {
      const handle = trimmed.replace(/^@/, "");
      if (handle) {
        sameAsSet.add(`https://x.com/${handle}`);
      }
    }
  }

  const sameAs = [...sameAsSet];

  return {
    "@type": "Person",
    "@id": `${BASE_URL}/#person`,
    name: "Subham Sarkar",
    jobTitle: "Software Architect and Full-Stack Developer",
    url: BASE_URL,
    image: `${BASE_URL}/myimage_web.png`,
    description: "Software Architect and Full-Stack Developer with over a decade of experience designing and building custom ERP, CRM, web and mobile application systems that businesses run on.",
    address: {
      "@type": "PostalAddress",
      addressLocality: "Kolkata",
      addressRegion: "West Bengal",
      addressCountry: "IN"
    },
    contactPoint: {
      "@type": "ContactPoint",
      contactType: "sales",
      email: settings?.email || "hello@subhamsarkar.dev",
      availableLanguage: ["en", "hi", "bn"],
      areaServed: AREA_SERVED
    },
    sameAs,
    knowsAbout: [
      "Enterprise Resource Planning (ERP)",
      "Customer Relationship Management (CRM)",
      "Software Architecture",
      "Custom Software Development",
      "Web and Mobile App Development",
      "Application Security Audit",
      "Application Security & Vulnerability Assessment",
      "AI Agent Integration",
      "Business Automation with AI",
      "Legacy System Migration",
      "Full-Stack Development",
      "System Engineering"
    ]
  };
}

export function getWebSiteSchema() {
  return {
    "@type": "WebSite",
    "@id": `${BASE_URL}/#website`,
    name: "Subham Sarkar",
    alternateName: [
      "SubhamSarkar.dev",
      "subhamsarkar.dev",
      "Subham Sarkar Portfolio"
    ],
    url: BASE_URL,
    image: `${BASE_URL}/myimage_web.png`,
    publisher: {
      "@type": "Person",
      "@id": `${BASE_URL}/#person`,
      name: "Subham Sarkar",
      url: BASE_URL
    },
    inLanguage: "en-IN"
  };
}
