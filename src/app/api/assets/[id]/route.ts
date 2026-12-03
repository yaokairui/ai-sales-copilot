import { getStoredAsset, readAsset, removeAsset } from "@/lib/server/assets";
import { checkOrigin, readAssetDraft, responseData, responseError, routeId, type IdContext } from "@/lib/server/http";

export const runtime = "nodejs";

export async function GET(_request: Request, context: IdContext) {
  try {
    const asset = getStoredAsset(await routeId(context));
    const contents = await readAsset(asset);

    return new Response(new Uint8Array(contents), {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Length": String(contents.byteLength),
        "Content-Type": asset.mimeType,
        "Cross-Origin-Resource-Policy": "same-origin",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return responseError(error);
  }
}

export async function DELETE(request: Request, context: IdContext) {
  try {
    checkOrigin(request);
    return responseData(removeAsset(await routeId(context), readAssetDraft(request)));
  } catch (error) {
    return responseError(error);
  }
}
