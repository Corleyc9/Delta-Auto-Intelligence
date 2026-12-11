import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

let root = "";

export function initialize(data) {
  root = data.root;
}

function file(relativePath) {
  return pathToFileURL(join(root, relativePath)).href;
}

/** Resolve @/ imports and the Workers env for the payroll session test. */
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "cloudflare:workers") return nextResolve(file("tests/cloudflare-workers-stub.ts"), context);
  if (specifier === "next/headers") return nextResolve(file("tests/next-headers-stub.ts"), context);
  if (specifier.startsWith("@/")) {
    const relative = specifier.slice(2);
    const withExtension = /\.[a-z]+$/i.test(relative) ? relative : `${relative}.ts`;
    return nextResolve(file(withExtension), context);
  }
  return nextResolve(specifier, context);
}

/** Node requires an import attribute for JSON once a custom hook is registered. */
export async function load(url, context, nextLoad) {
  if (url.endsWith(".json")) {
    return { format: "module", source: `export default ${readFileSync(fileURLToPath(url), "utf8")};`, shortCircuit: true };
  }
  return nextLoad(url, context);
}
