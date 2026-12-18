import type { PluginClientContext } from "@getpaseo/plugin/client";
import { z } from "zod";
import { DiagramPanel } from "./client/diagram-panel";
import { Library } from "./client/library";
import { DiagramsItem, DiagramsScreen } from "./client/sidebar";
import { Review } from "./client/proposal-review";
import { attachments } from "./shared/contracts";

export default function contribute(client: PluginClientContext) {
  const stops = [
    client.addFilePanel({
      id: "editor",
      title: "Excalidraw",
      icon: "Shapes",
      files: { extensions: ["excalidraw"] },
      Component: DiagramPanel,
    }),
    client.addWorkspacePanel({
      id: "diagrams",
      title: "Diagrams",
      icon: "Shapes",
      params: z.object({ mode: z.string().optional() }),
      locations: ["workspace", "explorer"],
      Component: Library,
    }),
    client.addScreen({ id: "review", title: "Review diagram", Component: Review }),
    client.addScreen({ id: "library", title: "Diagrams", Component: DiagramsScreen }),
    client.addSidebarHeaderItem({ id: "diagrams", title: "Diagrams", Component: DiagramsItem }),
    client.addAttachmentSource(attachments),
    ...["open", "create"].map((mode) =>
      client.addCommandCenterItem({
        id: mode + "-diagram",
        title: mode === "open" ? "Open diagram" : "New diagram",
        keywords: ["Excalidraw"],
        context: "workspace",
        icon: "Shapes",
        onSelect({ workspaceLayout }) {
          workspaceLayout.open({ panelId: "diagrams", params: { mode } });
        },
      }),
    ),
  ];
  return () => stops.reverse().forEach((stop) => stop());
}
