import { isPublicDemo } from "../../customer/app-mode";
import { AppError } from "../../errors";
import { checkOrigin, responseData, responseError } from "../http";
import { ensureDemoCustomers } from "./demo";

function isLoopback(host: string | null) {
  return Boolean(host && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(host));
}

export async function customerRoute<T>(request: Request, handler: () => T | Promise<T>, status = 200) {
  try {
    const demo = isPublicDemo();
    checkOrigin(request);
    if (request.headers.get("sec-fetch-site") === "cross-site") {
      throw new AppError(403, "INVALID_ORIGIN", "请在当前工作台页面发起操作。");
    }
    if (demo) {
      if (request.method !== "GET") throw new AppError(403, "DEMO_READ_ONLY", "公开演示仅展示虚构客户，客户数据操作需要本地模式。");
      await ensureDemoCustomers();
    } else {
      const host = request.headers.get("host") ?? new URL(request.url).host;
      const upstreamHost = request.headers.get("x-forwarded-host");
      const upstreamClient = request.headers.get("x-forwarded-for");
      if (!isLoopback(host) || upstreamHost && !isLoopback(upstreamHost)
        || upstreamClient && !upstreamClient.split(",").every((value) => /^(?:::ffff:)?(?:127\.0\.0\.1|::1)$/i.test(value.trim()))) {
        throw new AppError(403, "LOCAL_ACCESS_REQUIRED", "真实客户数据只允许在本机环回地址访问。");
      }
    }
    return responseData(await handler(), status);
  } catch (error) {
    if (error instanceof AppError) return responseError(error);
    // Messages, uploads and SQL bindings may contain customer information.
    console.error("Customer API request failed", { method: request.method, type: error instanceof Error ? error.name : "Unknown" });
    return responseError(new AppError(500, "INTERNAL_ERROR", "操作失败，请重试或检查本地服务状态。"));
  }
}

export function query(request: Request) {
  return Object.fromEntries(new URL(request.url).searchParams);
}
