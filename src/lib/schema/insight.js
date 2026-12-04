export const BASE_URL = "https://subhamsarkar.dev";

const ALLOWED_FAQ_TAGS = new Set([
  "a",
  "p",
  "br",
  "ul",
  "ol",
  "li",
  "b",
  "strong",
  "i",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);

/**
 * Normalizes any URL for JSON-LD attributes (converts site-relative paths to absolute).
 */
export function toAbsoluteSiteUrl(url) {
  if (!url || typeof url !== "string") return "";
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return trimmed;
  }
  if (trimmed.startsWith("/")) {
    return `${BASE_URL}${trimmed}`;
  }
  return `${BASE_URL}/${trimmed}`;
}

/**
 * Formats a Date or date string into an ISO 8601 string in Asia/Kolkata (+05:30).
 */
export function formatKolkataIsoDate(dateInput = new Date()) {
  const date = new Date(dateInput);
  if (Number.isNaN(date.getTime())) {
    return formatKolkataIsoDate(new Date());
  }
  const pad = (n) => String(n).padStart(2, "0");
  const utc = date.getTime() + date.getTimezoneOffset() * 60000;
  const kolkata = new Date(utc + 3600000 * 5.5);
  const YYYY = kolkata.getFullYear();
  const MM = pad(kolkata.getMonth() + 1);
  const DD = pad(kolkata.getDate());
  const HH = pad(kolkata.getHours());
  const mm = pad(kolkata.getMinutes());
  const ss = pad(kolkata.getSeconds());
  return `${YYYY}-${MM}-${DD}T${HH}:${mm}:${ss}+05:30`;
}

/**
 * Parses blog.faqs whether stored as an array, JSON string, or double-encoded JSON string.
 */
export function parseInsightFaqs(rawFaqs) {
  if (!rawFaqs) return [];
  if (Array.isArray(rawFaqs)) return rawFaqs;
  if (typeof rawFaqs === "string") {
    try {
      const parsed = JSON.parse(rawFaqs);
      if (Array.isArray(parsed)) return parsed;
      if (typeof parsed === "string") {
        const inner = JSON.parse(parsed);
        return Array.isArray(inner) ? inner : [];
      }
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Strips tags/entities for plain-text schema properties like Question.name.
 */
function stripHtmlToPlainText(input) {
  if (!input || typeof input !== "string") return "";
  return input
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Resolves safe href values for <a> tags inside FAQ answers.
 * Converts site-relative paths (/...) to https://subhamsarkar.dev/... and drops unsafe protocols.
 */
function sanitizeHref(rawHref) {
  if (!rawHref || typeof rawHref !== "string") return null;
  const href = rawHref
    .replace(/&amp;/gi, "&")
    .trim();
  if (!href) return null;

  const lower = href.toLowerCase();
  if (lower.startsWith("javascript:") || lower.startsWith("data:") || lower.startsWith("vbscript:")) {
    return null;
  }

  if (href.startsWith("/") && !href.startsWith("//")) {
    return `${BASE_URL}${href}`;
  }

  if (
    lower.startsWith("https://") ||
    lower.startsWith("http://") ||
    lower.startsWith("mailto:") ||
    lower.startsWith("tel:") ||
    href.startsWith("#")
  ) {
    return href;
  }

  return null;
}

/**
 * Sanitizes rich-text FAQ answers (from JoditEditor) for Schema.org FAQPage acceptedAnswer.text:
 * - Drops <script>/<style> blocks completely
 * - Preserves Google's supported semantic tags (<p>, <br>, <ul>, <ol>, <li>, <b>, <strong>, <i>, <em>, <h1>-<h6>, <a>)
 * - Strips class, style, target, rel, span, div, data-* and editor noise (&nbsp;)
 * - Normalizes relative <a href="/..."> links to absolute https://subhamsarkar.dev/... URLs
 */
export function sanitizeFaqAnswerHtml(html) {
  if (!html || typeof html !== "string") return "";

  let cleaned = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/&nbsp;/gi, " ");

  cleaned = cleaned.replace(/<\/?([a-zA-Z0-9]+)(\s[^>]*)?>/g, (fullMatch, rawTag, rawAttrs = "") => {
    const tag = rawTag.toLowerCase();
    const isClosing = fullMatch.startsWith("</");

    if (!ALLOWED_FAQ_TAGS.has(tag)) {
      if (tag === "div" && !isClosing) return " ";
      if (tag === "div" && isClosing) return " ";
      return "";
    }

    if (isClosing) {
      return tag === "br" ? "" : `</${tag}>`;
    }

    if (tag === "br") {
      return "<br>";
    }

    if (tag === "a") {
      const hrefMatch =
        rawAttrs.match(/\bhref\s*=\s*"([^"]*)"/i) ||
        rawAttrs.match(/\bhref\s*=\s*'([^']*)'/i) ||
        rawAttrs.match(/\bhref\s*=\s*([^\s>]+)/i);
      const safeHref = hrefMatch ? sanitizeHref(hrefMatch[1]) : null;
      if (!safeHref) return "";
      const escapedHref = safeHref.replace(/"/g, "&quot;");
      return `<a href="${escapedHref}">`;
    }

    return `<${tag}>`;
  });

  // Remove orphaned </a> tags left behind when an <a> lacked a safe href
  let openAnchors = 0;
  cleaned = cleaned.replace(/<\/?a\b[^>]*>/gi, (tagMatch) => {
    if (tagMatch.startsWith("</")) {
      if (openAnchors > 0) {
        openAnchors--;
        return "</a>";
      }
      return "";
    }
    openAnchors++;
    return tagMatch;
  });

  // Remove empty non-br tags (e.g. <p></p>, <p>   </p>) and normalize whitespace
  cleaned = cleaned
    .replace(/<(p|strong|b|em|i|li|ul|ol|h[1-6])>\s*(?:<br>\s*)*<\/\1>/gi, "")
    .replace(/[ \t]+/g, " ")
    .replace(/>\s+</g, "> <")
    .trim();

  // Verify visible text remains after stripping tags
  const textCheck = stripHtmlToPlainText(cleaned);
  return textCheck ? cleaned : "";
}

/**
 * Builds an FAQPage node from insight.faqs, or returns null when there are no valid FAQs.
 */
export function buildInsightFaqSchema(rawFaqs, pageUrl) {
  const faqs = parseInsightFaqs(rawFaqs);
  if (faqs.length === 0) return null;

  const mainEntity = [];
  for (const item of faqs) {
    if (!item || typeof item !== "object") continue;
    const questionText = stripHtmlToPlainText(item.question);
    const answerHtml = sanitizeFaqAnswerHtml(item.answer);
    if (!questionText || !answerHtml) continue;

    mainEntity.push({
      "@type": "Question",
      name: questionText,
      acceptedAnswer: {
        "@type": "Answer",
        text: answerHtml,
      },
    });
  }

  if (mainEntity.length === 0) return null;

  return {
    "@type": "FAQPage",
    "@id": `${pageUrl}#faq`,
    mainEntity,
  };
}

function buildAuthorNode(authorName) {
  const trimmed = typeof authorName === "string" ? authorName.trim() : "";
  if (!trimmed || trimmed === "Subham Sarkar" || trimmed === "Subham") {
    return {
      "@type": "Person",
      "@id": `${BASE_URL}/#person`,
      name: "Subham Sarkar",
      url: BASE_URL,
      sameAs: [
        "https://linkedin.com/in/subhamsarkar99",
        "https://github.com/piratecodes",
        "https://instagram.com/subhamsarkar99",
      ],
    };
  }
  return {
    "@type": "Person",
    name: trimmed,
  };
}

/**
 * Builds the Auto-mode @graph JSON-LD (WebPage + Article + BreadcrumbList) for an Insight.
 * FAQs are merged server-side in resolveInsightJsonLd so FAQ updates stay automatic
 * even when Article or BreadcrumbList have been edited manually.
 */
export function buildInsightAutoGraph({
  title = "",
  headline = "",
  description = "",
  slug = "",
  canonicalUrl = "",
  imageUrl = "",
  authorName = "Subham Sarkar",
  category = "",
  keywords = "",
  datePublished,
  dateModified,
} = {}) {
  const pageUrl = canonicalUrl
    ? toAbsoluteSiteUrl(canonicalUrl)
    : `${BASE_URL}/insights/${slug || ""}`;

  const webPage = {
    "@type": "WebPage",
    "@id": `${pageUrl}#webpage`,
    url: pageUrl,
    name: headline || title || "Industry Insights | Subham Sarkar",
    description: description || "",
    inLanguage: "en",
    isPartOf: {
      "@type": "WebSite",
      "@id": `${BASE_URL}/#website`,
      name: "Subham Sarkar",
      url: BASE_URL,
    },
    breadcrumb: { "@id": `${pageUrl}#breadcrumb` },
  };

  const article = {
    "@type": "Article",
    "@id": `${pageUrl}#article`,
    headline: headline || title || "",
    image: imageUrl ? [imageUrl] : [],
    author: buildAuthorNode(authorName),
    publisher: {
      "@type": "Person",
      "@id": `${BASE_URL}/#person`,
      name: "Subham Sarkar",
      url: BASE_URL,
      image: `${BASE_URL}/myimage_web.png`,
    },
    datePublished: datePublished || formatKolkataIsoDate(),
    dateModified: dateModified || formatKolkataIsoDate(),
    description: description || "",
    mainEntityOfPage: { "@id": `${pageUrl}#webpage` },
    url: pageUrl,
    articleSection: category || "",
    ...(keywords && keywords.trim() ? { keywords: keywords.trim() } : {}),
    inLanguage: "en",
  };

  const breadcrumb = {
    "@type": "BreadcrumbList",
    "@id": `${pageUrl}#breadcrumb`,
    name: "Breadcrumbs",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: BASE_URL },
      { "@type": "ListItem", position: 2, name: "Insights", item: `${BASE_URL}/insights` },
      { "@type": "ListItem", position: 3, name: title || headline || "Insight", item: pageUrl },
    ],
  };

  return {
    "@context": "https://schema.org",
    "@graph": [webPage, article, breadcrumb],
  };
}

function hasNodeType(nodes, targetType) {
  return nodes.some((node) => {
    if (!node || typeof node !== "object") return false;
    const t = node["@type"];
    if (Array.isArray(t)) return t.includes(targetType);
    return t === targetType;
  });
}

/**
 * Server-side resolver for /insights/[slug]:
 * - Parses blog.seoJsonLdSchema safely (supports @graph, flat single node, array, or empty/invalid JSON fallback)
 * - Preserves all manual edits (including manual FAQPage if explicitly added in seoJsonLdSchema)
 * - Automatically builds & merges FAQPage from blog.faqs into @graph when FAQs exist
 */
export function resolveInsightJsonLd(blog) {
  if (!blog) return null;

  const pageUrl = blog.seoCanonicalUrl
    ? toAbsoluteSiteUrl(blog.seoCanonicalUrl)
    : `${BASE_URL}/insights/${blog.slug || ""}`;

  const fallbackGraph = buildInsightAutoGraph({
    title: blog.title,
    headline: blog.seoMetaTitle || blog.title,
    description: blog.seoMetaDescription || blog.excerpt || "",
    slug: blog.slug,
    canonicalUrl: blog.seoCanonicalUrl,
    imageUrl: blog.coverImage ? toAbsoluteSiteUrl(blog.coverImage) : "",
    authorName:
      blog.customAuthor ||
      (blog.author ? `${blog.author.firstName || ""} ${blog.author.lastName || ""}`.trim() : "") ||
      "Subham Sarkar",
    category: blog.category || "",
    keywords: blog.seoMetaKeywords || "",
    datePublished: blog.createdAt ? formatKolkataIsoDate(blog.createdAt) : formatKolkataIsoDate(),
    dateModified: blog.updatedAt ? formatKolkataIsoDate(blog.updatedAt) : formatKolkataIsoDate(),
  });

  const faqNode = buildInsightFaqSchema(blog.faqs, pageUrl);

  let parsed = null;
  if (blog.seoJsonLdSchema && typeof blog.seoJsonLdSchema === "string" && blog.seoJsonLdSchema.trim()) {
    try {
      parsed = JSON.parse(blog.seoJsonLdSchema);
    } catch {
      parsed = null;
    }
  }

  // No valid custom/saved schema -> use generated @graph + optional FAQPage
  if (!parsed || typeof parsed !== "object") {
    if (faqNode) {
      fallbackGraph["@graph"].push(faqNode);
    }
    return fallbackGraph;
  }

  // Normalize saved schema into a @graph array when merging FAQPage, or keep intact
  if (Array.isArray(parsed["@graph"])) {
    const graphNodes = [...parsed["@graph"]];
    if (faqNode && !hasNodeType(graphNodes, "FAQPage")) {
      graphNodes.push(faqNode);
    }
    return {
      "@context": parsed["@context"] || "https://schema.org",
      "@graph": graphNodes,
    };
  }

  if (Array.isArray(parsed)) {
    const graphNodes = parsed.map((item) => {
      if (item && typeof item === "object" && "@context" in item) {
        const copy = { ...item };
        delete copy["@context"];
        return copy;
      }
      return item;
    });
    if (faqNode && !hasNodeType(graphNodes, "FAQPage")) {
      graphNodes.push(faqNode);
    }
    return {
      "@context": "https://schema.org",
      "@graph": graphNodes,
    };
  }

  // Single flat object (e.g. legacy @type: "Article")
  if (faqNode && !hasNodeType([parsed], "FAQPage")) {
    const singleNode = { ...parsed };
    const context = singleNode["@context"] || "https://schema.org";
    delete singleNode["@context"];
    return {
      "@context": context,
      "@graph": [singleNode, faqNode],
    };
  }

  return parsed;
}
