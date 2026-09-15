import { describe, expect, it } from "vitest";
import { DISCORD_LOCALES, isDiscordLocale } from "../src/utils/locales.js";
import { toSlashPayload } from "../src/utils/slash.js";
import { validateDefinition } from "../src/validate.js";
import type { CommandDefinition, CommandOption } from "../src/types.js";

const base: CommandDefinition = {
  name: "greet",
  description: "greet someone",
  run: () => undefined,
};

const messages = (definition: CommandDefinition): string[] =>
  validateDefinition(definition, "greet.js").map((issue) => issue.message);

describe("Discord locales", () => {
  it("lists every supported code exactly once", () => {
    expect(DISCORD_LOCALES).toHaveLength(33);
    expect(new Set(DISCORD_LOCALES).size).toBe(DISCORD_LOCALES.length);
    for (const code of ["tr", "de", "en-US", "es-419", "pt-PT", "zh-CN"]) {
      expect(DISCORD_LOCALES).toContain(code);
    }
  });

  it("matches codes exactly", () => {
    expect(isDiscordLocale("de")).toBe(true);
    expect(isDiscordLocale("es-ES")).toBe(true);
    // The API is case-sensitive: "DE" and "de-DE" are not locale codes.
    expect(isDiscordLocale("DE")).toBe(false);
    expect(isDiscordLocale("de-DE")).toBe(false);
    expect(isDiscordLocale(5)).toBe(false);
    expect(isDiscordLocale(undefined)).toBe(false);
  });
});

describe("localized slash payloads", () => {
  it("maps command localizations and omits empty maps", () => {
    const payload = toSlashPayload({
      ...base,
      nameLocalizations: { tr: "selamla", de: "begrüßen" },
      descriptionLocalizations: { tr: "birini selamlar" },
    });
    expect(payload.name_localizations).toEqual({ tr: "selamla", de: "begrüßen" });
    expect(payload.description_localizations).toEqual({ tr: "birini selamlar" });

    const plain = toSlashPayload({ ...base, nameLocalizations: {}, descriptionLocalizations: {} });
    expect(plain).not.toHaveProperty("name_localizations");
    expect(plain).not.toHaveProperty("description_localizations");
  });

  it("maps option localizations, including nested subcommands", () => {
    const options: CommandOption[] = [
      {
        name: "member",
        description: "member tools",
        type: "subcommandGroup",
        nameLocalizations: { tr: "üye" },
        descriptionLocalizations: { tr: "üye araçları" },
        options: [
          {
            name: "ban",
            description: "ban",
            type: "subcommand",
            options: [
              {
                name: "user",
                description: "who",
                type: "user",
                nameLocalizations: { tr: "kullanıcı" },
                descriptionLocalizations: { de: "wer" },
              },
            ],
          },
        ],
      },
    ];
    type Nested = {
      name_localizations?: unknown;
      description_localizations?: unknown;
      options: Nested[];
    };
    const payload = toSlashPayload({ ...base, options });
    const [group] = payload.options as unknown as Nested[];
    expect(group?.name_localizations).toEqual({ tr: "üye" });
    expect(group?.description_localizations).toEqual({ tr: "üye araçları" });
    expect(group?.options[0]?.options[0]?.name_localizations).toEqual({ tr: "kullanıcı" });
    expect(group?.options[0]?.options[0]?.description_localizations).toEqual({ de: "wer" });
  });

  it("maps choice localizations and omits empty maps", () => {
    const payload = toSlashPayload({
      ...base,
      options: [
        {
          name: "mode",
          description: "play mode",
          type: "string",
          choices: [
            { name: "fast", value: "fast", nameLocalizations: { tr: "hızlı", de: "schnell" } },
            { name: "slow", value: "slow", nameLocalizations: {} },
          ],
        },
      ],
    });
    type Choice = { name: string; value: string; name_localizations?: unknown };
    const [option] = payload.options as Array<{ choices: Choice[] }>;
    expect(option?.choices[0]).toEqual({
      name: "fast",
      value: "fast",
      name_localizations: { tr: "hızlı", de: "schnell" },
    });
    expect(option?.choices[1]).toEqual({ name: "slow", value: "slow" });
  });

  it("keeps only string values from an untyped choice map and skips malformed choices", () => {
    const payload = toSlashPayload({
      ...base,
      options: [
        {
          name: "mode",
          description: "play mode",
          choices: [
            { name: "fast", value: "fast", nameLocalizations: { tr: "x", de: 5, fr: "" } as never },
            "not a choice",
          ] as never,
        },
      ],
    });
    const [option] = payload.options as Array<{ choices: Array<Record<string, unknown>> }>;
    expect(option?.choices).toHaveLength(1);
    expect(option?.choices[0]?.["name_localizations"]).toEqual({ tr: "x" });
  });

  it("keeps only string values from an untyped map", () => {
    const payload = toSlashPayload({
      ...base,
      nameLocalizations: { tr: "x", de: 5, fr: "" } as never,
    });
    expect(payload.name_localizations).toEqual({ tr: "x" });
  });

  it("sends context menu name localizations but never a description", () => {
    const payload = toSlashPayload({
      name: "Report",
      type: "user",
      nameLocalizations: { tr: "Bildir" },
      descriptionLocalizations: { tr: "bildir" },
      run: () => undefined,
    });
    expect(payload.name_localizations).toEqual({ tr: "Bildir" });
    expect(payload).not.toHaveProperty("description_localizations");
  });
});

describe("localization validation", () => {
  it("accepts known locales with valid lengths", () => {
    expect(
      messages({
        ...base,
        nameLocalizations: { tr: "selamla" },
        descriptionLocalizations: { "es-ES": "saluda" },
      }),
    ).toEqual([]);
  });

  it("accepts Unicode names in Discord's own name shape", () => {
    expect(
      messages({
        ...base,
        nameLocalizations: {
          tr: "kullanıcı",
          ja: "ユーザー",
          hi: "उपयोगकर्ता",
          th: "ผู้ใช้",
          de: "begruessen_2",
        },
      }),
    ).toEqual([]);
  });

  it("rejects localized names outside Discord's name shape", () => {
    const issues = messages({ ...base, nameLocalizations: { de: "hello world", fr: "salut !" } });
    expect(issues.filter((message) => message.includes("must be a Discord name"))).toHaveLength(2);
    // Context menu names are free-form titles, so a space is fine there.
    expect(
      messages({ name: "Report user", type: "user", nameLocalizations: { de: "Nutzer melden" }, run: () => undefined }),
    ).toEqual([]);
  });

  it("rejects unknown locales, non-strings, empty and oversized values", () => {
    const issues = messages({
      ...base,
      nameLocalizations: { tr: "x".repeat(33), xx: "bad", de: 5, fr: "" } as never,
    });
    expect(issues.some((message) => message.includes("unknown Discord locale"))).toBe(true);
    expect(issues.some((message) => message.includes("must be a string"))).toBe(true);
    expect(issues.some((message) => message.includes("must be 1-32 characters"))).toBe(true);
  });

  it("rejects a non-object map", () => {
    const issues = messages({ ...base, nameLocalizations: "tr" as never });
    expect(issues.some((message) => message.includes("must be an object mapping"))).toBe(true);
  });

  it("rejects description localizations on context menu commands", () => {
    const issues = messages({
      name: "Report",
      type: "user",
      descriptionLocalizations: { tr: "bildir" },
      run: () => undefined,
    });
    expect(issues.some((message) => message.includes("cannot have descriptionLocalizations"))).toBe(true);
    // An empty map is harmless: the payload builder never sends one.
    expect(
      messages({ name: "Report", type: "user", descriptionLocalizations: {}, run: () => undefined }),
    ).toEqual([]);
  });

  it("accepts free-form choice names with spaces", () => {
    expect(
      messages({
        ...base,
        options: [
          {
            name: "mode",
            description: "play mode",
            type: "string",
            choices: [{ name: "fast", value: "fast", nameLocalizations: { tr: "hızlı seçim" } }],
          },
        ],
      }),
    ).toEqual([]);
  });

  it("validates choice localizations", () => {
    const issues = messages({
      ...base,
      options: [
        {
          name: "mode",
          description: "play mode",
          type: "string",
          choices: [
            { name: "fast", value: "fast", nameLocalizations: { klingon: "x" } as never },
            { name: "slow", value: "slow", nameLocalizations: { de: "y".repeat(101) } },
            { name: "broken", value: "broken", nameLocalizations: "de" as never },
          ],
        },
      ],
    });
    expect(issues.some((message) => message.includes("unknown Discord locale"))).toBe(true);
    expect(issues.some((message) => message.includes("must be 1-100 characters"))).toBe(true);
    expect(issues.some((message) => message.includes("must be an object mapping"))).toBe(true);
  });

  it("validates option localizations", () => {
    const issues = messages({
      ...base,
      options: [
        {
          name: "x",
          description: "x",
          nameLocalizations: { klingon: "x" } as never,
          descriptionLocalizations: { de: "y".repeat(101) },
        },
      ],
    });
    expect(issues.some((message) => message.includes("unknown Discord locale"))).toBe(true);
    expect(issues.some((message) => message.includes("must be 1-100 characters"))).toBe(true);
  });
});
