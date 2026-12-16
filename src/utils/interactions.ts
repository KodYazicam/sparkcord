export type InteractionKind = "slash" | "button" | "select" | "modal" | "autocomplete" | "unknown";

/**
 * Calls one discord.js predicate, treating a missing or throwing function as
 * "no match". Interactions arrive typed as `unknown` (and mocks or older
 * clients can expose broken predicates), so classifying a payload must never
 * throw out of this module.
 */
function predicateMatches(target: object, predicate: unknown): boolean {
  if (typeof predicate !== "function") return false;
  try {
    return Boolean((predicate as () => boolean).call(target));
  } catch {
    return false;
  }
}

export function interactionKind(raw: unknown): InteractionKind {
  // A nullish or primitive payload is simply not a known interaction; reading
  // a predicate off it used to throw before the caller could report anything.
  if (raw === null || typeof raw !== "object") return "unknown";
  const ix = raw as {
    isChatInputCommand?: () => boolean;
    isButton?: () => boolean;
    isAnySelectMenu?: () => boolean;
    isStringSelectMenu?: () => boolean;
    isUserSelectMenu?: () => boolean;
    isRoleSelectMenu?: () => boolean;
    isMentionableSelectMenu?: () => boolean;
    isChannelSelectMenu?: () => boolean;
    isModalSubmit?: () => boolean;
    isAutocomplete?: () => boolean;
    type?: number;
  };
  if (predicateMatches(ix, ix.isChatInputCommand)) return "slash";
  if (predicateMatches(ix, ix.isButton)) return "button";
  if (isAnySelectMenu(ix)) return "select";
  if (predicateMatches(ix, ix.isModalSubmit)) return "modal";
  if (predicateMatches(ix, ix.isAutocomplete)) return "autocomplete";
  if (ix.type === 2) return "slash";
  if (ix.type === 3) return "button";
  if (ix.type === 4) return "autocomplete";
  if (ix.type === 5) return "modal";
  return "unknown";
}

/**
 * Discord has five select menu flavours (string, user, role, mentionable,
 * channel). discord.js exposes one predicate per flavour plus the generic
 * isAnySelectMenu(); Accept both so mocks and older versions still route.
 */
function isAnySelectMenu(ix: {
  isAnySelectMenu?: () => boolean;
  isStringSelectMenu?: () => boolean;
  isUserSelectMenu?: () => boolean;
  isRoleSelectMenu?: () => boolean;
  isMentionableSelectMenu?: () => boolean;
  isChannelSelectMenu?: () => boolean;
}): boolean {
  const predicates = [
    ix.isStringSelectMenu,
    ix.isUserSelectMenu,
    ix.isRoleSelectMenu,
    ix.isMentionableSelectMenu,
    ix.isChannelSelectMenu,
  ];
  if (predicates.some((predicate) => predicateMatches(ix, predicate))) return true;
  return predicateMatches(ix, ix.isAnySelectMenu);
}

export function customIdHead(raw: unknown): string | null {
  if (raw === null || typeof raw !== "object") return null;
  const id = (raw as { customId?: unknown }).customId;
  if (!id || typeof id !== "string") return null;
  const [head = ""] = id.split("_");
  if (!/^[a-zA-Z0-9-]{1,64}$/.test(head)) return null;
  return head.toLowerCase();
}

export type ComponentHandler = {
  customId: string;
  run: (ctx: { raw: unknown; customId: string; args: string[]; bot: unknown }) => unknown | Promise<unknown>;
};

export type AutocompleteHandler = {
  command: string;
  run: (ctx: { raw: unknown; focused: string; bot: unknown }) => unknown | Promise<unknown>;
};

/**
 * The text the member has typed into the focused autocomplete option.
 *
 * discord.js' `getFocused(true)` returns the whole option object
 * ({ name, type, value, focused }), so only the argument-less call yields the
 * value. Accept both shapes: wrapper resolvers in tests and older versions may
 * return the object, and discord.js throws when no option is focused.
 */
function focusedValue(raw: unknown): string {
  const options = (raw as { options?: { getFocused?: (getFull?: boolean) => unknown } }).options;
  if (typeof options?.getFocused !== "function") return "";

  const coerce = (value: unknown): string | undefined => {
    if (typeof value === "string") return value;
    if (typeof value === "number") return String(value);
    if (value && typeof value === "object" && "value" in value) {
      const nested = (value as { value?: unknown }).value;
      if (typeof nested === "string") return nested;
      if (typeof nested === "number") return String(nested);
    }
    return undefined;
  };

  try {
    const value = coerce(options.getFocused());
    if (value !== undefined) return value;
  } catch {
    // No focused option; autocomplete interactions always have one, but a
    // malformed payload must not reject the router.
  }
  try {
    const value = coerce(options.getFocused(true));
    if (value !== undefined) return value;
  } catch {
    // Same as above.
  }
  return "";
}

export class InteractionRouter {
  readonly components = new Map<string, ComponentHandler>();
  readonly autocomplete = new Map<string, AutocompleteHandler>();

  onComponent(handler: ComponentHandler): this {
    const head = customIdHead({ customId: handler.customId });
    if (!head) {
      throw new Error(`Invalid component customId: ${JSON.stringify(handler.customId)}`);
    }
    if (head !== handler.customId.toLowerCase()) {
      // dispatch() looks handlers up by the first `_` segment, so an id with
      // more segments can never fire. Reject it instead of registering a
      // handler that silently shadows the head or never matches.
      throw new Error(
        `Component customId must be a single segment: registered ${JSON.stringify(handler.customId)}, matched as ${JSON.stringify(head)}`,
      );
    }
    this.components.set(head, handler);
    return this;
  }

  onAutocomplete(handler: AutocompleteHandler): this {
    // Untyped callers reach this from plain JavaScript: a non-string command
    // used to fail later with `toLowerCase is not a function`.
    if (typeof handler?.command !== "string" || !handler.command) {
      throw new Error("Autocomplete command must be a non-empty string");
    }
    this.autocomplete.set(handler.command.toLowerCase(), handler);
    return this;
  }

  async dispatch(raw: unknown, bot: unknown): Promise<{ ok: boolean; reason?: string; value?: unknown }> {
    const kind = interactionKind(raw);
    if (kind === "autocomplete") {
      const name = String((raw as { commandName?: string }).commandName ?? "").toLowerCase();
      const handler = this.autocomplete.get(name);
      if (!handler) return { ok: false, reason: "no-autocomplete" };
      const focused = focusedValue(raw);
      const value = await handler.run({ raw, focused, bot });
      return { ok: true, value };
    }
    if (kind === "button" || kind === "select" || kind === "modal") {
      const head = customIdHead(raw);
      if (!head) return { ok: false, reason: "bad-custom-id" };
      const handler = this.components.get(head);
      if (!handler) return { ok: false, reason: "no-component" };
      const customId = String((raw as { customId: string }).customId);
      const args = customId.split("_").slice(1);
      const value = await handler.run({ raw, customId, args, bot });
      return { ok: true, value };
    }
    return { ok: false, reason: kind };
  }
}
