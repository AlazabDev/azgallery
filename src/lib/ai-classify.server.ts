// Server-only helper: classifies gallery images through Lovable AI Gateway.
// Client bundles must never import this file (*.server.* is server-only).
import { createOpenAI } from "@ai-sdk/openai";
import { streamText, Output, NoObjectGeneratedError, type ModelMessage } from "ai";
import { z } from "zod";

const LOVABLE_AIG_RUN_ID_HEADER = "X-Lovable-AIG-Run-ID";
const GATEWAY_URL = "https://ai.gateway.lovable.dev/v1";
const MODEL_ID = "openai/gpt-6-astra";

export function createLovableAiGatewayRunIdFetch(initialRunId?: string) {
  let runId = initialRunId?.trim() || undefined;
  return {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      if (runId && !headers.has(LOVABLE_AIG_RUN_ID_HEADER)) {
        headers.set(LOVABLE_AIG_RUN_ID_HEADER, runId);
      }
      const response = await fetch(input, { ...init, headers });
      runId = runId ?? (response.headers.get(LOVABLE_AIG_RUN_ID_HEADER)?.trim() || undefined);
      return response;
    },
  };
}

// Strict-compatible schema: single object root, every property required,
// optional values nullable, no additional properties, no bounded numbers.
const suggestionSchema = z.object({
  overall: z.object({
    project_type: z.string().nullable(),
    architectural_style: z.string().nullable(),
    unit_type: z.string().nullable(),
    confidence: z.string().nullable(),
    notes: z.string().nullable(),
  }),
  images: z.array(
    z.object({
      index: z.number(),
      caption: z.string().nullable(),
    }),
  ),
});

export type ClassificationResult = z.infer<typeof suggestionSchema>;

const SYSTEM_PROMPT = `أنت خبير معماري مصري متخصص في مراجعة وتصنيف مشروعات البناء والمقاولات. تحلل الصور المرسلة (مواقع بناء، واجهات، عروض معمارية) وتقترح التصنيف المناسب لكل مشروع.
التصنيفات المتاحة فقط:
- استخدام المشروع (project_type): سكني، تجاري، إداري، ضيافة.
- الطراز المعماري (architectural_style): مودرن، كلاسيك، نيو كلاسيك، أندلسي.
- نوع الوحدة (unit_type): فيلا، شقة، دوبلكس، بنتهاوس، مكتب، محل.
القواعد:
- استخدم null عندما لا تثق في التصنيف؛ null تعني "غير متأكد" وليست فئة صحيحة. لا تخترع فئات جديدة.
- confidence: "high" عندما تكون الصور واضحة ومتسقة، "medium" أو "low" حسب اليقين.
- notes: ملاحظة واحدة قصيرة بالعربية تشرح سبب التصنيف (سطر واحد).
- لكل صورة (بالترتيب من 1) اكتب caption عربيًا موجزًا (أقل من 12 كلمة) يصف محتواها مثل: واجهة المبنى، الردهة، أعمال الحفر، التشطيبات النهائية.
- أرجع النتيجة بصيغة JSON مطابقة للمخطط المطلوب فقط.`;

function shrinkImageUrl(url: string) {
  const marker = "/upload/";
  if (!url.includes(marker)) return url;
  return url.replace(marker, `${marker}f_auto,q_auto,c_limit,w_1024/`);
}

function safeAiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const short = raw.replace(/\s+/g, " ").slice(0, 300);
  return `تعذر تحليل الصور: ${short}`;
}

export async function classifyProjectImages(imageUrls: string[]): Promise<ClassificationResult> {
  const apiKey = process.env.LOVABLE_API_KEY;
  if (!apiKey) throw new Error("إعدادات الذكاء الاصطناعي غير مكتملة على الخادم (LOVABLE_API_KEY).");

  const runIdFetch = createLovableAiGatewayRunIdFetch();
  const provider = createOpenAI({
    baseURL: GATEWAY_URL,
    apiKey,
    headers: { "Lovable-API-Key": apiKey, "X-Lovable-AIG-SDK": "vercel-ai-sdk" },
    fetch: runIdFetch.fetch,
  });

  const countLine = `عدد الصور: ${imageUrls.length}. صُغ caption لكل صورة بالترتيب من 1 إلى ${imageUrls.length}.`;
  const content: (ModelMessage & { content: unknown }) extends never ? never : [
    { type: "text"; text: string },
    ...Array<{ type: "image"; image: URL }>,
  ] = [
    { type: "text", text: `حلل صور المشروع التالية واقترح التصنيفات المناسبة.\n${countLine}` },
    ...imageUrls.map((url) => ({ type: "image" as const, image: new URL(shrinkImageUrl(url)) })),
  ];
  const messages: ModelMessage[] = [{ role: "user", content }];

  const result = streamText({
    model: provider.responses(MODEL_ID),
    instructions: SYSTEM_PROMPT,
    messages,
    maxRetries: 0,
    output: Output.object({ schema: suggestionSchema, name: "gallery_classification" }),
    providerOptions: {
      openai: {
        store: false,
        forceReasoning: true,
        reasoningEffort: "low",
        reasoningSummary: "auto",
        include: ["reasoning.encrypted_content"],
      },
    },
  });

  try {
    return await result.output;
  } catch (err) {
    if (err instanceof NoObjectGeneratedError) {
      throw new Error("تعذر الحصول على نتيجة تحليل صحيحة. جرّب عددًا أقل من الصور أو صورًا أوضح.");
    }
    throw new Error(safeAiError(err));
  }
}
