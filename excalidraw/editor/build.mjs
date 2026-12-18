import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";

const assets = "node_modules/@excalidraw/excalidraw/dist/prod/";
const result = await build({
  entryPoints: ["editor/frame.jsx"],
  bundle: true,
  write: false,
  minify: true,
  define: { "process.env.NODE_ENV": '"production"', "import.meta.url": '"about:blank"' },
  jsx: "automatic",
  format: "iife",
  plugins: [
    {
      name: "english-only",
      setup(builder) {
        builder.onResolve({ filter: /\/locales\/.*\.js$/ }, ({ path }) =>
          path.includes("/en-") ? undefined : { path, namespace: "empty" },
        );
        builder.onResolve({ filter: /^@excalidraw\/mermaid-to-excalidraw$/ }, ({ path }) => ({
          path,
          namespace: "mermaid",
        }));
        builder.onLoad({ filter: /.*/, namespace: "mermaid" }, () => ({
          contents:
            'export function parseMermaidToExcalidraw(){throw Error("Mermaid import is unavailable offline")}',
        }));
        builder.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "export default {}" }));
      },
    },
  ],
});
// The frame has no network access. Embed Latin and European fonts and
// leave the large CJK fallback to the operating system.
function inlineFonts(source) {
  return source.replace(/\.\/fonts\/[^"']+?\.woff2/g, (path) =>
    path.includes("/Xiaolai/")
      ? "data:font/woff2;base64,"
      : "data:font/woff2;base64," + readFileSync(assets + path).toString("base64"),
  );
}
const css = inlineFonts(readFileSync(assets + "index.css", "utf8"));
const script = inlineFonts(result.outputFiles[0].text).replace(/<\/script/gi, "<\\/script");
const html =
  "<style>html,body,#root{margin:0;width:100%;height:100%;overflow:hidden}" +
  css +
  '</style><div id="root"></div><script>' +
  script +
  "</script>";
writeFileSync("client/editor.generated.js", "export default " + JSON.stringify(html));
