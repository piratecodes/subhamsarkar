import Link from "next/link";
import Image from "next/image";
import { ArrowRight, Clock, FileText } from "lucide-react";

function formatShortDate(dateValue) {
  if (!dateValue) return "";
  try {
    return new Intl.DateTimeFormat("en-IN", {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(new Date(dateValue));
  } catch {
    return "";
  }
}

export function getSafeImageProps(rawSrc) {
  if (!rawSrc || typeof rawSrc !== "string") return null;
  const src = rawSrc.trim();
  if (!src) return null;

  if (src.startsWith("/") && !src.startsWith("//")) {
    return { src, unoptimized: false };
  }

  try {
    const parsed = new URL(src);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    const isCloudinary =
      parsed.protocol === "https:" &&
      parsed.hostname.toLowerCase() === "res.cloudinary.com";
    return { src, unoptimized: !isCloudinary };
  } catch {
    return null;
  }
}

export default function InsightsShowcaseSection({
  id = "insights-showcase",
  eyebrow = "PRACTICAL FOUNDER GUIDES",
  tag = "[LATEST-INSIGHTS]",
  title = "Software Guides for Growing Businesses",
  description = "Real cost breakdowns, build-vs-buy comparisons, and practical architecture notes to help founders make confident software decisions.",
  ctaLabel = "Explore All Guides",
  ctaHref = "/insights",
  posts = [],
}) {
  if (!Array.isArray(posts) || posts.length === 0) return null;

  const headingId = `${id}-heading`;

  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className="w-full container px-4 sm:px-6 lg:px-12 py-10 lg:py-12"
    >
      <div className="flex flex-col space-y-6">
        {/* Section Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2 font-display text-[11px] leading-4 tracking-[0.12em] font-semibold text-primary uppercase">
              <span>{eyebrow}</span>
              {tag && (
                <span className="text-secondary font-display text-[11px] leading-4 tracking-[0.04em] font-medium">
                  {tag}
                </span>
              )}
            </div>
            <h2
              id={headingId}
              className="font-display text-2xl sm:text-[32px] leading-[1.2] tracking-[-0.02em] font-medium text-on-surface"
            >
              {title}
            </h2>
            {description && (
              <p className="font-sans text-sm text-secondary leading-relaxed">
                {description}
              </p>
            )}
          </div>

          <Link
            href={ctaHref}
            className="inline-flex items-center gap-2 font-display text-[11px] leading-4 tracking-[0.12em] font-semibold uppercase text-primary hover:text-primary-container transition-colors shrink-0"
          >
            <span>{ctaLabel}</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>

        {/* Insights Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {posts.map((post, idx) => {
            const publishedLabel = formatShortDate(post.createdAt);
            const postHref = post.slug ? `/insights/${post.slug}` : "/insights";
            const safeImage = getSafeImageProps(post.coverImage);
            return (
              <article
                key={post.id || post.slug || idx}
                className="group bg-surface-container-low/75 rounded-2xl overflow-hidden border border-outline/10 shadow-sm hover:shadow-xl hover:border-primary/30 transition-all duration-300 flex flex-col"
              >
                {/* Full Uncropped 1200x630 Frame */}
                <Link
                  href={postHref}
                  className="relative w-full aspect-1200/630 bg-surface-container-lowest/80 border-b border-outline/10 overflow-hidden shrink-0 block"
                >
                  {safeImage ? (
                    <Image
                      src={safeImage.src}
                      alt={post.coverImageAlt || post.title || "Insight cover"}
                      fill
                      unoptimized={safeImage.unoptimized}
                      sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
                      className="object-contain transition-transform duration-500 group-hover:scale-[1.02]"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-surface-container/60 text-primary/40">
                      <FileText className="w-8 h-8" />
                    </div>
                  )}
                </Link>

                {/* Card Body */}
                <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-wider text-secondary">
                      <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20 font-semibold truncate max-w-[160px]">
                        {post.category || "Architecture"}
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-secondary/90">
                        <Clock className="w-3 h-3 text-primary/70" />
                        {post.readTime || "5 Min"}
                        {publishedLabel ? ` · ${publishedLabel}` : ""}
                      </span>
                    </div>

                    <h3 className="font-display text-lg font-semibold leading-snug text-on-surface group-hover:text-primary transition-colors line-clamp-2">
                      <Link href={postHref}>
                        {post.title}
                      </Link>
                    </h3>

                    {post.excerpt && (
                      <p className="font-sans text-xs sm:text-[13px] text-secondary leading-relaxed line-clamp-2">
                        {post.excerpt}
                      </p>
                    )}
                  </div>

                  <div className="pt-3 border-t border-outline/10 flex items-center justify-between">
                    <Link
                      href={postHref}
                      className="inline-flex items-center gap-1.5 font-display text-[11px] font-semibold uppercase tracking-[0.1em] text-primary group-hover:gap-2.5 transition-all"
                    >
                      <span>Read Full Guide</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}

