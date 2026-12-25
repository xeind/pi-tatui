// Resolve pi's packages from its install, the way pi maps them for extensions: from the release
// the user runs (pi-release.mjs).
import { PI_MODULES } from "./pi-release.mjs";

export async function resolve(specifier, context, next) {
  if (specifier.startsWith("@earendil-works/") || specifier === "typebox" || specifier.startsWith("typebox/")) {
    return next(specifier, { ...context, parentURL: `file://${PI_MODULES}` });
  }
  return next(specifier, context);
}
