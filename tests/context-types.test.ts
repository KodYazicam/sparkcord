import { describe, expectTypeOf, it } from "vitest";
import type { SparkBot } from "../src/client.js";
import type { CommandContext } from "../src/types.js";
import type { AutocompleteContext, ComponentContext } from "../src/utils/interactions.js";

describe("context types", () => {
  it("types the bot field as SparkBot", () => {
    // The runtime always passes the SparkBot instance; `unknown` forced every
    // handler to cast before touching bot.commands or bot.options.
    expectTypeOf<CommandContext["bot"]>().toEqualTypeOf<SparkBot>();
    expectTypeOf<ComponentContext["bot"]>().toEqualTypeOf<SparkBot>();
    expectTypeOf<AutocompleteContext["bot"]>().toEqualTypeOf<SparkBot>();
  });
});
