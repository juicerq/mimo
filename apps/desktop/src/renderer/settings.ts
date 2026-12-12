import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { makeToggleGroup } from "effect/ui/kit/ToggleGroup";
import { Profiles } from "./profiles.ts";
import { WhatsApp } from "./whatsapp.ts";
import { Accounts, Apps } from "./accounts.ts";
import { Detail, Theme, Width } from "@mimo/contracts/preferences";
import { DETAIL_NAMES, THEME_NAMES, WIDTH_NAMES } from "./preferences.ts";
import { Panel, type Pane as PaneEntry } from "./panel.ts";

const Pane = Schema.Literals(["general", "accounts", "profiles", "apps"]);
type Pane = typeof Pane.Type;

const PANES: readonly PaneEntry<Pane>[] = [
	{ id: "general", name: "Geral", icon: "adjust" },
	{ id: "accounts", name: "Contas", icon: "key" },
	{ id: "profiles", name: "Navegador", icon: "globe" },
	{ id: "apps", name: "Aplicativos", icon: "grid" },
];

const SettingsMessage = UiSchema.TaggedEnum({
	RequestedOpenSettingsDialog: {},
	RequestedCloseSettingsDialog: {},
	RequestedOpenSettingsTip: {},
	RequestedCloseSettingsTip: {},
	ClickedPaneButton: { pane: Pane },
	AskedForAccounts: {},
	ToggledThemeGroup: { value: Schema.Array(Theme) },
	ToggledLevelGroup: { value: Schema.Array(Detail) },
	ToggledWidthGroup: { value: Schema.Array(Width) },
});
type SettingsMessage = typeof SettingsMessage.Type;

const SettingsEvents = UiSchema.TaggedEnum({ ChangedTheme: { theme: Theme }, ChangedLevel: { level: Detail }, ChangedWidth: { width: Width } });

const ThemeGroup = makeToggleGroup({ value: Theme });
const LevelGroup = makeToggleGroup({ value: Detail });
const WidthGroup = makeToggleGroup({ value: Width });

const TOGGLES = "inline-flex shrink-0 flex-row items-center gap-0.5 rounded-lg bg-muted p-0.5";
const TOGGLE = "inline-flex h-7 min-w-18 shrink-0 items-center justify-center gap-1 rounded-md bg-transparent px-3 text-[0.8rem] font-medium whitespace-nowrap text-muted-foreground transition-all outline-none hover:bg-transparent hover:text-foreground focus:z-10 focus-visible:z-10 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5";

type Group<V extends string> = ReturnType<typeof makeToggleGroup<V>>;

const Setting = <V extends string>(h: Html.H<SettingsMessage>, options: {
	readonly key: string;
	readonly label: string;
	readonly hint: string;
	readonly group: Group<V>;
	readonly value: V;
	readonly items: readonly V[];
	readonly names: Readonly<Record<V, string>>;
	readonly onToggle: (value: readonly V[]) => SettingsMessage;
}) =>
	h.div.class("flex items-center justify-between gap-6 py-3").children(
		h.div.class("min-w-0").children(
			h.p.class("text-sm font-medium").children(options.label),
			h.p.class("text-xs text-muted-foreground").children(options.hint),
		),
		options.group(h, {
			key: options.key,
			props: { value: [options.value], items: options.items.map((value) => ({ value })) },
			onEmit: ({ value }) => options.onToggle(value),
			view: (toggleGroup) =>
				toggleGroup.root(h.div.attr("aria-label", options.label).class(TOGGLES)).children(
					options.items.map((value) => toggleGroup.item({ element: h.button.class(TOGGLE), value }).children(options.names[value])),
				),
		}),
	);

const content = (h: Html.H<SettingsMessage>, pane: Pane, preferences: { readonly theme: Theme; readonly level: Detail; readonly width: Width }) => {
	switch (pane) {
		case "general":
			return {
				title: "Geral",
				body: [
					Setting(h, {
						key: "theme",
						label: "Tema",
						hint: "Cores da janela e da conversa.",
						group: ThemeGroup,
						value: preferences.theme,
						items: Theme.literals,
						names: THEME_NAMES,
						onToggle: (value) => SettingsMessage.ToggledThemeGroup({ value }),
					}),
					Setting(h, {
						key: "level",
						label: "Mostrar detalhes",
						hint: "Mostra as etapas do trabalho, as rotinas e as conversas entre bots.",
						group: LevelGroup,
						value: preferences.level,
						items: Detail.literals,
						names: DETAIL_NAMES,
						onToggle: (value) => SettingsMessage.ToggledLevelGroup({ value }),
					}),
					Setting(h, {
						key: "width",
						label: "Largura do chat",
						hint: "Quanto da janela a conversa ocupa.",
						group: WidthGroup,
						value: preferences.width,
						items: Width.literals,
						names: WIDTH_NAMES,
						onToggle: (value) => SettingsMessage.ToggledWidthGroup({ value }),
					}),
				],
			};
		case "accounts":
			return { title: "Contas", body: [Accounts(h, { props: { welcome: false } })] };
		case "profiles":
			return { title: "Perfis do navegador", body: [Profiles(h, {})] };
		case "apps":
			return { title: "Aplicativos", body: [Apps(h, {}), WhatsApp(h, {})] };
	}
};

export const Settings = Html.component({
	name: "Settings",
	props: Schema.Struct({ theme: Theme, level: Detail, width: Width, accounts: Schema.Number }),
	model: Schema.Struct({ open: Schema.Boolean, tip: Schema.Boolean, pane: Pane }),
	message: SettingsMessage,
	events: SettingsEvents,
}).make({
	init: () => ({ open: false, tip: false, pane: "general" }),
	onPropsChange: (props, previous) => props.accounts > previous.accounts ? SettingsMessage.AskedForAccounts() : undefined,
	update: {
		RequestedOpenSettingsDialog: ($) => $.evolve({ open: true, tip: false }),
		AskedForAccounts: ($) => $.evolve({ open: true, tip: false, pane: "accounts" }),
		RequestedCloseSettingsDialog: ($) => $.evolve({ open: false }),
		RequestedOpenSettingsTip: ($) => $.evolve({ tip: true }),
		RequestedCloseSettingsTip: ($) => $.evolve({ tip: false }),
		ClickedPaneButton: ($, { pane }) => $.evolve({ pane }),
		ToggledThemeGroup: ($, { value }) => {
			const [theme] = value;
			if (theme === undefined) {
				return $.model;
			}
			return $.emit(SettingsEvents.ChangedTheme({ theme }));
		},
		ToggledLevelGroup: ($, { value }) => {
			const [level] = value;
			if (level === undefined) {
				return $.model;
			}
			return $.emit(SettingsEvents.ChangedLevel({ level }));
		},
		ToggledWidthGroup: ($, { value }) => {
			const [width] = value;
			if (width === undefined) {
				return $.model;
			}
			return $.emit(SettingsEvents.ChangedWidth({ width }));
		},
	},
	view: (h, model) => {
		const pane = content(h, model.pane, h.props);
		return Panel(h, {
			open: model.open,
			tip: model.tip,
			label: "Configurações",
			icon: "settings",
			panes: PANES,
			pane: model.pane,
			title: pane.title,
			body: pane.body,
			on: {
				open: SettingsMessage.RequestedOpenSettingsDialog(),
				close: SettingsMessage.RequestedCloseSettingsDialog(),
				openTip: SettingsMessage.RequestedOpenSettingsTip(),
				closeTip: SettingsMessage.RequestedCloseSettingsTip(),
				select: (id) => SettingsMessage.ClickedPaneButton({ pane: id }),
			},
		});
	},
});
