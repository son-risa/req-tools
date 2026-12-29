// Before anyone reads holes one by one, asks whether a table that already exists can close them by machine. A candidate table is
// another system's routes and the promises that hold them, in the shape links.ts reads as upstream ({source: {repo, commit},
// routes: {"<METHOD> <path>": {promises: [...]}}}). The tool counts the holes of a system as its links.json stands, then again with
// the candidate added to the upstream routes the system already has, and lists the rows and routes the candidate would close.
// It writes nothing; to use a table, copy it into the system and name it in links.json.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { isMain } from "./main.ts";
import { countHoles, DataError, deriveLinks, loadLinks, readUpstream, type LinksInput, type LinksReport } from "./links.ts";
import type { LinksConfig } from "./types.ts";

export type Fit = {
  table: string;
  /** Routes in the candidate with at least one promise. */
  tableRoutes: number;
  before: number;
  after: number;
  /** Rows of the seven lists that are holes now and not with the candidate, in list order. */
  rows: string[];
  /** Routes that have rows but no promise now, and are held with the candidate. */
  routes: string[];
};

const withoutRows = (r: LinksReport): string[] => r.holes.rows.flatMap((l) => l.without);
const withoutRoutes = (r: LinksReport): string[] => r.holes.routesWithoutPromise.map((x) => x.route);

/** Holes before and after adding the candidate's routes to the upstream routes the input already has.
 * Without upstream in the config, `path` (and `method`, if given) name the parts of routes.parts to compare. */
export function fit(
  input: LinksInput,
  config: LinksConfig,
  candidate: NonNullable<LinksInput["upstream"]>,
  parts: { path: string; method?: string },
): Fit {
  const before = deriveLinks(input, config);
  const up = config.upstream ?? { file: "(candidate)", ...parts };
  const merged = input.upstream
    ? { source: `${input.upstream.source} + ${candidate.source}`, routes: [...input.upstream.routes, ...candidate.routes] }
    : candidate;
  const after = deriveLinks({ ...input, upstream: merged }, { ...config, upstream: up });
  const stillRows = new Set(withoutRows(after));
  const stillRoutes = new Set(withoutRoutes(after));
  return {
    table: candidate.source,
    tableRoutes: candidate.routes.filter((r) => r.promises.length).length,
    before: countHoles(before),
    after: countHoles(after),
    rows: withoutRows(before).filter((id) => !stillRows.has(id)),
    routes: withoutRoutes(before).filter((k) => !stillRoutes.has(k)),
  };
}

export function report(f: Fit): string {
  return [
    `table ${f.table} (${f.tableRoutes} routes with promises): holes ${f.before} -> ${f.after}, closes ${f.before - f.after}`,
    ...(f.rows.length ? [`rows closed: ${f.rows.join(", ")}`] : []),
    ...(f.routes.length ? [`routes closed: ${f.routes.join(", ")}`] : []),
  ].join("\n");
}

const USAGE = "usage: node tablefit.ts --config <links.json> --root <system tree> --table <routes table> [--path <part>] [--method <part>] [--json]\n";

/** 0 when the candidate closes at least one hole, 1 when it closes none, 2 on bad flags or data that cannot be read. */
export function main(argv: string[]): number {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        config: { type: "string" },
        root: { type: "string" },
        table: { type: "string" },
        path: { type: "string", default: "path" },
        method: { type: "string" },
        json: { type: "boolean", default: false },
      },
    }));
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n${USAGE}`);
    return 2;
  }
  if (values.config === undefined || values.root === undefined || values.table === undefined) {
    process.stderr.write(USAGE);
    return 2;
  }
  let f: Fit;
  try {
    let config: LinksConfig;
    try {
      config = JSON.parse(readFileSync(values.config, "utf8")) as LinksConfig;
    } catch (e) {
      throw new DataError(`${values.config} cannot be read (${(e as Error).message})`);
    }
    const parts = { path: values.path, ...(values.method === undefined ? {} : { method: values.method }) };
    f = fit(loadLinks(values.root, config), config, readUpstream(values.table), parts);
  } catch (e) {
    if (!(e instanceof DataError)) throw e;
    process.stderr.write(`${e.message}\n`);
    return 2;
  }
  console.log(values.json ? JSON.stringify(f, null, 1) : report(f));
  return f.before > f.after ? 0 : 1;
}

if (isMain(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
