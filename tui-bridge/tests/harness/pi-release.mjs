// The pi release tui-bridge's tests run against: the loader maps pi's packages to it, and tests
// read pi's theme module from it. tsconfig.json names the same release for the typecheck.
import { homedir } from "node:os";

export const PI_MODULES = `${homedir()}/.pi/agent/install/releases/1.8.0/node_modules/`;
