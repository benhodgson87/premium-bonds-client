import { cp, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const isLocal = process.argv.includes("--local");
const endpoint = isLocal ? "/api/prizes" : (process.env.DEMO_ENDPOINT ?? "");

if (endpoint && !isLocal) {
  const url = new URL(endpoint);
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("DEMO_ENDPOINT must be an HTTPS URL without credentials");
  }
}

const outputDirectory = new URL("../demo-dist/", import.meta.url);
await mkdir(outputDirectory, { recursive: true });

for (const filename of ["index.html", "styles.css"]) {
  await cp(new URL(filename, import.meta.url), new URL(filename, outputDirectory));
}

await build({
  entryPoints: [fileURLToPath(new URL("app.js", import.meta.url))],
  outfile: fileURLToPath(new URL("app.js", outputDirectory)),
  bundle: true,
  format: "esm",
  define: { DEMO_ENDPOINT: JSON.stringify(endpoint) },
});
