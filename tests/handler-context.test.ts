import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot } from "../src/client.js";
import { InteractionRouter } from "../src/utils/interactions.js";
import type { AutocompleteContext, ComponentContext } from "../src/utils/interactions.js";

describe("component handler context", () => {
  it("passes guild, permission, user and argument facts", async () => {
    const router = new InteractionRouter();
    let seen: ComponentContext | undefined;
    router.onComponent({
      customId: "ticket",
      run: (ctx) => {
        seen = ctx;
        return "ok";
      },
    });
    const raw = {
      isButton: () => true,
      customId: "ticket_open_42",
      guildId: "g1",
      channelId: "c1",
      user: { id: "u1" },
      memberPermissions: { toArray: () => ["ManageGuild", 5] },
    };
    expect(await router.dispatch(raw, null)).toEqual({ ok: true, value: "ok" });
    expect(seen?.guildId).toBe("g1");
    expect(seen?.inGuild).toBe(true);
    expect(seen?.channelId).toBe("c1");
    expect(seen?.userId).toBe("u1");
    expect(seen?.memberPermissions).toEqual(new Set(["ManageGuild"]));
    expect(seen?.args).toEqual(["open", "42"]);
    expect(seen?.raw).toBe(raw);
  });

  it("falls back to member.permissions and fails closed on malformed fields", async () => {
    const router = new InteractionRouter();
    const contexts: ComponentContext[] = [];
    router.onComponent({
      customId: "check",
      run: (ctx) => {
        contexts.push(ctx);
      },
    });
    await router.dispatch(
      { isButton: () => true, customId: "check", member: { permissions: { toArray: () => ["KickMembers"] } } },
      null,
    );
    await router.dispatch(
      {
        isButton: () => true,
        customId: "check",
        guildId: "g1",
        memberPermissions: {
          toArray: () => {
            throw new Error("boom");
          },
        },
      },
      null,
    );
    expect(contexts[0]?.memberPermissions).toEqual(new Set(["KickMembers"]));
    expect(contexts[0]?.guildId).toBeNull();
    expect(contexts[0]?.inGuild).toBe(false);
    expect(contexts[1]?.memberPermissions).toEqual(new Set());
    // A non-string guild id is treated like a DM instead of a guild context.
    await router.dispatch({ isButton: () => true, customId: "check", guildId: 7 }, null);
    expect(contexts[2]?.guildId).toBeNull();
    expect(contexts[2]?.inGuild).toBe(false);
  });

  it("replies through the never-throwing helper", async () => {
    const router = new InteractionRouter();
    const sent: unknown[] = [];
    router.onComponent({
      customId: "reply",
      run: (ctx) => ctx.reply("hello", { ephemeral: true }),
    });
    await router.dispatch(
      {
        isButton: () => true,
        customId: "reply",
        reply: async (payload: unknown) => {
          sent.push(payload);
        },
      },
      null,
    );
    await router.dispatch(
      {
        isButton: () => true,
        customId: "reply",
        reply: () => {
          throw new Error("expired");
        },
      },
      null,
    );
    expect(sent).toEqual([{ content: "hello", ephemeral: true }]);
  });
});

describe("autocomplete handler context", () => {
  it("passes context and acknowledges through respond()", async () => {
    const router = new InteractionRouter();
    const sent: unknown[] = [];
    let seen: AutocompleteContext | undefined;
    router.onAutocomplete({
      command: "ban",
      run: (ctx) => {
        seen = ctx;
        return ctx.respond([{ name: "spark", value: "1" }]);
      },
    });
    const raw = {
      isAutocomplete: () => true,
      commandName: "ban",
      guildId: "g1",
      user: { id: "u1" },
      memberPermissions: { toArray: () => ["BanMembers"] },
      options: { getFocused: () => "sp" },
      respond: async (choices: unknown[]) => {
        sent.push(choices);
      },
    };
    expect((await router.dispatch(raw, null)).ok).toBe(true);
    expect(sent).toEqual([[{ name: "spark", value: "1" }]]);
    expect(seen?.focused).toBe("sp");
    expect(seen?.guildId).toBe("g1");
    expect(seen?.memberPermissions).toEqual(new Set(["BanMembers"]));
  });

  it("exposes the command and the invoked subcommand branch", async () => {
    const router = new InteractionRouter();
    let seen: AutocompleteContext | undefined;
    router.onAutocomplete({
      command: "admin",
      run: (ctx) => {
        seen = ctx;
        return [];
      },
    });
    const result = await router.dispatch(
      {
        isAutocomplete: () => true,
        commandName: "admin",
        guildId: "g1",
        user: { id: "u1" },
        options: {
          getFocused: () => "sp",
          data: [
            {
              name: "member",
              type: 2,
              options: [
                {
                  name: "ban",
                  type: 1,
                  options: [{ name: "user", type: 3, value: "sp", focused: true }],
                },
              ],
            },
          ],
        },
      },
      null,
    );
    expect(result.ok).toBe(true);
    expect(seen?.commandName).toBe("admin");
    expect(seen?.subcommandGroup).toBe("member");
    expect(seen?.subcommand).toBe("ban");
  });

  it("leaves the subcommand fields null for a flat command", async () => {
    const router = new InteractionRouter();
    let seen: AutocompleteContext | undefined;
    router.onAutocomplete({
      command: "ping",
      run: (ctx) => {
        seen = ctx;
        return [];
      },
    });
    await router.dispatch(
      {
        isAutocomplete: () => true,
        commandName: "ping",
        options: { getFocused: () => "p" },
      },
      null,
    );
    expect(seen?.commandName).toBe("ping");
    expect(seen?.subcommand).toBeNull();
    expect(seen?.subcommandGroup).toBeNull();
  });

  it("swallows an expired acknowledgement and normalises non-array choices", async () => {
    const router = new InteractionRouter();
    const sent: unknown[] = [];
    router.onAutocomplete({
      command: "ping",
      run: async (ctx) => {
        await expect(ctx.respond("nope" as never)).resolves.toBeUndefined();
        return ctx.respond([{ name: "x", value: "x" }]);
      },
    });
    await router.dispatch(
      {
        isAutocomplete: () => true,
        commandName: "ping",
        options: { getFocused: () => "" },
        respond: (choices: unknown[]) => {
          sent.push(choices);
          throw new Error("already acknowledged");
        },
      },
      null,
    );
    // Non-array choices are normalised to [] (and malformed entries dropped),
    // while the throwing respond is swallowed, so both calls reach it without
    // rejecting the router.
    expect(sent).toEqual([[], [{ name: "x", value: "x" }]]);
  });
});

describe("handler contexts through SparkBot", () => {
  it("feeds a component interaction routed by the bot", async () => {
    const bot = new SparkBot({
      commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-")),
      autoRegister: false,
    });
    let seen: ComponentContext | undefined;
    bot.interactions.onComponent({
      customId: "audit",
      run: (ctx) => {
        seen = ctx;
      },
    });
    await bot.handleInteraction({
      isButton: () => true,
      customId: "audit_more",
      guildId: "g1",
      channelId: "c1",
      user: { id: "u1" },
      memberPermissions: { toArray: () => ["ViewAuditLog"] },
      reply: async () => undefined,
    });
    expect(seen?.customId).toBe("audit_more");
    expect(seen?.channelId).toBe("c1");
    expect(seen?.args).toEqual(["more"]);
    expect(seen?.memberPermissions).toEqual(new Set(["ViewAuditLog"]));
    expect(seen?.userId).toBe("u1");
  });

  it("feeds an autocomplete interaction routed by the bot", async () => {
    const bot = new SparkBot({
      commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-")),
      autoRegister: false,
    });
    let seen: AutocompleteContext | undefined;
    bot.interactions.onAutocomplete({
      command: "search",
      run: (ctx) => {
        seen = ctx;
        return [{ name: ctx.focused || "all", value: ctx.focused || "all" }];
      },
    });
    const sent: unknown[] = [];
    await bot.handleInteraction({
      isAutocomplete: () => true,
      commandName: "search",
      guildId: null,
      user: { id: "u1" },
      options: { getFocused: () => "spark" },
      respond: async (choices: unknown[]) => {
        sent.push(choices);
      },
    });
    expect(seen?.focused).toBe("spark");
    expect(seen?.guildId).toBeNull();
    expect(seen?.inGuild).toBe(false);
    // handleInteraction() acknowledges the array the handler returned.
    expect(sent).toEqual([[{ name: "spark", value: "spark" }]]);
  });
});
