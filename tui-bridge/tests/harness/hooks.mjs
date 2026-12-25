// Resolve pi's packages from its install, the way pi maps them for extensions.
import { pathToFileURL } from "node:url";
import { PI_MODULES } from "./pi-release.mjs";

const parentURL = pathToFileURL(PI_MODULES).href;

export async function resolve(specifier, context, next) {
  if (specifier.startsWith("@earendil-works/") || specifier === "typebox" || specifier.startsWith("typebox/")) {
    return next(specifier, { ...context, parentURL });
  }
  return next(specifier, context);
}
