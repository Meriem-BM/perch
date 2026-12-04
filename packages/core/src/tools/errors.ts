/** A refusal the model should explain to the user ("the price is already past your target"). */
export class ToolUserError extends Error {
  override name = "ToolUserError";
}
