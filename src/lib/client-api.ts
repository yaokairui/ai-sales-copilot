import type { ApiError, Generation, GenerationEvent, GenerationStage } from "./contracts";

type Envelope<T> = { data: T } | { error: ApiError };

export class ApiRequestError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
  }
}

async function readEnvelope<T>(response: Response): Promise<T> {
  const content = await response.json().catch(() => null) as Envelope<T> | null;
  if (content && "error" in content) throw new ApiRequestError(content.error.code, content.error.message);
  if (!response.ok || !content || !("data" in content)) {
    throw new Error(`请求失败（${response.status}），请重试。`);
  }
  return content.data;
}

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  return readEnvelope<T>(await fetch(path, { cache: "no-store", ...options }));
}

export function jsonRequest(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export async function runGeneration(
  path: string,
  body: unknown,
  onProgress: (stage: GenerationStage) => void,
  signal?: AbortSignal,
  headers?: Record<string, string>,
): Promise<Generation> {
  const response = await fetch(path, {
    ...jsonRequest("POST", body), headers: { "Content-Type": "application/json", ...headers }, signal,
  });
  if (!response.ok) return readEnvelope<Generation>(response);
  if (!response.body) throw new Error("没有收到生成结果，请重试。");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let result: Generation | undefined;

  function handleLine(line: string) {
    if (!line.trim()) return;
    let event: GenerationEvent;
    try {
      event = JSON.parse(line) as GenerationEvent;
    } catch {
      throw new Error("生成服务返回了无法读取的结果，请重试。");
    }
    if (event.type === "progress") onProgress(event.stage);
    if (event.type === "result") result = event.data;
    if (event.type === "error") throw new Error(event.error.message);
  }

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const lines = (buffer + value).split("\n");
      buffer = lines.pop() ?? "";
      lines.forEach(handleLine);
    }
    handleLine(buffer);
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }

  if (!result) throw new Error("生成连接提前结束，请在历史记录中检查或重试。");
  return result;
}

export const assetUrl = (id: string) => `/api/assets/${id}`;

export function errorMessage(error: unknown, fallback = "操作失败，请重试。") {
  if (error instanceof TypeError) return fallback;
  return error instanceof Error ? error.message : fallback;
}
