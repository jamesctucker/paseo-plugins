import { Platform } from "react-native";
import html from "./editor.generated.js";

export function editorHtml() {
  return Platform.OS === "web" ? html : "";
}
