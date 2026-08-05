/**
 * Cloudinary responsive image helpers.
 * Injects transformations into any Cloudinary "/upload/" URL to:
 *   - auto-select the best format (WebP/AVIF) via f_auto
 *   - auto-compress with q_auto
 *   - resize/crop for the target width
 * Generates srcSet for responsive delivery across devices.
 * Non-Cloudinary URLs are returned as-is.
 */

const MARKER = "/upload/";

export function isCloudinaryUrl(url: string | null | undefined): boolean {
  return !!url && url.includes("res.cloudinary.com") && url.includes(MARKER);
}

export function cldTransform(url: string | null | undefined, transform: string): string {
  if (!url) return "";
  if (!isCloudinaryUrl(url)) return url;
  return url.replace(MARKER, `${MARKER}${transform}/`);
}

/** Sizes tuned for common device breakpoints. */
export const RESPONSIVE_WIDTHS = [320, 480, 640, 768, 1024, 1280, 1600, 1920] as const;
export const THUMB_WIDTHS = [160, 240, 360, 480] as const;

type Mode = "limit" | "fill";

function buildTransform(width: number, mode: Mode, height?: number) {
  const crop = mode === "fill" ? "c_fill,g_auto" : "c_limit";
  const h = height ? `,h_${height}` : "";
  return `f_auto,q_auto,${crop},w_${width}${h},dpr_auto`;
}

export interface ResponsiveImage {
  src: string;
  srcSet: string;
  sizes: string;
}

/** Large display image (main viewer, lightbox). */
export function responsiveImage(
  url: string | null | undefined,
  opts: { sizes?: string; widths?: readonly number[] } = {},
): ResponsiveImage {
  const widths = opts.widths ?? RESPONSIVE_WIDTHS;
  const sizes = opts.sizes ?? "(max-width: 768px) 100vw, (max-width: 1280px) 90vw, 1280px";
  if (!url || !isCloudinaryUrl(url)) {
    return { src: url ?? "", srcSet: "", sizes };
  }
  const srcSet = widths
    .map((w) => `${cldTransform(url, buildTransform(w, "limit"))} ${w}w`)
    .join(", ");
  const src = cldTransform(url, buildTransform(widths[Math.floor(widths.length / 2)], "limit"));
  return { src, srcSet, sizes };
}

/** Square thumbnail (grid/strip). */
export function responsiveThumbnail(
  url: string | null | undefined,
  opts: { size?: number; sizes?: string; widths?: readonly number[] } = {},
): ResponsiveImage {
  const size = opts.size ?? 240;
  const widths = opts.widths ?? THUMB_WIDTHS;
  const sizes = opts.sizes ?? `${size}px`;
  if (!url || !isCloudinaryUrl(url)) {
    return { src: url ?? "", srcSet: "", sizes };
  }
  const srcSet = widths
    .map((w) => `${cldTransform(url, buildTransform(w, "fill", w))} ${w}w`)
    .join(", ");
  const src = cldTransform(url, buildTransform(size, "fill", size));
  return { src, srcSet, sizes };
}

/** LQIP placeholder (tiny blurred). */
export function lqipUrl(url: string | null | undefined): string {
  return cldTransform(url, "f_auto,q_auto:low,w_32,e_blur:400");
}

/**
 * Extracts the Cloudinary public_id from a delivery URL (without extension).
 * Strips transformation and version segments. Falls back to the normalized URL
 * for non-Cloudinary sources so it can still be used as a dedupe key.
 */
export function cloudinaryPublicId(url: string | null | undefined): string {
  if (!url) return "";
  const trimmed = url.trim();
  if (!isCloudinaryUrl(trimmed)) return trimmed.split("?")[0];
  const afterUpload = trimmed.split("?")[0].split(MARKER)[1] ?? "";
  const parts = afterUpload.split("/").filter(Boolean);
  // drop leading transformation segments (contain "_" params like f_auto,q_auto)
  while (parts.length > 1 && /(^|,)[a-z]{1,3}_[^/]*/.test(parts[0]) && parts[0].includes("_")) {
    parts.shift();
  }
  if (parts.length > 1 && /^v\d+$/.test(parts[0])) parts.shift();
  const path = parts.join("/");
  return path.replace(/\.[a-zA-Z0-9]+$/, "");
}
