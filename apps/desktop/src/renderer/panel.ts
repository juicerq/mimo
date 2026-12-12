import type * as View from "effect/ui/View";
import type * as Html from "effect/ui/html/Html";
import { Dialog } from "effect/ui/kit/Dialog";
import { Tooltip } from "effect/ui/kit/Tooltip";
import { Button, Icon } from "./ui.ts";
import type { IconName } from "@wonder-design/icons";

const TRIGGER = "no-drag rounded-full transition-none text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground dark:aria-pressed:hover:bg-muted";
const TIP_POSITIONER = "isolate z-50 overflow-visible border-0 bg-transparent p-0";
const TIP_POPUP = "relative z-50 inline-flex w-fit max-w-xs origin-(--transform-origin) items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-xs text-background duration-100 ease-out data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fill-mode-forwards data-closed:fade-out-0 data-closed:zoom-out-95";
const TIP_ARROW = "z-50 size-2.5 translate-y-[calc(-50%-2px)] rotate-45 rounded-[2px] bg-foreground fill-foreground data-[side=bottom]:top-1 data-[side=top]:-bottom-2.5";
const BACKDROP = "fixed inset-0 isolate z-50 dialog-backdrop";
const POPUP = "fixed inset-4 z-50 m-auto flex max-h-[60rem] max-w-[80rem] gap-0 overflow-hidden rounded-2xl border bg-background text-sm text-foreground shadow-2xl/40 outline-none sm:inset-6 lg:inset-10";
const NAV = "flex w-52 shrink-0 flex-col gap-1.5 border-r p-3 surface-sidebar";
const NAV_ITEM = "flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-muted-foreground hover:surface-sidebar-hover aria-[current=true]:text-foreground aria-[current=true]:surface-sidebar-active";
const TITLE = "pt-4 pb-6 text-xl leading-snug font-semibold";

export interface Pane<Id extends string> {
	readonly id: Id;
	readonly name: string;
	readonly icon: IconName;
}

interface Options<M, Id extends string, Body> {
	readonly open: boolean;
	readonly tip: boolean;
	readonly label: string;
	readonly icon: IconName;
	readonly panes: readonly Pane<Id>[];
	readonly pane: Id;
	readonly title: string;
	readonly body: Body;
	readonly on: {
		readonly open: M;
		readonly close: M;
		readonly openTip: M;
		readonly closeTip: M;
		readonly select: (id: Id) => M;
	};
}

export const Panel = <M, Id extends string, Body extends View.Input<M, unknown>>(h: Html.H<M>, options: Options<M, Id, Body>) =>
	Dialog(h, {
		props: { open: options.open },
		onEmit: {
			RequestedOpen: () => options.on.open,
			RequestedClose: () => options.on.close,
			Settled: () => {},
		},
		view: (dialog) =>
			h.div.class("contents").children(
				Tooltip(h, {
					props: { open: options.tip && !options.open, side: "top", sideOffset: 4, delay: 0 },
					onEmit: {
						RequestedOpen: () => options.on.openTip,
						RequestedClose: () => options.on.closeTip,
					},
					view: (tooltip) =>
						h.div.class("contents").children(
							dialog.trigger(
								tooltip.trigger(Button(h, { variant: "ghost", size: "icon", class: TRIGGER }).attr("aria-label", options.label)),
							).children(Icon(h, options.icon)),
							tooltip.positioner(h.div.class(TIP_POSITIONER)).children(
								tooltip.popup(h.div.class(TIP_POPUP)).children(tooltip.arrow(h.div.class(TIP_ARROW)), options.label),
							),
						),
				}),
				dialog.portal(h.div)?.children(
					dialog.backdrop(h.div.class(BACKDROP)),
					dialog.popup(h.div.class(POPUP)).children(
						h.nav.attr("aria-label", options.label).class(NAV).children(
							options.panes.map((entry) =>
								h.button.key(entry.id)
									.attr("type", "button")
									.attr("aria-current", entry.id === options.pane ? "true" : "false")
									.class(NAV_ITEM)
									.on("click", options.on.select(entry.id))
									.children(Icon(h, entry.icon, "size-5 shrink-0"), entry.name),
							),
						),
						h.div.class("min-h-0 min-w-0 flex-1 overflow-y-auto").children(
							h.div.class("mx-auto w-full max-w-3xl px-6 pb-6").children(
								dialog.title(h.h2.class(TITLE)).children(options.title),
								options.body,
							),
						),
						dialog.close(Button(h, { variant: "ghost", size: "icon-sm", class: "absolute top-4 right-4" })).children(
							Icon(h, "close"),
							h.span.class("sr-only").children("Fechar"),
						),
					),
				),
			),
	});
