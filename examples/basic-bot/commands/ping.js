/**
 * One file, two entry points: `/ping` and `!ping` both run this command.
 *
 * @typedef {import("sparkcord").CommandDefinition} CommandDefinition
 */

/** @type {CommandDefinition} */
const ping = {
  name: "ping",
  description: "Pong with latency.",
  kind: "both",
  cooldown: 3,
  async run(ctx) {
    const raw = /** @type {{ createdTimestamp?: number }} */ (ctx.raw);
    const latency = raw.createdTimestamp ? Date.now() - raw.createdTimestamp : 0;
    return ctx.reply(`Pong · ${latency}ms`);
  },
};

export default ping;
