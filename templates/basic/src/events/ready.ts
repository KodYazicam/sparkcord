import type { EventDefinition } from "sparkcord";

const ready: EventDefinition = {
  // discord.js 14.16+ emits clientReady; `ready` is deprecated and removed in v15.
  name: "clientReady",
  once: true,
  run(_ctx, client) {
    const c = client as { user?: { tag?: string } };
    console.log(`sparkcord ready as ${c.user?.tag ?? "bot"}`);
  },
};

export default ready;
