declare module "node:fs" {
  export function readFileSync(path: string): Uint8Array;
  export function readFileSync(path: string, encoding: "utf8"): string;
}
declare module "node:zlib" {
  export function inflateSync(data: Uint8Array): Uint8Array;
}
declare module "node:url" {
  export function fileURLToPath(url: URL | string): string;
}
