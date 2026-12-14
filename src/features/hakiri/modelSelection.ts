/** A model choice together with the AI tool that owns it (R5). */
export interface ModelSelection {
  /** The tool the model belongs to, or null when the developer typed a model with no known tool. */
  tool: string | null;
  /** The model identifier, or null to let Hakiri use its own configured model. */
  model: string | null;
}

/** One tool and the models it reports, enough to resolve a model back to its tool. */
interface ToolModels {
  id: string;
  models: string[];
}

/** A record separator cannot appear in a model identifier, so it safely joins the two halves. */
const SEPARATOR = "\u001f";

/**
 * Encode a tool+model selection into one `<option>` value (R5).
 *
 * The empty string is Hakiri's own default. A typed model with no known tool is the bare model so
 * it is sent exactly as it is today; a picked model is prefixed with its tool so the same model
 * name under two tools stays distinguishable.
 */
export function encodeSelection(tool: string | null, model: string | null): string {
  const text = model?.trim() ?? "";
  if (text === "") return "";
  const owner = tool?.trim() ?? "";
  if (owner === "" || text.includes(SEPARATOR)) return text;
  return `${owner}${SEPARATOR}${text}`;
}

/** Decode an `<option>` or saved selection value back into its tool and model (R5). */
export function decodeSelection(value: string): ModelSelection {
  if (value === "") return { tool: null, model: null };
  const at = value.indexOf(SEPARATOR);
  if (at <= 0) return { tool: null, model: value };
  return { tool: value.slice(0, at), model: value.slice(at + 1) };
}

/**
 * The tool a model belongs to (R5).
 *
 * A saved tool wins when it still reports that model, so a model that appears in two tools keeps
 * the one the developer picked; otherwise the first tool reporting the model is used, and a model
 * Hakiri no longer reports keeps the saved tool if there was one.
 */
export function toolForModel(
  tools: ReadonlyArray<ToolModels>,
  model: string | null,
  savedTool: string | null,
): string | null {
  if (model === null) return null;
  if (savedTool !== null && tools.some((tool) => tool.id === savedTool && tool.models.includes(model))) {
    return savedTool;
  }
  const owner = tools.find((tool) => tool.models.includes(model));
  return owner ? owner.id : savedTool;
}
