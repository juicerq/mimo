import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Bot from "./bot.ts";
import * as Browser from "./browser.ts";
import * as Conversation from "./conversation.ts";
import * as Login from "./login.ts";
import * as Model from "./model.ts";
import * as Preferences from "./preferences.ts";
import * as Search from "./search.ts";
import * as Update from "./update.ts";
import * as WhatsApp from "./whatsapp.ts";
import * as Usage from "./usage.ts";

const BotInput = { botId: Bot.Id };
const BotErrors = Schema.Union([Bot.Missing, Bot.Deleting]);

export const AgentRpcs = RpcGroup.make(
	Rpc.make("Startup.settle"),

	Rpc.make("Preferences.read", { success: Preferences.schema }),
	Rpc.make("Preferences.save", { payload: Preferences.schema }),

	Rpc.make("Bots.watch", { success: Schema.Array(Bot.Listed), stream: true }),
	Rpc.make("Bots.create", { payload: { name: Bot.Name }, success: Bot.schema, error: Schema.Union([Bot.Taken, Conversation.Refused]) }),
	Rpc.make("Bots.delete", { payload: BotInput, error: BotErrors }),

	Rpc.make("Bot.read", { payload: BotInput, success: Bot.schema, error: Bot.Missing }),
	Rpc.make("Memory.watch", { payload: { ...BotInput, query: Schema.String, limit: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)) }, success: Schema.Array(Bot.Memory), stream: true }),
	Rpc.make("Memory.change", { payload: { ...BotInput, change: Bot.MemoryChange }, error: Schema.Union([Bot.Missing, Conversation.Refused]) }),
	Rpc.make("Bot.models", { success: Model.Catalog }),
	Rpc.make("Bot.selectModel", {
		payload: { ...BotInput, model: Model.Selection },
		success: Bot.schema,
		error: Schema.Union([Bot.Missing, Conversation.Refused]),
	}),
	Rpc.make("Bot.setPurpose", {
		payload: { ...BotInput, purpose: Schema.Union([Bot.Purpose, Schema.Literal("")]) },
		success: Bot.schema,
		error: Bot.Missing,
	}),

	Rpc.make("Conversation.watch", {
		payload: Conversation.Chat,
		success: Conversation.Batch,
		error: Schema.Union([BotErrors, Conversation.Broken]),
		stream: true,
	}),
	Rpc.make("Conversation.earlier", {
		payload: { chat: Conversation.Chat, before: Schema.Int, until: Schema.optionalKey(Schema.Int) },
		success: Conversation.Page,
		error: Schema.Union([BotErrors, Conversation.Broken]),
	}),
	Rpc.make("Conversation.preparing", {
		payload: Conversation.Chat,
		success: Conversation.Preparing,
		error: Schema.Union([BotErrors, Conversation.Broken]),
		stream: true,
	}),
	Rpc.make("Conversation.send", {
		payload: { ...BotInput, id: Schema.String.check(Schema.isUUID()), text: Schema.Trim, images: Schema.Array(Conversation.Pasted) },
		error: Schema.Union([BotErrors, Conversation.Refused, Conversation.Broken]),
	}),
	Rpc.make("Conversation.answer", {
		payload: { ...BotInput, id: Schema.NonEmptyString, approved: Schema.Boolean, answers: Schema.optionalKey(Conversation.Answers) },
		error: Schema.Union([BotErrors, Conversation.Refused, Conversation.Broken]),
	}),
	Rpc.make("Conversation.cancel", {
		payload: BotInput,
		error: Schema.Union([BotErrors, Conversation.Broken]),
	}),

	Rpc.make("Search.run", { payload: { query: Schema.String.check(Schema.isMaxLength(Search.MAX_QUERY)) }, success: Search.schema }),

	Rpc.make("Providers.accounts", { success: Schema.Array(Model.Account) }),
	Rpc.make("Providers.disconnect", { payload: { account: Model.AccountId }, error: Conversation.Refused }),
	Rpc.make("Providers.rename", { payload: { account: Model.AccountId, name: Schema.String }, error: Conversation.Refused }),

	Rpc.make("Usage.limits", { success: Schema.Array(Usage.Limits) }),
	Rpc.make("Usage.spent", { success: Schema.Array(Usage.Spent) }),

	Rpc.make("Login.watch", { success: Login.Activity, stream: true }),
	Rpc.make("Login.start", { payload: { target: Login.Target } }),
	Rpc.make("Login.answer", { payload: { target: Login.Target, text: Schema.NonEmptyString } }),
	Rpc.make("Login.cancel", { payload: { target: Login.Target } }),

	Rpc.make("WhatsApp.settings", { success: WhatsApp.Settings, error: Conversation.Refused }),
	Rpc.make("WhatsApp.change", { payload: { change: WhatsApp.Change }, error: Conversation.Refused }),
	Rpc.make("Gmail.accounts", { success: Schema.Array(Schema.String) }),
	Rpc.make("Gmail.disconnect", {
		payload: { email: Schema.NonEmptyString },
		success: Schema.Struct({ email: Schema.String, revoked: Schema.Boolean }),
		error: Conversation.Refused,
	}),

	Rpc.make("Browser.watch", { success: Browser.Activity, stream: true }),
	Rpc.make("Browser.present", { payload: { ...BotInput, open: Schema.Boolean, editing: Schema.optionalKey(Schema.Boolean) } }),
	Rpc.make("Browser.answer", { payload: { ...BotInput, helped: Schema.Boolean } }),

	Rpc.make("Profiles.catalog", { success: Schema.Array(Browser.ManagedProfile) }),
	Rpc.make("Profiles.access", { payload: { ...BotInput, id: Browser.ProfileId, allow: Schema.Boolean }, error: Schema.Union([Bot.Missing, Conversation.Refused]) }),
	Rpc.make("Profiles.default", { payload: { id: Schema.NullOr(Browser.ProfileId) }, error: Conversation.Refused }),
	Rpc.make("Profiles.create", { payload: { name: Browser.ProfileName }, success: Browser.Profile, error: Conversation.Refused }),
	Rpc.make("Profiles.rename", { payload: { id: Browser.ProfileId, name: Browser.ProfileName }, error: Conversation.Refused }),
	Rpc.make("Profiles.clear", { payload: { id: Browser.ProfileId }, error: Conversation.Refused }),
	Rpc.make("Profiles.remove", { payload: { id: Browser.ProfileId }, error: Conversation.Refused }),
);

export const WindowRpcs = RpcGroup.make(
	Rpc.make("Window.minimize"),
	Rpc.make("Window.toggleMaximized"),
	Rpc.make("Window.close"),
	Rpc.make("Window.maximized", { success: Schema.Boolean, stream: true }),
	Rpc.make("Window.openFile", { payload: { path: Schema.NonEmptyString }, error: Conversation.Refused }),
	Rpc.make("Window.revealFile", { payload: { path: Schema.NonEmptyString }, error: Conversation.Refused }),
);
export const UpdateRpcs = RpcGroup.make(
	Rpc.make("Update.watch", { success: Update.schema, stream: true }),
	Rpc.make("Update.check"),
	Rpc.make("Update.apply"),
);

const ProfileInput = { ...BotInput, id: Browser.ProfileId };
const SiteInput = { ...ProfileInput, origin: Schema.String };
const LockedSite = { ...SiteInput, key: Schema.NullOr(Schema.NonEmptyString) };

export const SiteRpcs = RpcGroup.make(
	Rpc.make("Sites.list", { payload: ProfileInput, success: Schema.Array(Browser.Site), error: Conversation.Refused }),
	Rpc.make("Sites.visit", { payload: SiteInput, error: Conversation.Refused }),
	Rpc.make("Sites.remove", { payload: SiteInput, error: Conversation.Refused }),
	Rpc.make("Sites.signIn", { payload: { ...SiteInput, request: Schema.String, username: Schema.NonEmptyString, password: Schema.NonEmptyString, remember: Schema.Boolean }, error: Conversation.Refused }),
	Rpc.make("Sites.save", { payload: { ...LockedSite, credential: Browser.Credential, intent: Browser.Intent, details: Schema.optionalKey(Browser.SignupData) }, error: Conversation.Refused }),
	Rpc.make("Sites.reveal", { payload: LockedSite, success: Schema.NonEmptyString, error: Conversation.Refused }),
	Rpc.make("Sites.fill", { payload: { ...LockedSite, authorize: Schema.Boolean }, error: Conversation.Refused }),
);

export const Rpcs = AgentRpcs.merge(WindowRpcs, UpdateRpcs, SiteRpcs);
export type Rpcs = typeof Rpcs;
