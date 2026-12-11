import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const HOT = new Set(["button", "link", "textbox", "searchbox", "combobox", "checkbox", "radio", "tab", "menuitem", "option", "switch", "slider", "spinbutton"]);
const FIELDS = new Set(["textbox", "searchbox", "combobox", "spinbutton"]);
const MUTE = new Set([
	"none",
	"presentation",
	"generic",
	"InlineTextBox",
	"LineBreak",
	"IframePresentational",
	"LayoutTable",
	"LayoutTableRow",
	"LayoutTableCell",
	"Iframe",
	"Pre",
	"EmphasizedText",
	"StrongText",
]);
const NAME_LIMIT = 160;
const VALUE_LIMIT = 80;
const SNAPSHOT_LIMIT = 20_000;
const CUT = "\n\n[A página é maior que isto. Os elementos com ref estão todos aqui; parte do texto ficou de fora.]";

const Property = Schema.Struct({ value: Schema.Unknown });
type Property = typeof Property.Type;

const Node = Schema.Struct({
	nodeId: Schema.String,
	parentId: Schema.optionalKey(Schema.String),
	childIds: Schema.optionalKey(Schema.Array(Schema.String)),
	backendDOMNodeId: Schema.optionalKey(Schema.Number),
	ignored: Schema.optionalKey(Schema.Boolean),
	role: Schema.optionalKey(Property),
	name: Schema.optionalKey(Property),
	value: Schema.optionalKey(Property),
	properties: Schema.optionalKey(Schema.Array(Schema.Struct({ name: Schema.String }))),
});
type Node = typeof Node.Type;

const decodeTree = Schema.decodeUnknownOption(Schema.Struct({ nodes: Schema.Array(Node) }));

interface Line {
	readonly text: string;
	readonly acts: boolean;
}

function words(property: Property | undefined, limit: number): string {
	if (typeof property?.value !== "string") {
		return "";
	}
	return property.value.replaceAll(/\s+/gu, " ").trim().slice(0, limit);
}

function describe(node: Node, depth: number, concealed: boolean): Option.Option<Line> {
	const role = words(node.role, NAME_LIMIT);
	const name = words(node.name, NAME_LIMIT);
	const acts = HOT.has(role) && node.backendDOMNodeId !== undefined;
	if (node.ignored === true || MUTE.has(role) || (!acts && !name)) {
		return Option.none();
	}
	const indent = "  ".repeat(depth);
	const label = role === "StaticText" ? `text: ${name}` : `${role}${name ? ` "${name}"` : ""}`;
	const ref = acts ? ` [ref=e${String(node.backendDOMNodeId)}]` : "";
	const value = concealed ? "" : words(node.value, VALUE_LIMIT);
	const shown = value && value !== name ? ` value="${value}"` : "";
	return Option.some({ text: `${indent}- ${label}${ref}${shown}`, acts });
}

function collect(nodes: readonly Node[], manual: boolean) {
	const byId = new Map(nodes.map((node) => [node.nodeId, node]));
	const lines: Line[] = [];
	let allowPhoto = true;

	function walk(node: Node, depth: number, said: string): void {
		const name = words(node.name, NAME_LIMIT);
		const concealed = manual && (FIELDS.has(words(node.role, NAME_LIMIT)) || node.properties?.some((property) => property.name === "editable") === true);
		const line = name && said.includes(name) ? Option.none<Line>() : describe(node, depth, concealed);
		if (Option.isSome(line)) {
			lines.push(line.value);
		}
		if (concealed) {
			allowPhoto = false;
			return;
		}
		for (const id of node.childIds ?? []) {
			const child = byId.get(id);
			if (child) {
				walk(child, Option.isSome(line) ? depth + 1 : depth, Option.isSome(line) ? name || said : said);
			}
		}
	}

	for (const node of nodes) {
		if (!node.parentId || !byId.has(node.parentId)) {
			walk(node, 0, "");
		}
	}
	return { snapshot: fit(lines), allowPhoto };
}

function fit(lines: readonly Line[]): string {
	const whole = lines.map((line) => line.text).join("\n");
	if (whole.length <= SNAPSHOT_LIMIT) {
		return whole;
	}
	const kept: string[] = [];
	let room = SNAPSHOT_LIMIT;
	for (const line of lines) {
		if (!line.acts && line.text.length > room) {
			continue;
		}
		kept.push(line.text);
		room -= line.text.length + 1;
	}
	return `${kept.join("\n")}${CUT}`;
}

export function read(tree: unknown, manual: boolean) {
	return Option.map(decodeTree(tree), (decoded) => collect(decoded.nodes, manual));
}
