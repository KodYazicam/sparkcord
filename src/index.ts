export { SparkBot, createSparkBot, type InvokeResult } from "./client.js";
export { CommandRegistry } from "./handlers/registry.js";
export {
  loadCommands,
  loadEvents,
  loadInteractionHandlers,
  loadPlugins,
  listModules,
  type LoadedInteractionHandler,
} from "./loaders/files.js";
export {
  checkCommandAccess,
  hasAllPermissions,
  hasAnyPermission,
  hasPermission,
  isAdministrator,
  isOwner,
  type PermissionContext,
} from "./utils/permissions.js";
export { CooldownStore, cooldownKey } from "./utils/cooldown.js";
export { DISCORD_LOCALES, isDiscordLocale, type DiscordLocale } from "./utils/locales.js";
export {
  groupCommandsByCategory,
  renderHelp,
  type HelpCommand,
  type HelpInput,
  type HelpOptions,
  type HelpSection,
} from "./utils/help.js";
export {
  toSlashPayload,
  parsePrefixArgs,
  parsePrefixInvocation,
  checkPrefixInvocation,
  subcommandsFromSlash,
  optionsFromSlash,
  optionsFromPrefix,
  replyTo,
  deferTo,
  type PrefixInvocation,
  type PrefixInvocationCheck,
} from "./utils/slash.js";
export {
  InteractionRouter,
  interactionKind,
  customIdHead,
  type ComponentHandler,
  type AutocompleteHandler,
  type ComponentContext,
  type AutocompleteContext,
  type HandlerContextBase,
  type InteractionKind,
} from "./utils/interactions.js";
export {
  PluginRegistry,
  type LoadedPlugin,
  type PluginCommandInfo,
  type SparkPlugin,
} from "./plugins.js";
export { run as runCli } from "./cli.js";
export { validateDefinition, validateCommands, type ValidationIssue, type ValidateResult } from "./validate.js";
export { invokedDirectly } from "./main.js";
export { packageVersion } from "./version.js";
export type {
  CommandDefinition,
  CommandContext,
  CommandKind,
  CommandOption,
  CommandType,
  CooldownScope,
  IntegrationType,
  InteractionContext,
  EventDefinition,
  SparkOptions,
  SparkClientLike,
  LoadedCommand,
  LoadedEvent,
} from "./types.js";
