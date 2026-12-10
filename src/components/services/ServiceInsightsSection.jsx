import { prisma } from "@/lib/prisma";
import { parseAssignedServices } from "@/data/serviceOptions";
import InsightsShowcaseSection from "@/components/insights/InsightsShowcaseSection";

export default async function ServiceInsightsSection({
  serviceKeys,
  serviceName = "Software",
  eyebrow = "RELATED FOUNDER GUIDES",
  tag = "[SERVICE-INSIGHTS]",
  title,
  description,
  limit = 3,
}) {
  const normalizedTargets = Array.isArray(serviceKeys)
    ? serviceKeys.map((k) => String(k).trim().toLowerCase()).filter(Boolean)
    : [String(serviceKeys || "").trim().toLowerCase()].filter(Boolean);

  if (normalizedTargets.length === 0) return null;

  let matchingPosts = [];
  try {
    const publishedPosts = await prisma.insight.findMany({
      where: { isPublished: true },
      select: {
        id: true,
        title: true,
        slug: true,
        excerpt: true,
        coverImage: true,
        coverImageAlt: true,
        category: true,
        readTime: true,
        createdAt: true,
        assignedServices: true,
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    matchingPosts = publishedPosts
      .filter((post) => {
        const assigned = parseAssignedServices(post.assignedServices);
        return assigned.some((key) => normalizedTargets.includes(key));
      })
      .slice(0, limit);
  } catch (error) {
    console.error(`Failed to fetch insights for ${serviceName}:`, error);
  }

  // Strictly hide when 0 posts match this service (never fill with random unrelated posts)
  if (!matchingPosts || matchingPosts.length === 0) return null;

  return (
    <InsightsShowcaseSection
      id="service-insights"
      eyebrow={eyebrow}
      tag={tag}
      title={title || `Recent ${serviceName} Guides & Decisions`}
      description={
        description ||
        `Practical breakdowns, budgeting advice, and real implementation notes tailored to ${serviceName.toLowerCase()}.`
      }
      ctaLabel="All Service Guides"
      ctaHref="/insights"
      posts={matchingPosts}
    />
  );
}

