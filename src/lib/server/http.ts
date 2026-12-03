import type { ZodType } from "zod";
import { AppError } from "../errors";
import { idSchema, type Generation, type GenerationEvent, type GenerationStage } from "../contracts";

export function responseData<T>(data: T, status = 200) {
  return Response.json({ data }, { status, headers: { "Cache-Control": "no-store" } });
}

function formatError(error: unknown) {
  if (error instanceof AppError) {
    return { status: error.status, error: { code: error.code, message: error.message } };
  }

  console.error("API request failed", error);
  return {
    status: 500,
    error: { code: "INTERNAL_ERROR", message: "操作失败，请重试或检查服务端日志。" },
  };
}

export function responseError(error: unknown) {
  const detail = formatError(error);
  return Response.json({ error: detail.error }, {
    status: detail.status,
    headers: { "Cache-Control": "no-store" },
  });
}

export function validate<T>(schema: ZodType<T>, data: unknown) {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new AppError(400, "INVALID_INPUT", parsed.error.issues[0]?.message || "请求参数不正确。");
  }
  return parsed.data;
}

export type IdContext = { params: Promise<{ id: string }> };

export async function routeId(context: IdContext) {
  return validate(idSchema, (await context.params).id);
}

export function readAssetDraft(request: Request) {
  const value = request.headers.get("X-Asset-Draft");
  return value === null ? undefined : validate(idSchema, value).toLowerCase();
}

export function checkOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return;
  const receiving = new URL(request.url);
  const host = request.headers.get("host");
  // Next may normalize the internal URL to localhost while the browser uses 127.0.0.1.
  if (host) receiving.host = host;
  if (origin !== receiving.origin) {
    throw new AppError(403, "INVALID_ORIGIN", "请在当前工作台页面发起操作。");
  }
}

async function parseBody<T>(
  request: Request,
  maxBytes: number,
  mediaType: string,
  parse: (body: Response) => Promise<T>,
) {
  const contentType = request.headers.get("content-type") || "";
  if (contentType.split(";")[0].trim().toLowerCase() !== mediaType) {
    throw new AppError(415, "UNSUPPORTED_TYPE", "请求内容格式不符合接口要求。");
  }

  const tooBig = new AppError(413, "REQUEST_TOO_LARGE", "请求太大，请减少文件数量或缩小文件。");
  const declaredBytes = Number(request.headers.get("content-length"));
  if (declaredBytes > maxBytes) throw tooBig;
  if (!request.body) throw new AppError(400, "INVALID_BODY", "请求内容为空。");

  let bytes = 0;
  const stream = request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > maxBytes) {
        controller.error(tooBig);
      } else {
        controller.enqueue(chunk);
      }
    },
  }));

  try {
    return await parse(new Response(stream, { headers: { "Content-Type": contentType } }));
  } catch {
    if (bytes > maxBytes) throw tooBig;
    throw new AppError(400, "INVALID_BODY", "请求内容无法读取，请检查格式。");
  }
}

export function readJson(request: Request): Promise<unknown> {
  return parseBody(request, 128 * 1024, "application/json", (body) => body.json());
}

export function readForm(request: Request, maxBytes: number) {
  return parseBody(request, maxBytes, "multipart/form-data", (body) => body.formData());
}

export function generationStream(work: (progress: (stage: GenerationStage) => void) => Promise<Generation>) {
  const encoder = new TextEncoder();
  let open = true;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: GenerationEvent) => {
        if (open) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };

      try {
        const data = await work((stage) => send({ type: "progress", stage }));
        send({ type: "result", data });
      } catch (error) {
        send({ type: "error", error: formatError(error).error });
      } finally {
        if (open) controller.close();
      }
    },
    cancel() {
      // The generation and usage accounting can finish even after the client leaves.
      open = false;
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
