import { build } from "esbuild";
const { outputFiles } = await build({
  entryPoints: ["shared/diagram.ts"],
  bundle: true,
  write: false,
  format: "esm",
});
const { apply } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const html = JSON.parse(
  readFileSync("client/editor.generated.js", "utf8").slice("export default ".length),
);
const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
});
try {
  const page = await browser.newPage();
  await page.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html", body: "<html><body></body></html>" }),
  );
  await page.goto("http://localhost");
  page.setDefaultTimeout(6000);
  page.on("pageerror", (e) => console.error(e.message.slice(0, 200)));
  page.on("console", (m) => {
    if (m.type() === "error") console.error(m.text().slice(0, 180));
  });
  const board = {
    type: "excalidraw",
    version: 2,
    elements: [],
    files: {},
    appState: {},
    metadata: "preserve",
  };
  async function load(scene, readOnly = false) {
    await page.evaluate(
      ({ html, scene, readOnly }) => {
        window.saved = [];
        let buffer = "";
        const frame = document.createElement("iframe");
        frame.sandbox = "allow-scripts";
        frame.style = "border:0;width:100vw;height:100vh";
        document.body.style.margin = "0";
        window.onmessage = ({ data, source }) => {
          if (source !== frame.contentWindow) return;
          if (data.type === "ready") {
            const text = JSON.stringify(scene);
            for (let i = 0; i < text.length; i += 300000)
              source.postMessage(
                {
                  type: "board",
                  chunk: text.slice(i, i + 300000),
                  end: i + 300000 >= text.length,
                  theme: "light",
                  readOnly,
                },
                "*",
              );
          }
          if (data.type === "edit") {
            buffer += data.chunk;
            if (data.end) {
              window.saved.push(JSON.parse(buffer));
              buffer = "";
            }
          }
        };
        frame.srcdoc =
          `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:">` +
          html;
        document.body.replaceChildren(frame);
      },
      { html, scene, readOnly },
    );
    await page.frameLocator("iframe").locator("canvas.interactive").waitFor();
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => saved.length), 0);
  }
  await load(board);
  const frame = page.frameLocator("iframe");
  async function drag(key, x, y, dx, dy) {
    await page.keyboard.press(key);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 5 });
    await page.mouse.up();
  }
  await page.mouse.click(230, 300);
  await drag("r", 240, 210, 190, 130);
  await drag("a", 440, 270, 180, 35);
  await page.mouse.dblclick(700, 310);
  await page.keyboard.type("Checkout");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  const edited = await page.evaluate(() => saved.at(-1));
  assert.equal(edited?.metadata, "preserve");
  assert.deepEqual(
    edited.elements.map((e) => e.type),
    ["rectangle", "arrow", "text"],
  );
  await load(edited);
  const add = {
    op: "add_element",
    type: "rectangle",
    id: "web",
    label: "Web",
    x: 45,
    y: 50,
    width: 135,
    height: 70,
  };
  const proposal = apply(board, [
    add,
    { ...add, id: "db", label: "DB", x: 330 },
    { op: "connect", id: "link", from: "web", to: "db" },
  ]);
  const image = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 1100;
    c.height = 1100;
    const ctx = c.getContext("2d"),
      pixels = ctx.createImageData(c.width, c.height);
    for (let i = 0; i < pixels.data.length; i++) pixels.data[i] = Math.random() * 256;
    ctx.putImageData(pixels, 0, 0);
    return c.toDataURL();
  });
  assert.ok(image.length > 4194304);
  proposal.files = { photo: { id: "photo", mimeType: "image/png", created: 1, dataURL: image } };
  proposal.elements.push({
    ...proposal.elements[0],
    id: "pic",
    type: "image",
    fileId: "photo",
    status: "saved",
    scale: [1, 1],
    boundElements: [],
    y: 210,
  });
  await load(proposal);
  await page.mouse.click(240, 450);
  await drag("r", 315, 450, 120, 50);
  await page.waitForTimeout(450);
  const result = await page.evaluate(() => {
    const scene = saved.at(-1);
    return [
      scene?.files.photo.dataURL.length,
      scene?.elements.map((e) => e.type),
      scene?.elements.find((e) => e.id === "link")?.startBinding?.elementId,
    ];
  });
  assert.deepEqual(result, [
    image.length,
    ["rectangle", "text", "rectangle", "text", "arrow", "image", "rectangle"],
    "web",
  ]);
  await page.setViewportSize({ width: 490, height: 600 });
  await page.evaluate(() =>
    document.querySelector("iframe").contentWindow.postMessage({ type: "theme", theme: "dark" }, "*"),
  );
  await frame.locator(".theme--dark").first().waitFor();
  await load(edited, true);
  console.log("Editor round trip, compact dark theme and preview passed");
} finally {
  await browser.close();
}
