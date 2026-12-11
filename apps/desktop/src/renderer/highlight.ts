import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import { createLowlight } from "lowlight";
import * as Option from "effect/Option";
import type * as View from "effect/ui/View";
import type * as Html from "effect/ui/html/Html";

const LIMIT = 20_000;

const lowlight = createLowlight({ bash, css, diff, go, javascript, json, markdown, python, rust, sql, typescript, xml, yaml });

type Leaf = ReturnType<typeof lowlight.highlight>["children"][number];

const leafView = <M>(h: Html.H<M>, leaf: Leaf): string | View.Content<M> | null => {
	if (leaf.type === "text") {
		return leaf.value;
	}
	if (leaf.type !== "element") {
		return null;
	}
	const classes = Array.isArray(leaf.properties.className) ? leaf.properties.className.join(" ") : "";
	return h.span.class(classes).children(leaf.children.map((child) => leafView(h, child)));
};

export const Highlighted = <M>(h: Html.H<M>, language: Option.Option<string>, value: string): View.Children<M, never> | string => {
	const name = Option.getOrUndefined(language)?.toLowerCase();
	if (name === undefined || value.length > LIMIT || !lowlight.registered(name)) {
		return value;
	}
	return lowlight.highlight(name, value).children.map((leaf) => leafView(h, leaf));
};
