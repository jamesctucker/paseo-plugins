import { createRoot } from "react-dom/client";
import { Excalidraw, serializeAsJSON } from "@excalidraw/excalidraw";

const root = createRoot(document.getElementById("root"));
const post = (message) => window.parent.postMessage(message, "*");
let buffer = "";
let render;
window.addEventListener("message", ({ source, data }) => {
  if (source !== window.parent || !data) return;
  if (data.type === "theme") return render?.(data.theme);
  if (data.type !== "board") return;
  buffer += data.chunk;
  if (!data.end) return;
  const board = JSON.parse(buffer.replace(/^\uFEFF/, ""));
  buffer = "";
  render = mount(board, data.readOnly);
  render(data.theme);
});
post({ type: "ready" });

function mount(board, readOnly) {
  const original = new Map(board.elements.map((element) => [element.id, element]));
  const initialData = { ...board, scrollToContent: true };
  let previous;
  function change(elements, state, files) {
    if (readOnly || state.isLoading) return;
    // Viewport, selections and tool changes must never dirty an untouched file.
    const revision = JSON.stringify([
      state.viewBackgroundColor,
      state.gridSize,
      state.gridStep,
      elements.map((e) => [e.id, e.version, e.isDeleted]),
      Object.keys(files),
    ]);
    const changed = previous !== undefined && previous !== revision;
    previous = revision;
    if (!changed) return;
    const saved = JSON.parse(serializeAsJSON(elements, state, files, "local"));
    const seen = new Set(elements.map((e) => e.id));
    const text =
      JSON.stringify(
        {
          ...board,
          ...saved,
          appState: { ...board.appState, ...saved.appState },
          files: { ...board.files, ...saved.files },
          elements: [
            ...elements.map((e) => ({ ...original.get(e.id), ...e })),
            ...board.elements.filter((e) => !seen.has(e.id)),
          ],
        },
        null,
        2,
      ) + "\n";
    for (let i = 0; i < text.length; i += 300000) {
      post({ type: "edit", chunk: text.slice(i, i + 300000), end: i + 300000 >= text.length });
    }
  }
  return (theme) =>
    root.render(
      <Excalidraw
        initialData={initialData}
        theme={theme}
        aiEnabled={false}
        viewModeEnabled={readOnly}
        onChange={change}
        validateEmbeddable={false}
        onLinkOpen={(_, event) => event.preventDefault()}
        UIOptions={{
          canvasActions: {
            loadScene: false,
            export: false,
            saveToActiveFile: false,
            saveAsImage: false,
            toggleTheme: false,
          },
        }}
      />,
    );
}
