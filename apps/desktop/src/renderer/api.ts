import { Rpcs } from "@mimo/contracts/rpcs";
import * as Layer from "effect/Layer";
import * as UiRpc from "effect/ui/UiRpc";
import { Client } from "./client.ts";

const target = { group: Rpcs, client: Client } as const;

export class Bots extends UiRpc.StreamService<Bots>()("mimo/Bots", { ...target, tag: "Bots.watch" }) {}
export class CreateBot extends UiRpc.CommandService<CreateBot>()("mimo/CreateBot", { ...target, tag: "Bots.create" }) {}
export class DeleteBot extends UiRpc.CommandService<DeleteBot>()("mimo/DeleteBot", { ...target, tag: "Bots.delete" }) {}

export class Memories extends UiRpc.StreamService<Memories>()("mimo/Memories", { ...target, tag: "Memory.watch" }) {}
export class ChangeMemory extends UiRpc.CommandService<ChangeMemory>()("mimo/ChangeMemory", { ...target, tag: "Memory.change" }) {}

export class ReadBot extends UiRpc.QueryService<ReadBot>()("mimo/ReadBot", { ...target, tag: "Bot.read", staleTime: "1 second", refetchInterval: "1 second" }) {}
export class Models extends UiRpc.QueryService<Models>()("mimo/Models", { ...target, tag: "Bot.models", staleTime: "10 minutes" }) {}
export class SelectModel extends UiRpc.CommandService<SelectModel>()("mimo/SelectModel", {
	...target,
	tag: "Bot.selectModel",
	invalidates: ({ botId }) => [ReadBot.entry({ botId })],
	writes: (bot, { botId }) => [ReadBot.set({ botId }, bot)],
}) {}
export class SetPurpose extends UiRpc.CommandService<SetPurpose>()("mimo/SetPurpose", {
	...target,
	tag: "Bot.setPurpose",
	invalidates: ({ botId }) => [ReadBot.entry({ botId })],
	writes: (bot, { botId }) => [ReadBot.set({ botId }, bot)],
}) {}

export class Earlier extends UiRpc.CommandService<Earlier>()("mimo/Earlier", { ...target, tag: "Conversation.earlier" }) {}
export class Send extends UiRpc.CommandService<Send>()("mimo/Send", { ...target, tag: "Conversation.send" }) {}
export class Answer extends UiRpc.CommandService<Answer>()("mimo/Answer", { ...target, tag: "Conversation.answer" }) {}
export class Cancel extends UiRpc.CommandService<Cancel>()("mimo/Cancel", { ...target, tag: "Conversation.cancel" }) {}

export class Search extends UiRpc.QueryService<Search>()("mimo/Search", { ...target, tag: "Search.run", staleTime: "2 seconds" }) {}

export class Accounts extends UiRpc.QueryService<Accounts>()("mimo/Accounts", { ...target, tag: "Providers.accounts", staleTime: "1 minute" }) {}
export class DisconnectAccount extends UiRpc.CommandService<DisconnectAccount>()("mimo/DisconnectAccount", {
	...target,
	tag: "Providers.disconnect",
	invalidates: () => [Accounts, Models],
}) {}

export class RenameAccount extends UiRpc.CommandService<RenameAccount>()("mimo/RenameAccount", {
	...target,
	tag: "Providers.rename",
	invalidates: () => [Accounts, Models, Limits],
}) {}

export class Limits extends UiRpc.QueryService<Limits>()("mimo/Limits", { ...target, tag: "Usage.limits", staleTime: "1 minute" }) {}
export class Spent extends UiRpc.QueryService<Spent>()("mimo/Spent", { ...target, tag: "Usage.spent", staleTime: "1 second" }) {}

export class StartLogin extends UiRpc.CommandService<StartLogin>()("mimo/StartLogin", { ...target, tag: "Login.start" }) {}
export class AnswerLogin extends UiRpc.CommandService<AnswerLogin>()("mimo/AnswerLogin", { ...target, tag: "Login.answer" }) {}
export class CancelLogin extends UiRpc.CommandService<CancelLogin>()("mimo/CancelLogin", { ...target, tag: "Login.cancel" }) {}

export class WhatsAppState extends UiRpc.QueryService<WhatsAppState>()("mimo/WhatsAppState", {
	...target, tag: "WhatsApp.settings", staleTime: "0 seconds", refetchInterval: "2 seconds",
}) {}
export class WhatsAppChange extends UiRpc.CommandService<WhatsAppChange>()("mimo/WhatsAppChange", {
	...target, tag: "WhatsApp.change", invalidates: () => [WhatsAppState],
}) {}

export class Mailboxes extends UiRpc.QueryService<Mailboxes>()("mimo/Mailboxes", { ...target, tag: "Gmail.accounts", staleTime: "1 minute" }) {}
export class Disconnect extends UiRpc.CommandService<Disconnect>()("mimo/Disconnect", {
	...target,
	tag: "Gmail.disconnect",
	invalidates: () => [Mailboxes],
}) {}

export class Present extends UiRpc.CommandService<Present>()("mimo/Present", { ...target, tag: "Browser.present" }) {}
export class AnswerBrowser extends UiRpc.CommandService<AnswerBrowser>()("mimo/AnswerBrowser", { ...target, tag: "Browser.answer", invalidates: () => [ListSites] }) {}

export class ListSites extends UiRpc.QueryService<ListSites>()("mimo/ListSites", { ...target, tag: "Sites.list", staleTime: "10 seconds" }) {}
export class VisitSite extends UiRpc.CommandService<VisitSite>()("mimo/VisitSite", {
	...target,
	tag: "Sites.visit",
	invalidates: () => [ListSites],
}) {}
export class RemoveSite extends UiRpc.CommandService<RemoveSite>()("mimo/RemoveSite", {
	...target,
	tag: "Sites.remove",
	invalidates: () => [ListSites],
}) {}
export class SignInSite extends UiRpc.CommandService<SignInSite>()("mimo/SignInSite", { ...target, tag: "Sites.signIn", invalidates: () => [ListSites] }) {}
export class SaveSite extends UiRpc.CommandService<SaveSite>()("mimo/SaveSite", {
	...target,
	tag: "Sites.save",
	invalidates: () => [ListSites],
}) {}
export class RevealSite extends UiRpc.CommandService<RevealSite>()("mimo/RevealSite", { ...target, tag: "Sites.reveal" }) {}
export class FillSite extends UiRpc.CommandService<FillSite>()("mimo/FillSite", { ...target, tag: "Sites.fill", invalidates: () => [ListSites] }) {}

export class Settle extends UiRpc.CommandService<Settle>()("mimo/Settle", {
	...target,
	tag: "Startup.settle",
	invalidates: () => [Accounts, Models],
}) {}

export class ListProfiles extends UiRpc.QueryService<ListProfiles>()("mimo/ListProfiles", { ...target, tag: "Profiles.catalog", staleTime: "0 seconds" }) {}
export class ProfileAccess extends UiRpc.CommandService<ProfileAccess>()("mimo/ProfileAccess", { ...target, tag: "Profiles.access", invalidates: () => [ListProfiles, ListSites] }) {}
export class DefaultProfile extends UiRpc.CommandService<DefaultProfile>()("mimo/DefaultProfile", { ...target, tag: "Profiles.default", invalidates: () => [ListProfiles] }) {}
export class CreateProfile extends UiRpc.CommandService<CreateProfile>()("mimo/CreateProfile", {
	...target,
	tag: "Profiles.create",
	invalidates: () => [ListProfiles],
}) {}
export class RenameProfile extends UiRpc.CommandService<RenameProfile>()("mimo/RenameProfile", {
	...target,
	tag: "Profiles.rename",
	invalidates: () => [ListProfiles],
}) {}
export class ClearProfile extends UiRpc.CommandService<ClearProfile>()("mimo/ClearProfile", { ...target, tag: "Profiles.clear", invalidates: () => [ListSites] }) {}
export class RemoveProfile extends UiRpc.CommandService<RemoveProfile>()("mimo/RemoveProfile", {
	...target,
	tag: "Profiles.remove",
	invalidates: () => [ListProfiles],
}) {}

export class Maximized extends UiRpc.StreamService<Maximized>()("mimo/Maximized", { ...target, tag: "Window.maximized" }) {}
export class Minimize extends UiRpc.CommandService<Minimize>()("mimo/Minimize", { ...target, tag: "Window.minimize" }) {}
export class ToggleMaximized extends UiRpc.CommandService<ToggleMaximized>()("mimo/ToggleMaximized", { ...target, tag: "Window.toggleMaximized" }) {}
export class Close extends UiRpc.CommandService<Close>()("mimo/Close", { ...target, tag: "Window.close" }) {}
export class OpenFile extends UiRpc.CommandService<OpenFile>()("mimo/OpenFile", { ...target, tag: "Window.openFile" }) {}
export class RevealFile extends UiRpc.CommandService<RevealFile>()("mimo/RevealFile", { ...target, tag: "Window.revealFile" }) {}

export class UpdateState extends UiRpc.StreamService<UpdateState>()("mimo/UpdateState", { ...target, tag: "Update.watch" }) {}
export class CheckUpdate extends UiRpc.CommandService<CheckUpdate>()("mimo/CheckUpdate", { ...target, tag: "Update.check" }) {}
export class ApplyUpdate extends UiRpc.CommandService<ApplyUpdate>()("mimo/ApplyUpdate", { ...target, tag: "Update.apply" }) {}

export class ReadPreferences extends UiRpc.QueryService<ReadPreferences>()("mimo/ReadPreferences", { ...target, tag: "Preferences.read", staleTime: "1 hour" }) {}
export class SavePreferences extends UiRpc.CommandService<SavePreferences>()("mimo/SavePreferences", { ...target, tag: "Preferences.save" }) {}

export const layer = Layer.mergeAll(
	Bots.layer, CreateBot.layer, DeleteBot.layer,
	Memories.layer, ChangeMemory.layer, ReadBot.layer, Models.layer, SelectModel.layer, SetPurpose.layer,
	Earlier.layer, Send.layer, Answer.layer, Cancel.layer,
	Search.layer, Accounts.layer, DisconnectAccount.layer, RenameAccount.layer, Limits.layer, Spent.layer,
	StartLogin.layer, AnswerLogin.layer, CancelLogin.layer,
	WhatsAppState.layer, WhatsAppChange.layer, Mailboxes.layer, Disconnect.layer,
	Present.layer, AnswerBrowser.layer,
	ListSites.layer, VisitSite.layer, SignInSite.layer, RemoveSite.layer, SaveSite.layer, RevealSite.layer, FillSite.layer,
	ListProfiles.layer, ProfileAccess.layer, DefaultProfile.layer, CreateProfile.layer, RenameProfile.layer, ClearProfile.layer, RemoveProfile.layer,
	Maximized.layer, Minimize.layer, ToggleMaximized.layer, Close.layer, OpenFile.layer, RevealFile.layer,
	UpdateState.layer, CheckUpdate.layer, ApplyUpdate.layer,
	ReadPreferences.layer, SavePreferences.layer,
	Settle.layer,
);
