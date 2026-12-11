import { getIconNode, type IconName } from "@wonder-design/icons";
import * as Effect from "effect/Effect";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import type * as Html from "effect/ui/html/Html";

const BUTTON = "group/button inline-flex shrink-0 items-center justify-center border bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-5";

const VARIANTS = {
	default: "border-transparent bg-primary text-primary-foreground hover:bg-primary/80",
	outline: "border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
	secondary: "border-transparent bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
	ghost: "border-transparent hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
	destructive: "border-transparent bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
	link: "border-transparent text-primary underline-offset-4 hover:underline",
} as const;

const SIZES = {
	default: "h-8 gap-1.5 rounded-lg px-2.5",
	xs: "h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs [&_svg:not([class*='size-'])]:size-4",
	sm: "h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] [&_svg:not([class*='size-'])]:size-4",
	lg: "h-9 gap-1.5 rounded-lg px-2.5",
	icon: "size-8 rounded-lg",
	"icon-xs": "size-6 rounded-[min(var(--radius-md),10px)] [&_svg:not([class*='size-'])]:size-4",
	"icon-sm": "size-7 rounded-[min(var(--radius-md),12px)]",
	"icon-lg": "size-9 rounded-lg",
} as const;

export type Variant = keyof typeof VARIANTS;
export type Size = keyof typeof SIZES;

export const cx = (...parts: readonly (string | false | null | undefined)[]): string =>
	parts.filter((part) => typeof part === "string" && part.length > 0).join(" ");

const rounded = /(^|\s)!?rounded-/u;

const sized = (size: Size, extra: string | undefined): string => {
	if (extra === undefined || !rounded.test(extra)) {
		return SIZES[size];
	}
	return SIZES[size].split(" ").filter((token) => !token.startsWith("rounded-")).join(" ");
};

export const buttonClass = (variant: Variant = "default", size: Size = "default", extra?: string): string =>
	cx(BUTTON, VARIANTS[variant], sized(size, extra), extra);

export const Button = <M>(h: Html.H<M>, options: { readonly variant?: Variant; readonly size?: Size; readonly class?: string } = {}) =>
	h.button.attr("type", "button").class(buttonClass(options.variant, options.size, options.class));

const ICON_BUTTON = "no-drag rounded-full text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground dark:aria-pressed:hover:bg-muted";

export const IconButton = <M>(h: Html.H<M>, options: { readonly label: string; readonly class?: string }) =>
	h.button.attr("type", "button").attr("aria-label", options.label).attr("title", options.label).class(buttonClass("ghost", "icon", cx(ICON_BUTTON, options.class)));

const shape = <M>(h: Html.H<M>, tag: string, attrs: Readonly<Record<string, unknown>>) => {
	const values = Object.fromEntries(Object.entries(attrs).map(([key, value]) => [key, String(value)]));
	if (tag === "circle") {
		return h.circle.attrs(values);
	}
	if (tag === "rect") {
		return h.rect.attrs(values);
	}
	if (tag === "line") {
		return h.line.attrs(values);
	}
	if (tag === "polyline") {
		return h.polyline.attrs(values);
	}
	if (tag === "polygon") {
		return h.polygon.attrs(values);
	}
	if (tag === "ellipse") {
		return h.ellipse.attrs(values);
	}
	return h.path.attrs(values);
};

const iconPixels = (extra: string | undefined): number => {
	const match = /(?:^|\s)size-(\d+(?:\.\d+)?)(?:\s|$)/u.exec(extra ?? "");
	if (match === null) {
		return 20;
	}
	return Number(match[1]) * 4;
};

export const Icon = <M>(h: Html.H<M>, name: IconName, extra?: string) => {
	const pixels = iconPixels(extra);
	const drawing = getIconNode(name, pixels);
	const drawn = drawing?.size ?? 24;
	return h.svg.class(extra).attrs({
		xmlns: "http://www.w3.org/2000/svg",
		viewBox: `0 0 ${drawn} ${drawn}`,
		width: String(pixels),
		height: String(pixels),
		fill: "none",
		"aria-hidden": "true",
	}).children((drawing?.nodes ?? []).map(([tag, attrs]) => shape(h, tag, attrs)));
};

export const Field = <M>(h: Html.H<M>, label: string) =>
	h.div.forward((body) => h.section.class("mt-5 first:mt-0").children(h.h3.class("mb-2 text-xs font-medium text-muted-foreground").children(label), body));

export const FIELD = "h-7 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40";
export const MENU_POSITIONER = "isolate z-50 m-0 overflow-visible border-0 bg-transparent p-0";
export const MENU_POPUP = "min-w-36 origin-(--transform-origin) rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none";
export const MENU_ITEM = "flex cursor-default items-center rounded-md px-2 py-1.5 outline-none select-none data-highlighted:bg-muted";
export const FocusInput = Mount.make("FocusInput", {}, (node: HTMLInputElement) =>
	Effect.sync(() => {
		node.focus();
		return Component.noop;
	}));
