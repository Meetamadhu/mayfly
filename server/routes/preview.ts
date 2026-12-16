import { Router, type NextFunction, type Request, type Response } from "express";
import { proxyCustomDomain, proxyPreview, proxyPreviewPort } from "@/lib/preview-proxy";
import { CUSTOM_HOST_HEADER } from "@/lib/custom-domains";
import { PORT_HEADER } from "@/lib/preview-ports";
import { asyncHandler } from "../lib/respond";

export const previewRouter = Router();

// No body parser — the proxy streams the raw request to the preview app.
previewRouter.all("/p/:owner/:name/:pr", asyncHandler(proxyPreview));
previewRouter.all("/p/:owner/:name/:pr/*rest", asyncHandler(proxyPreview));

const toOwnPort = asyncHandler(proxyPreviewPort);
const toCustomDomain = asyncHandler(proxyCustomDomain);

/**
 * A request on a preview's own port (PREVIEW_OWN_PORTS=1): the web server in front of Mayfly marks it with
 * x-mayfly-preview-port. Mounted before every other route, so the whole address belongs to the preview and none of
 * Mayfly's own pages or APIs answer there.
 */
export function previewPortFirst(req: Request, res: Response, next: NextFunction) {
  // A client's own domain (PREVIEW_CUSTOM_DOMAINS=1), marked by the web server with x-mayfly-custom-host: the whole
  // address belongs to that preview too. Checked first, so a port header sent along can't pick another preview.
  if (req.headers[CUSTOM_HOST_HEADER] !== undefined) {
    toCustomDomain(req, res, next);
    return;
  }
  if (req.headers[PORT_HEADER] === undefined) {
    next();
    return;
  }
  toOwnPort(req, res, next);
}
