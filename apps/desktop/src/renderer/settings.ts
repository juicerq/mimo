import { KeyRound, Settings as SettingsIcon, SlidersHorizontal } from "lucide";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { makeToggleGroup } from "effect/ui/kit/ToggleGroup";
import { Accounts } from "./accounts.ts";
import { Detail, Theme, Width } from "@mimo/contracts/preferences";
import { DETAIL_NAMES, THEME_NAMES, WIDTH_NAMES } from "./preferences.ts";
import { Panel, type Pane as PaneEntry } from "./panel.ts";
import { Field } from "./ui.ts";

const Pane = Schema.Literals(["app", "accounts"]);
type Pane = typeof Pane.Type;

const PANES: readonly PaneEntry<Pane>[] = [
	{ id: "app", name: "Aplicativo", icon: SlidersHorizontal },
	{ id: "accounts", name: "Contas", icon: KeyRound },
];

const SettingsMessage = UiSchema.TaggedEnum({
	RequestedOpenSettingsDialog: {},
	RequestedCloseSettingsDialog: {},
	RequestedOpenSettingsTip: {},
	RequestedCloseSettingsTip: {},
	ClickedPaneButton: { pane: Pane },
	ToggledThemeGroup: { value: Schema.Array(Theme) },
	ToggledLevelGroup: { value: Schema.Array(Detail) },
	ToggledWidthGroup: { value: Schema.Array(Width) },
});
type SettingsMessage = typeof SettingsMessage.Type;

const SettingsEvents = UiSchema.TaggedEnum({ ChangedTheme: { theme: Theme }, ChangedLevel: { level: Detail }, ChangedWidth: { width: Width } });

const ThemeGroup = makeToggleGroup({ value: Theme });
const LevelGroup = makeToggleGroup({ value: Detail });
const WidthGroup = makeToggleGroup({ value: Width });

const TOGGLES = "flex w-full flex-row items-center gap-0.5 rounded-lg bg-muted p-0.5";
const TOGGLE = "inline-flex h-7 min-w-7 flex-1 shrink-0 items-center justify-center gap-1 rounded-md bg-transparent px-2.5 text-[0.8rem] font-medium whitespace-nowrap text-muted-foreground transition-all outline-none hover:bg-transparent hover:text-foreground focus:z-10 focus-visible:z-10 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5";

type Group<V extends string> = ReturnType<typeof makeToggleGroup<V>>;

const Setting = <V extends string>(h: Html.H<SettingsMessage>, options: {
	readonly key: string;
	readonly label: string;
	readonly group: Group<V>;
	readonly value: V;
	readonly items: readonly V[];
	readonly names: Readonly<Record<V, string>>;
	readonly onToggle: (value: readonly V[]) => SettingsMessage;
}) =>
	Field(h, options.label).children(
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
		case "app":
			return {
				title: "Aplicativo",
				body: [
					Setting(h, {
						key: "theme",
						label: "Tema",
						group: ThemeGroup,
						value: preferences.theme,
						items: Theme.literals,
						names: THEME_NAMES,
						onToggle: (value) => SettingsMessage.ToggledThemeGroup({ value }),
					}),
					Setting(h, {
						key: "level",
						label: "Detalhe",
						group: LevelGroup,
						value: preferences.level,
						items: Detail.literals,
						names: DETAIL_NAMES,
						onToggle: (value) => SettingsMessage.ToggledLevelGroup({ value }),
					}),
					Setting(h, {
						key: "width",
						label: "Largura do chat",
						group: WidthGroup,
						value: preferences.width,
						items: Width.literals,
						names: WIDTH_NAMES,
						onToggle: (value) => SettingsMessage.ToggledWidthGroup({ value }),
					}),
				],
			};
		case "accounts":
			return { title: "Contas", body: [Accounts(h, {})] };
	}
};

export const Settings = Html.component({
	name: "Settings",
	props: Schema.Struct({ theme: Theme, level: Detail, width: Width }),
	model: Schema.Struct({ open: Schema.Boolean, tip: Schema.Boolean, pane: Pane }),
	message: SettingsMessage,
	events: SettingsEvents,
}).make({
	init: () => ({ open: false, tip: false, pane: "app" }),
	update: {
		RequestedOpenSettingsDialog: ($) => $.evolve({ open: true, tip: false }),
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
			icon: SettingsIcon,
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
