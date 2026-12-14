import type { HakiriToolModels } from "../../api/tauri";
import type { ModelGroup } from "./modelChoices";

/** One line saying whether a tool can be used, and what it still needs. */
export function describeTool(tool: HakiriToolModels): string {
  const reason = tool.error ? ` (${tool.error})` : "";
  if (!tool.found) return `${tool.title || tool.id}: not installed${reason}`;
  if (!tool.ready) return `${tool.title || tool.id}: installed, needs sign-in or setup${reason}`;
  const count = tool.models.length;
  const models =
    tool.listsModels && count > 0 ? `${count} ${count === 1 ? "model" : "models"}` : "type its model name";
  return `${tool.title || tool.id}: ready, ${models}${reason}`;
}

/** The groups narrowed to models containing the text. The kept model is never filtered away. */
export function filterGroups(groups: ModelGroup[], text: string, keep: string | null): ModelGroup[] {
  const wanted = text.trim().toLowerCase();
  if (wanted === "") return groups;
  return groups
    .map((group) => ({
      ...group,
      models: group.models.filter((model) => model === keep || model.toLowerCase().includes(wanted)),
    }))
    .filter((group) => group.models.length > 0);
}
