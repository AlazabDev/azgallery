import { createClient } from "@supabase/supabase-js";

const PROJECT_ID = process.env.PROJECT_ID || "c10ad000-0000-0000-0000-000000000001";
const PREFIX = process.env.CLOUDINARY_PREFIX || "";
const PHASE = process.env.IMAGE_PHASE || null; // start | execution | finishing | delivery | null
const CHUNK_SIZE = 400;
const DB_PAGE = 1000;
const MARKER = "/upload/";

function getCloudinaryConfig() {
  let cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  let apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  let apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
  const rawUrl = process.env.CLOUDINARY_URL?.trim();

  if ((!cloudName || !apiKey || !apiSecret) && rawUrl) {
    const cleaned = rawUrl.replace(/^["']|["']$/g, "");
    const m = cleaned.match(/^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/);
    if (m) {
      apiKey = apiKey || decodeURIComponent(m[1]);
      apiSecret = apiSecret || decodeURIComponent(m[2]);
      cloudName = cloudName || decodeURIComponent(m[3]);
    }
  }

  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error("Missing Cloudinary credentials.");
  }
  return { cloudName, apiKey, apiSecret };
}

function addCloudinaryTransform(url, transform) {
  if (!url.includes(MARKER)) return url;
  return url.replace(MARKER, `${MARKER}${transform}/`);
}

function isCloudinaryUrl(url) {
  return !!url && url.includes("res.cloudinary.com") && url.includes(MARKER);
}

function cloudinaryPublicId(url) {
  if (!url) return "";
  const trimmed = url.trim();
  if (!isCloudinaryUrl(trimmed)) return trimmed.split("?")[0];
  const afterUpload = trimmed.split("?")[0].split(MARKER)[1] ?? "";
  const parts = afterUpload.split("/").filter(Boolean);
  while (parts.length > 1 && /(^|,)[a-z]{1,3}_[^/]*/.test(parts[0]) && parts[0].includes("_")) {
    parts.shift();
  }
  if (parts.length > 1 && /^v\d+$/.test(parts[0])) parts.shift();
  return parts.join("/").replace(/\.[a-zA-Z0-9]+$/, "");
}

async function fetchExistingIds(supabase) {
  const existingIds = new Set();
  let maxSort = -1;

  for (let from = 0; ; from += DB_PAGE) {
    const { data, error } = await supabase
      .from("project_images")
      .select("image_url, sort_order")
      .eq("project_id", PROJECT_ID)
      .order("sort_order", { ascending: true })
      .range(from, from + DB_PAGE - 1);

    if (error) throw error;
    for (const row of data ?? []) {
      existingIds.add(cloudinaryPublicId(row.image_url));
      if (typeof row.sort_order === "number" && row.sort_order > maxSort) {
        maxSort = row.sort_order;
      }
    }
    if (!data || data.length < DB_PAGE) break;
  }

  return { existingIds, maxSort };
}

async function fetchAllCloudinaryResources({ cloudName, apiKey, apiSecret }) {
  const auth = `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString("base64")}`;
  const all = [];
  let cursor = null;
  let page = 0;

  do {
    page++;
    const params = new URLSearchParams({ max_results: "500", direction: "desc" });
    if (PREFIX) params.set("prefix", PREFIX);
    if (cursor) params.set("next_cursor", cursor);

    const res = await fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/resources/image/upload?${params}`,
      { headers: { Authorization: auth } },
    );
    const payload = await res.json();
    if (!res.ok) {
      throw new Error(payload?.error?.message || `Cloudinary failed (${res.status})`);
    }

    const resources = payload.resources ?? [];
    all.push(...resources);
    cursor = payload.next_cursor ?? null;
    console.log(`Page ${page}: +${resources.length} (total: ${all.length})${cursor ? " [more...]" : " [done]"}`);
  } while (cursor && page < 100);

  return all;
}

async function main() {
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!supabaseUrl || !serviceKey) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const cld = getCloudinaryConfig();

  const { existingIds, maxSort } = await fetchExistingIds(supabase);
  console.log(`Existing images in project: ${existingIds.size} (max sort_order: ${maxSort})`);

  const resources = await fetchAllCloudinaryResources(cld);

  const seen = new Set();
  const freshUrls = [];
  let skipped = 0;

  for (const r of resources) {
    const url = addCloudinaryTransform(r.secure_url, "f_auto,q_auto,c_limit,w_1800");
    const id = cloudinaryPublicId(url);
    if (!id || existingIds.has(id) || seen.has(id)) {
      skipped++;
      continue;
    }
    seen.add(id);
    freshUrls.push(url);
  }

  console.log(`Fresh to insert: ${freshUrls.length} | Skipped duplicates: ${skipped}`);
  if (freshUrls.length === 0) return;

  let inserted = 0;
  let nextSort = maxSort + 1;

  for (let i = 0; i < freshUrls.length; i += CHUNK_SIZE) {
    const slice = freshUrls.slice(i, i + CHUNK_SIZE);
    const rows = slice.map((image_url, idx) => ({
      project_id: PROJECT_ID,
      image_url,
      sort_order: nextSort + idx,
      phase: PHASE,
    }));

    const { error, count } = await supabase
      .from("project_images")
      .insert(rows, { count: "exact" });

    if (error) throw error;
    inserted += count ?? rows.length;
    nextSort += rows.length;
    console.log(`Inserted ${inserted}/${freshUrls.length}`);
  }

  console.log(`Done! Inserted: ${inserted}, Skipped: ${skipped}`);
}

main().catch((err) => {
  console.error("FAILED:", err.message);
  process.exit(1);
});
