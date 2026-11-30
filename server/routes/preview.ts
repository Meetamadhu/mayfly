import { Router, type NextFunction, type Request, type Response } from "express";
import { proxyPreview, proxyPreviewPort } from "@/lib/preview-proxy";
import { PORT_HEADER } from "@/lib/preview-ports";
import { asyncHandler } from "../lib/respond";

export const previewRouter = Router();

// No body parser — the proxy streams the raw request to the preview app.
previewRouter.all("/p/:owner/:name/:pr", asyncHandler(proxyPreview));
previewRouter.all("/p/:owner/:name/:pr/*rest", asyncHandler(proxyPreview));

const toOwnPort = asyncHandler(proxyPreviewPort);

/**
 * A request on a preview's own port (PREVIEW_OWN_PORTS=1): the web server in front of Mayfly marks it with
 * x-mayfly-preview-port. Mounted before every other route, so the whole address belongs to the preview and none of
 * Mayfly's own pages or APIs answer there.
 */
export function previewPortFirst(req: Request, res: Response, next: NextFunction) {
  if (req.headers[PORT_HEADER] === undefined) {
    next();
    return;
  }
  toOwnPort(req, res, next);
}
