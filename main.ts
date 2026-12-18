// Whether a module is the program node was asked to run.
// Node gives a main module the URL of its real path (symlinks resolved), while process.argv[1] keeps the path as typed.
// Comparing the two as they are makes a tool started through a symlink do nothing and end with 0, so both sides are
// resolved to their real paths first.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function isMain(moduleUrl: string, argv1: string | undefined = process.argv[1]): boolean {
  if (argv1 === undefined || argv1 === "") return false;
  try {
    return realpathSync(fileURLToPath(moduleUrl)) === realpathSync(argv1);
  } catch {
    return false;
  }
}
