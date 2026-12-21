declare module "node:os" {
  export function homedir(): string;
}
declare module "node:fs" {
  export function readFileSync(path: string, encoding: "utf8"): string;
}
declare module "node:child_process" {
  export function execFile(
    file: string,
    args: string[],
    options: { timeout?: number; maxBuffer?: number },
    callback: (error: Error | null, stdout: string, stderr: string) => void,
  ): void;
}
declare const process: { execPath: string; pid: number; env: Record<string, string | undefined>; stdout: { columns?: number } };
