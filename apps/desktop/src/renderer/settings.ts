import type { IconNode } from "lucide";
import { KeyRound, Settings as SettingsIcon, SlidersHorizontal, X } from "lucide";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Dialog } from "effect/ui/kit/Dialog";
import { makeToggleGroup } from "effect/ui/kit/ToggleGroup";
import { Tooltip } from "effect/ui/kit/Tooltip";
import { Accounts } from "./accounts.ts";
import { Detail, Theme } from "@mimo/contracts/preferences";
import { DETAIL_NAMES, THEME_NAMES } from "./preferences.ts";
import { Button, Field, Icon } from "./ui.ts";

const Pane = Schema.Literals(["app", "accounts"]);
type Pane = typeof Pane.Type;

const PANES: readonly { readonly id: Pane; readonly name: string; readonly icon: IconNode }[] = [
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
});
type SettingsMessage = typeof SettingsMessage.Type;

const SettingsEvents = UiSchema.TaggedEnum({ ChangedTheme: { theme: Theme }, ChangedLevel: { level: Detail } });

const ThemeGroup = makeToggleGroup({ value: Theme });
const LevelGroup = makeToggleGroup({ value: Detail });

const TRIGGER = "no-drag rounded-full text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground dark:aria-pressed:hover:bg-muted";
const TIP_POSITIONER = "isolate z-50 overflow-visible border-0 bg-transparent p-0";
const TIP_POPUP = "relative z-50 inline-flex w-fit max-w-xs origin-(--transform-origin) items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-xs text-background duration-100 ease-out data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95";
const TIP_ARROW = "z-50 size-2.5 translate-y-[calc(-50%-2px)] rotate-45 rounded-[2px] bg-foreground fill-foreground data-[side=bottom]:top-1 data-[side=top]:-bottom-2.5";
const BACKDROP = "fixed inset-0 isolate z-50 bg-black/40 duration-150 ease-out data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0";
const POPUP = "fixed top-1/2 left-1/2 z-50 flex h-140 max-h-[calc(100%-4rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-0 overflow-hidden rounded-xl bg-popover p-0 text-sm text-popover-foreground ring-1 ring-foreground/10 duration-150 ease-out outline-none sm:max-w-2xl data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95";
const NAV = "flex w-44 shrink-0 flex-col gap-0.5 border-r p-2 surface-sidebar";
const NAV_ITEM = "flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-muted-foreground hover:surface-sidebar-hover aria-[current=true]:text-foreground aria-[current=true]:surface-sidebar-active";
const TITLE = "shrink-0 px-4 pt-4 pb-3 text-base leading-none font-medium";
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

const Nav = (h: Html.H<SettingsMessage>, pane: Pane) =>
	h.nav.attr("aria-label", "Configurações").class(NAV).children(
		PANES.map((entry) =>
			h.button.key(entry.id)
				.attr("type", "button")
				.attr("aria-current", entry.id === pane ? "true" : "false")
				.class(NAV_ITEM)
				.on("click", SettingsMessage.ClickedPaneButton({ pane: entry.id }))
				.children(Icon(h, entry.icon, "size-4 shrink-0"), entry.name),
		),
	);

const content = (h: Html.H<SettingsMessage>, pane: Pane, preferences: { readonly theme: Theme; readonly level: Detail }) => {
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
				],
			};
		case "accounts":
			return { title: "Contas", body: [Accounts(h, {})] };
	}
};

export const Settings = Html.component({
	name: "Settings",
	props: Schema.Struct({ theme: Theme, level: Detail }),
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
	},
	view: (h, model) =>
		Dialog(h, {
			props: { open: model.open },
			onEmit: {
				RequestedOpen: () => SettingsMessage.RequestedOpenSettingsDialog(),
				RequestedClose: () => SettingsMessage.RequestedCloseSettingsDialog(),
				Settled: () => {},
			},
			view: (dialog) => {
				const pane = content(h, model.pane, h.props);
				return h.div.class("contents").children(
					Tooltip(h, {
						props: { open: model.tip, side: "top", sideOffset: 4, delay: 0 },
						onEmit: {
							RequestedOpen: () => SettingsMessage.RequestedOpenSettingsTip(),
							RequestedClose: () => SettingsMessage.RequestedCloseSettingsTip(),
						},
						view: (tooltip) =>
							h.div.class("contents").children(
								dialog.trigger(
									tooltip.trigger(Button(h, { variant: "ghost", size: "icon", class: TRIGGER }).attr("aria-label", "Configurações")),
								).children(Icon(h, SettingsIcon)),
								tooltip.positioner(h.div.class(TIP_POSITIONER)).children(
									tooltip.popup(h.div.class(TIP_POPUP)).children(tooltip.arrow(h.div.class(TIP_ARROW)), "Configurações"),
								),
							),
					}),
					dialog.portal(h.div)?.children(
						dialog.backdrop(h.div.class(BACKDROP)),
						dialog.popup(h.div.class(POPUP)).children(
							Nav(h, model.pane),
							h.div.class("flex min-w-0 flex-1 flex-col").children(
								dialog.title(h.h2.class(TITLE)).children(pane.title),
								h.div.class("min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-4").children(pane.body),
							),
							dialog.close(Button(h, { variant: "ghost", size: "icon-sm", class: "absolute top-2 right-2" })).children(
								Icon(h, X),
								h.span.class("sr-only").children("Close"),
							),
						),
					),
				);
			},
		}),
});
