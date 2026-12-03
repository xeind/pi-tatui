// Resolve pi's packages from its install, the way pi maps them for extensions.
const ROOT = "/Users/demo/.pi/agent/install/releases/1.7.0/node_modules/";
export async function resolve(specifier, context, next) {
  if (specifier.startsWith("@earendil-works/") || specifier === "typebox") {
    return next(specifier, { ...context, parentURL: `file://${ROOT}` });
  }
  return next(specifier, context);
}
