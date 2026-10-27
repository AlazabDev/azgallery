import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { cloudinaryPublicId } from "@/lib/cloudinary-image";


function fail(msg: string, err: unknown): never {
  console.error(`[AzGallery admin] ${msg}`, err);
  throw new Error(msg);
}

function requireAdmin(adminKey: string) {
  if (adminKey !== process.env.AZGALLERY_ADMIN_KEY) throw new Error("Unauthorized.");
}

const keyInput = z.object({ adminKey: z.string().min(8) });

export const adminVerify = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => keyInput.parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.adminKey);
    return { ok: true };
  });

export const adminOverview = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => keyInput.parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.adminKey);
    const { supabaseAdmin: _sa } = await import("@/integrations/supabase/client.server"); const supabaseAdmin: any = _sa;
    const [{ count: projectCount }, { count: publicCount }, { count: imageCount }, { count: openComments }, { count: totalComments }] = await Promise.all([
      supabaseAdmin.from("projects").select("*", { count: "exact", head: true }),
      supabaseAdmin.from("projects").select("*", { count: "exact", head: true }).eq("is_public", true),
      supabaseAdmin.from("project_images").select("*", { count: "exact", head: true }),
      supabaseAdmin.from("image_comments").select("*", { count: "exact", head: true }).eq("status", "open"),
      supabaseAdmin.from("image_comments").select("*", { count: "exact", head: true }),
    ]);
    return {
      projectCount: projectCount ?? 0,
      publicCount: publicCount ?? 0,
      privateCount: (projectCount ?? 0) - (publicCount ?? 0),
      imageCount: imageCount ?? 0,
      openComments: openComments ?? 0,
      totalComments: totalComments ?? 0,
    };
  });

export const adminListProjects = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => keyInput.parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.adminKey);
    const { supabaseAdmin: _sa } = await import("@/integrations/supabase/client.server"); const supabaseAdmin: any = _sa;
    const { data: projects, error } = await supabaseAdmin
      .from("projects")
      .select("id, slug, name, description, location, cover_image_url, project_type, architectural_style, unit_type, is_public, created_at, updated_at")
      .order("created_at", { ascending: false });
    if (error) fail("Unable to load projects.", error);

    const ids = (projects ?? []).map((p) => p.id);
    const counts: Record<string, { images: number; open: number }> = {};
    if (ids.length) {
      const [{ data: imgs }, { data: cmts }] = await Promise.all([
        supabaseAdmin.from("project_images").select("project_id").in("project_id", ids),
        supabaseAdmin.from("image_comments").select("project_id, status").in("project_id", ids),
      ]);
      imgs?.forEach((r) => {
        counts[r.project_id] = counts[r.project_id] ?? { images: 0, open: 0 };
        counts[r.project_id].images++;
      });
      cmts?.forEach((r) => {
        counts[r.project_id] = counts[r.project_id] ?? { images: 0, open: 0 };
        if (r.status === "open") counts[r.project_id].open++;
      });
    }
    return {
      projects: (projects ?? []).map((p) => ({
        ...p,
        image_count: counts[p.id]?.images ?? 0,
        open_comments: counts[p.id]?.open ?? 0,
      })),
    };
  });

const projectInput = z.object({
  adminKey: z.string().min(8),
  id: z.string().uuid().optional(),
  slug: z.string().trim().min(1).max(120).regex(/^[a-z0-9-]+$/i),
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional().nullable(),
  location: z.string().trim().max(200).optional().nullable(),
  cover_image_url: z.string().trim().max(1000).optional().nullable(),
  project_type: z.string().trim().max(80).optional().nullable(),
  architectural_style: z.string().trim().max(80).optional().nullable(),
  unit_type: z.string().trim().max(80).optional().nullable(),
  is_public: z.boolean(),
});

export const adminUpsertProject = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => projectInput.parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.adminKey);
    const { supabaseAdmin: _sa } = await import("@/integrations/supabase/client.server"); const supabaseAdmin: any = _sa;
    const row = {
      slug: data.slug,
      name: data.name,
      description: data.description || null,
      location: data.location || null,
      cover_image_url: data.cover_image_url || null,
      project_type: data.project_type || null,
      architectural_style: data.architectural_style || null,
      unit_type: data.unit_type || null,
      is_public: data.is_public,
      updated_at: new Date().toISOString(),
    };
    if (data.id) {
      const { data: p, error } = await supabaseAdmin
        .from("projects").update(row).eq("id", data.id).select().single();
      if (error) fail("Unable to update project.", error);
      return { project: p };
    }
    const { data: p, error } = await supabaseAdmin
      .from("projects").insert(row).select().single();
    if (error) fail("Unable to create project.", error);
    return { project: p };
  });

export const adminDeleteProject = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ adminKey: z.string().min(8), id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.adminKey);
    const { supabaseAdmin: _sa } = await import("@/integrations/supabase/client.server"); const supabaseAdmin: any = _sa;
    await supabaseAdmin.from("image_comments").delete().eq("project_id", data.id);
    await supabaseAdmin.from("project_images").delete().eq("project_id", data.id);
    const { error } = await supabaseAdmin.from("projects").delete().eq("id", data.id);
    if (error) fail("Unable to delete project.", error);
    return { ok: true };
  });

export const adminListImages = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ adminKey: z.string().min(8), projectId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.adminKey);
    const { supabaseAdmin: _sa } = await import("@/integrations/supabase/client.server"); const supabaseAdmin: any = _sa;
    const { data: images, error } = await supabaseAdmin
      .from("project_images")
      .select("id, project_id, image_url, caption, sort_order, captured_at, phase, created_at")
      .eq("project_id", data.projectId)
      .order("sort_order", { ascending: true });
    if (error) fail("Unable to load images.", error);
    return { images: images ?? [] };
  });

const imageInput = z.object({
  adminKey: z.string().min(8),
  id: z.string().uuid().optional(),
  project_id: z.string().uuid(),
  image_url: z.string().trim().min(1).max(1000),
  caption: z.string().trim().max(500).optional().nullable(),
  sort_order: z.number().int().min(0).max(99999).default(0),
  phase: z.enum(["start", "execution", "finishing", "delivery"]).optional().nullable(),
  captured_at: z.string().optional().nullable(),
});

export const adminUpsertImage = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => imageInput.parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.adminKey);
    const { supabaseAdmin: _sa } = await import("@/integrations/supabase/client.server"); const supabaseAdmin: any = _sa;
    const row = {
      project_id: data.project_id,
      image_url: data.image_url,
      caption: data.caption || null,
      sort_order: data.sort_order,
      phase: data.phase || null,
      captured_at: data.captured_at || null,
    };
    if (data.id) {
      const { data: img, error } = await supabaseAdmin
        .from("project_images").update(row).eq("id", data.id).select().single();
      if (error) fail("Unable to update image.", error);
      return { image: img };
    }
    const { data: img, error } = await supabaseAdmin
      .from("project_images").insert(row).select().single();
    if (error) fail("Unable to add image.", error);
    return { image: img };
  });

export const adminDeleteImage = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ adminKey: z.string().min(8), id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.adminKey);
    const { supabaseAdmin: _sa } = await import("@/integrations/supabase/client.server"); const supabaseAdmin: any = _sa;
    await supabaseAdmin.from("image_comments").delete().eq("image_id", data.id);
    const { error } = await supabaseAdmin.from("project_images").delete().eq("id", data.id);
    if (error) fail("Unable to delete image.", error);
    return { ok: true };
  });

export const adminBulkImportImages = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({
    adminKey: z.string().min(8),
    projectId: z.string().uuid(),
    urls: z.array(z.string().trim().min(1)).min(1).max(500),
    phase: z.enum(["start", "execution", "finishing", "delivery"]).optional().nullable(),
  }).parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.adminKey);
    const { supabaseAdmin: _sa } = await import("@/integrations/supabase/client.server"); const supabaseAdmin: any = _sa;

    // Existing public_ids in this project (paged, to cover large galleries)
    const existingIds = new Set<string>();
    let maxSort = -1;
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
      const { data: page, error: readError } = await supabaseAdmin
        .from("project_images")
        .select("image_url, sort_order")
        .eq("project_id", data.projectId)
        .order("sort_order", { ascending: true })
        .range(from, from + PAGE - 1);
      if (readError) fail("Unable to read existing images.", readError);
      for (const row of page ?? []) {
        existingIds.add(cloudinaryPublicId(row.image_url));
        if (typeof row.sort_order === "number" && row.sort_order > maxSort) maxSort = row.sort_order;
      }
      if (!page || page.length < PAGE) break;
    }

    const seen = new Set<string>();
    const fresh: string[] = [];
    let skipped = 0;
    for (const url of data.urls) {
      const id = cloudinaryPublicId(url);
      if (!id || existingIds.has(id) || seen.has(id)) { skipped++; continue; }
      seen.add(id);
      fresh.push(url);
    }
    if (fresh.length === 0) return { inserted: 0, skipped };

    const start = maxSort + 1;
    const rows = fresh.map((url, i) => ({
      project_id: data.projectId,
      image_url: url,
      sort_order: start + i,
      phase: data.phase || null,
    }));
    const { error, count } = await supabaseAdmin.from("project_images").insert(rows, { count: "exact" });
    if (error) fail("Unable to bulk import.", error);
    return { inserted: count ?? rows.length, skipped };
  });


type CloudinaryResource = {
  public_id: string;
  secure_url: string;
  folder?: string;
  filename?: string;
  format?: string;
  width?: number;
  height?: number;
  bytes?: number;
  created_at?: string;
};

const cloudinaryListInput = z.object({
  adminKey: z.string().min(8),
  prefix: z.string().trim().max(300).optional().default(""),
  maxResults: z.number().int().min(1).max(500).optional().default(100),
  cursor: z.string().trim().max(500).optional().nullable(),
});

function requireCloudinaryConfig() {
  let cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  let apiKey = process.env.CLOUDINARY_API_KEY;
  let apiSecret = process.env.CLOUDINARY_API_SECRET;
  const url = process.env.CLOUDINARY_URL;
  if ((!cloudName || !apiKey || !apiSecret) && url) {
    const m = url.match(/^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/);
    if (m) {
      apiKey = apiKey || m[1];
      apiSecret = apiSecret || m[2];
      cloudName = cloudName || m[3];
    }
  }
  const missing = [
    ...(!cloudName ? ["CLOUDINARY_CLOUD_NAME"] : []),
    ...(!apiKey ? ["CLOUDINARY_API_KEY"] : []),
    ...(!apiSecret ? ["CLOUDINARY_API_SECRET"] : []),
  ];
  if (missing.length) throw new Error(`Cloudinary غير مضبوط. أضف CLOUDINARY_URL أو (${missing.join(", ")}).`);
  return { cloudName: cloudName!, apiKey: apiKey!, apiSecret: apiSecret! };
}

function addCloudinaryTransform(url: string, transform: string) {
  const marker = "/upload/";
  if (!url.includes(marker)) return url;
  return url.replace(marker, `${marker}${transform}/`);
}

export const adminListCloudinaryImages = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => cloudinaryListInput.parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.adminKey);
    const { cloudName, apiKey, apiSecret } = requireCloudinaryConfig();
    const params = new URLSearchParams({
      max_results: String(data.maxResults),
      direction: "desc",
    });
    if (data.prefix) params.set("prefix", data.prefix);
    if (data.cursor) params.set("next_cursor", data.cursor);

    const response = await fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/resources/image/upload?${params.toString()}`,
      {
        headers: {
          Authorization: `Basic ${btoa(`${apiKey}:${apiSecret}`)}`,
        },
      },
    );

    const payload = await response.json() as {
      resources?: CloudinaryResource[];
      next_cursor?: string;
      error?: { message?: string };
    };

    if (!response.ok) {
      throw new Error(payload.error?.message || `Cloudinary request failed with status ${response.status}.`);
    }

    const images = (payload.resources ?? []).map((resource) => {
      const filename = resource.filename || resource.public_id.split("/").pop() || resource.public_id;
      return {
        public_id: resource.public_id,
        filename,
        folder: resource.folder ?? "",
        original_url: resource.secure_url,
        display_url: addCloudinaryTransform(resource.secure_url, "f_auto,q_auto,c_limit,w_1800"),
        thumbnail_url: addCloudinaryTransform(resource.secure_url, "f_auto,q_auto,c_fill,w_360,h_360"),
        format: resource.format ?? "",
        width: resource.width ?? null,
        height: resource.height ?? null,
        bytes: resource.bytes ?? null,
        created_at: resource.created_at ?? null,
      };
    });

    return { images, nextCursor: payload.next_cursor ?? null };
  });

export const adminListComments = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({
    adminKey: z.string().min(8),
    status: z.enum(["open", "resolved", "all"]).default("all"),
  }).parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.adminKey);
    const { supabaseAdmin: _sa } = await import("@/integrations/supabase/client.server"); const supabaseAdmin: any = _sa;
    let q = supabaseAdmin.from("image_comments")
      .select("id, image_id, project_id, visitor_name, visitor_phone, comment_text, position_x, position_y, status, created_at, projects!inner(name, slug)")
      .order("created_at", { ascending: false })
      .limit(200);
    if (data.status !== "all") q = q.eq("status", data.status);
    const { data: comments, error } = await q;
    if (error) fail("Unable to load comments.", error);
    return { comments: comments ?? [] };
  });

export const adminSetCommentStatus = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({
    adminKey: z.string().min(8),
    id: z.string().uuid(),
    status: z.enum(["open", "resolved"]),
  }).parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.adminKey);
    const { supabaseAdmin: _sa } = await import("@/integrations/supabase/client.server"); const supabaseAdmin: any = _sa;
    const { error } = await supabaseAdmin.from("image_comments").update({ status: data.status }).eq("id", data.id);
    if (error) fail("Unable to update comment.", error);
    return { ok: true };
  });

export const adminDeleteComment = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ adminKey: z.string().min(8), id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.adminKey);
    const { supabaseAdmin: _sa } = await import("@/integrations/supabase/client.server"); const supabaseAdmin: any = _sa;
    const { error } = await supabaseAdmin.from("image_comments").delete().eq("id", data.id);
    if (error) fail("Unable to delete comment.", error);
    return { ok: true };
  });

/* ----------------------------- AI CLASSIFICATION ----------------------------- */
const classifyInput = z.object({
  adminKey: z.string().min(8),
  projectId: z.string().uuid(),
  imageIds: z.array(z.string().uuid()).min(1).max(10),
});

export const adminClassifyImages = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => classifyInput.parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.adminKey);
    const { supabaseAdmin: _sa } = await import("@/integrations/supabase/client.server"); const supabaseAdmin: any = _sa;
    const { data: rows, error } = await supabaseAdmin
      .from("project_images")
      .select("id, image_url")
      .eq("project_id", data.projectId)
      .in("id", data.imageIds)
      .order("sort_order", { ascending: true });
    if (error) fail("Unable to load images.", error);
    const list = rows ?? [];
    if (list.length === 0) return { overall: null, suggestions: [] };

    const { classifyProjectImages } = await import("@/lib/ai-classify.server");
    const result = await classifyProjectImages(list.map((r: { image_url: string }) => r.image_url));
    return {
      overall: result.overall,
      suggestions: list.map((row: { id: string; image_url: string }, i: number) => ({
        id: row.id,
        image_url: row.image_url,
        caption: result.images.find((s) => s.index === i + 1)?.caption ?? null,
      })),
    };
  });

const applyClassificationInput = z.object({
  adminKey: z.string().min(8),
  projectId: z.string().uuid(),
  project_type: z.string().trim().max(80).nullable(),
  architectural_style: z.string().trim().max(80).nullable(),
  unit_type: z.string().trim().max(80).nullable(),
});

export const adminApplySuggestedClassification = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => applyClassificationInput.parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.adminKey);
    const { supabaseAdmin: _sa } = await import("@/integrations/supabase/client.server"); const supabaseAdmin: any = _sa;
    const { error } = await supabaseAdmin
      .from("projects")
      .update({
        project_type: data.project_type,
        architectural_style: data.architectural_style,
        unit_type: data.unit_type,
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.projectId);
    if (error) fail("Unable to apply classification.", error);
    return { ok: true };
  });

/* ----------------------------- SETTINGS ----------------------------- */

const settingsSchema = z.object({
  adminKey: z.string().min(8),
  comments_enabled: z.boolean(),
  positional_comments_enabled: z.boolean(),
  require_visitor_phone: z.boolean(),
  default_grid_columns: z.number().int().min(1).max(8),
  lightbox_autoplay: z.boolean(),
  lightbox_show_thumbnails: z.boolean(),
  show_phase_badges: z.boolean(),
  show_capture_date: z.boolean(),
  gallery_intro: z.string().max(2000).nullable().optional(),
});

export const adminGetSettings = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => keyInput.parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.adminKey);
    const { supabaseAdmin: _sa } = await import("@/integrations/supabase/client.server"); const supabaseAdmin: any = _sa;
    const { data: settings, error } = await supabaseAdmin
      .from("gallery_settings").select("*").eq("id", "default").maybeSingle();
    if (error) fail("Unable to load settings.", error);
    return { settings };
  });

export const adminUpdateSettings = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => settingsSchema.parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.adminKey);
    const { adminKey: _k, ...patch } = data;
    const { supabaseAdmin: _sa } = await import("@/integrations/supabase/client.server"); const supabaseAdmin: any = _sa;
    const { data: settings, error } = await supabaseAdmin
      .from("gallery_settings")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", "default")
      .select("*")
      .single();
    if (error) fail("Unable to update settings.", error);
    return { settings };
  });

export const getGallerySettings = createServerFn({ method: "GET" }).handler(async () => {
  const { supabaseAdmin: _sa } = await import("@/integrations/supabase/client.server"); const supabaseAdmin: any = _sa;
  const { data: settings } = await supabaseAdmin
    .from("gallery_settings").select("*").eq("id", "default").maybeSingle();
  return { settings };
});
