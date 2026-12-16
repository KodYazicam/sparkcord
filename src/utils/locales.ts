/**
 * Locale codes Discord accepts in `name_localizations` /
 * `description_localizations`, exactly as the API spells them.
 *
 * https://discord.com/developers/docs/reference#locales
 */
export const DISCORD_LOCALES = [
  "id",
  "da",
  "de",
  "en-GB",
  "en-US",
  "es-ES",
  "es-419",
  "fr",
  "hr",
  "it",
  "lt",
  "hu",
  "nl",
  "no",
  "pl",
  "pt-BR",
  "pt-PT",
  "ro",
  "fi",
  "sv-SE",
  "vi",
  "tr",
  "cs",
  "el",
  "bg",
  "ru",
  "uk",
  "hi",
  "th",
  "zh-CN",
  "ja",
  "zh-TW",
  "ko",
] as const;

/** A locale code Discord understands. */
export type DiscordLocale = (typeof DISCORD_LOCALES)[number];

const LOCALE_SET = new Set<string>(DISCORD_LOCALES);

/**
 * True for an exact Discord locale code (`"de"`, `"es-ES"`). The API is
 * case-sensitive about them, so this guard is too.
 */
export function isDiscordLocale(value: unknown): value is DiscordLocale {
  return typeof value === "string" && LOCALE_SET.has(value);
}
