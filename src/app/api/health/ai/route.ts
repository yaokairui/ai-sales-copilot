import { getAiConfig, getAiProvider } from "@/lib/ai";
import { AppError } from "@/lib/errors";
import { recordUsage } from "@/lib/server/generations";
import { checkOrigin, responseData, responseError } from "@/lib/server/http";

export const runtime = "nodejs";

export async function GET() {
  try {
    return responseData(getAiConfig());
  } catch (error) {
    return responseError(error);
  }
}

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const config = getAiConfig();
    if (config.mode !== "live") {
      return responseData({
        ...config,
        connected: false,
        message: config.mode === "mock" ? "演示模式未连接外部 AI 服务。" : config.issue || "请先配置服务端 API Key。",
      });
    }

    try {
      await getAiProvider().test(recordUsage);
      return responseData({ ...config, connected: true, message: "AI 服务连接正常。" });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return responseData({ ...config, connected: false, message: error.message });
    }
  } catch (error) {
    return responseError(error);
  }
}
