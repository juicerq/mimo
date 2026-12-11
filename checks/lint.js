import { basename, dirname, relative, sep } from "node:path";

const pathOf = (context) => relative(process.cwd(), context.filename).split(sep).join("/");

const isMember = (node, object, property) =>
	node?.type === "MemberExpression" &&
	!node.computed &&
	node.object.type === "Identifier" &&
	node.object.name === object &&
	node.property.type === "Identifier" &&
	(property === undefined || node.property.name === property);

const stringOf = (node) => {
	if (node?.type === "Literal" && typeof node.value === "string") {
		return node.value;
	}
	if (node?.type === "TemplateLiteral" && node.expressions.length === 0) {
		return node.quasis[0].value.cooked;
	}
	return null;
};

const sourcesOf = (report) => ({
	ImportDeclaration: (node) => report(node.source),
	ExportNamedDeclaration: (node) => node.source && report(node.source),
	ExportAllDeclaration: (node) => report(node.source),
	ImportExpression: (node) => stringOf(node.source) !== null && report(node.source),
});

const NO_COMMENTS =
	"O código do mimo não tem comentários: o nome, o tipo e a forma dizem o que ele faz, e o porquê vai no commit, no CODE_STANDARDS.md ou no CONTEXT.md. Uma exceção de lint ou de tipo também não entra como comentário: ela mora na configuração (CODE_STANDARDS.md, Fluxo e sintaxe).";

const noComments = {
	meta: { type: "suggestion", docs: { description: "Disallow comments in the app code" } },
	create(context) {
		return {
			Program() {
				for (const comment of context.sourceCode.getAllComments()) {
					context.report({ message: NO_COMMENTS, loc: context.sourceCode.getLoc(comment) });
				}
			},
		};
	},
};

const ZONES = [
	{
		files: "packages/contracts/src/",
		denied: /^(node:|electron$|@effect\/platform-node|@agent\/|@renderer\/|@mimo\/codex-app-server|\.\.\/)/u,
		message:
			"packages/contracts é só Schema e o RpcGroup que a tela e o processo principal combinam: Node, Electron, o agente e a tela não entram aqui, para a tela importar os contratos sem arrastar nada (docs/arquitetura-effect.md, As três partes).",
	},
	{
		files: "apps/agent/src/",
		denied: /^(electron$|@renderer\/)|apps\/desktop/u,
		message:
			"O agente não sabe de Electron nem da tela: o que vem do Electron chega por layer, como Browser.Views, e a tela fala com ele pelo RPC (docs/arquitetura-effect.md, As três partes).",
	},
	{
		files: "apps/desktop/src/renderer/",
		denied: /^(node:|electron$|@effect\/platform-node|@agent\/|@mimo\/codex-app-server)/u,
		message:
			"A tela fala com o processo principal só pelo RpcClient, sobre os contratos de packages/contracts; Node, Electron e o agente ficam do outro lado da MessagePort (docs/arquitetura-effect.md, O transporte).",
	},
	{
		files: "apps/site/src/",
		denied: /^(node:|electron$|@agent\/|@mimo\/|@renderer\/(?!face$))/u,
		message: "A landing page importa da tela só o rosto dos Bots, @renderer/face (docs/arquitetura-effect.md, As três partes).",
	},
];

const boundaries = {
	meta: { type: "problem", docs: { description: "Keep each part of the app on its side of the architecture" } },
	create(context) {
		const path = pathOf(context);
		const zone = ZONES.find((candidate) => path.startsWith(candidate.files));
		if (zone === undefined) {
			return {};
		}
		return sourcesOf((node) => {
			const source = stringOf(node);
			if (source !== null && zone.denied.test(source)) {
				context.report({ message: `${zone.message} Import recusado: "${source}".`, node });
			}
		});
	},
};

const CORE = new Set(["transcript", "facts", "passage", "history", "search", "prompt", "mail"]);

const EDGE_MODULES =
	/^effect\/(Layer|Context|ManagedRuntime|Runtime|Scope|Ref|SynchronizedRef|ScopedRef|SubscriptionRef|Stream|Fiber|FiberSet|FiberMap|FiberHandle|Deferred|Queue|PubSub|Semaphore|Latch|FileSystem|Path|Clock|Random|Cache|Schedule|Config|ConfigProvider|Console|DateTime|sql\/|process\/|http\/|http-api\/|socket\/|rpc\/|reactivity\/|crypto\/)/u;

const coreOf = (context) => {
	const path = pathOf(context);
	if (!path.startsWith("apps/agent/src/") || path.split("/").length !== 4) {
		return null;
	}
	const name = basename(path, ".ts");
	if (!CORE.has(name)) {
		return null;
	}
	return name;
};

const coreMessage = (name, what) =>
	`${name}.ts é núcleo: decide com valores e devolve valores, sem Layer, service, relógio nem acaso, para cada decisão ser lida e testada sem montar um runtime. ${what} (CODE_STANDARDS.md, Núcleo puro e borda).`;

const relativeCore = (source) => {
	const match = /^\.\/([a-z-]+)\.ts$/u.exec(source);
	return match !== null && CORE.has(match[1]);
};

const importsEdge = (source) =>
	EDGE_MODULES.test(source) ||
	/^(node:|@effect\/|@anthropic-ai\/|@mimo\/codex-app-server)/u.test(source) ||
	(source.startsWith("./") && !relativeCore(source) && !source.startsWith("./instructions/"));

const CLOCKS = [
	["Date", "now"],
	["Math", "random"],
	["performance", "now"],
	["crypto", "randomUUID"],
];

const SCHEMA_DEFAULTS = new Set(["withDecodingDefault", "withDecodingDefaultKey", "withConstructorDefault"]);

const schemaDefault = (node) => {
	const call = node.parent;
	const owner = call?.parent;
	return (
		node.property.name === "succeed" &&
		call?.type === "CallExpression" &&
		call.callee === node &&
		owner?.type === "CallExpression" &&
		isMember(owner.callee, "Schema") &&
		SCHEMA_DEFAULTS.has(owner.callee.property.name)
	);
};

const pureCore = {
	meta: { type: "problem", docs: { description: "Keep the pure core free of the edge, the clock and randomness" } },
	create(context) {
		const name = coreOf(context);
		if (name === null) {
			return {};
		}
		return {
			...sourcesOf((node) => {
				const source = stringOf(node);
				if (source !== null && importsEdge(source)) {
					context.report({ message: coreMessage(name, `O núcleo importa só Schema, Option, Result, os contratos e outros módulos do núcleo; "${source}" é borda.`), node });
				}
			}),
			CallExpression(node) {
				const clock = CLOCKS.find(([object, property]) => isMember(node.callee, object, property));
				if (clock !== undefined) {
					context.report({ message: coreMessage(name, `${clock.join(".")}() é uma entrada escondida: receba o valor como argumento.`), node });
				}
			},
			NewExpression(node) {
				if (node.callee.type === "Identifier" && node.callee.name === "Date" && node.arguments.length === 0) {
					context.report({ message: coreMessage(name, "new Date() lê o relógio: receba o tempo como argumento."), node });
				}
			},
			MemberExpression(node) {
				if (isMember(node, "process", "env")) {
					context.report({ message: coreMessage(name, "process.env é uma entrada escondida: receba o valor como argumento."), node });
				}
				if (isMember(node, "Effect") && !schemaDefault(node)) {
					context.report({ message: coreMessage(name, `Effect.${node.property.name} é borda: o núcleo devolve um valor, um Result ou uma união, e só usa Effect.succeed para o padrão de um campo de Schema.`), node });
				}
			},
			TSQualifiedName(node) {
				if (node.left.type === "Identifier" && node.left.name === "Effect") {
					context.report({ message: coreMessage(name, "o tipo Effect é borda: o núcleo devolve um valor, um Result ou uma união."), node });
				}
			},
		};
	},
};

const pascal = (name) =>
	name
		.split("-")
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
		.join("");

const moduleOf = (path) => {
	const file = basename(path).replace(/\.[^.]+$/u, "");
	if (file === "main" || file === "index") {
		return pascal(basename(dirname(path)));
	}
	return pascal(file);
};

const TAGGED = [
	["Schema", "TaggedError"],
	["Context", "Service"],
];

const tagOf = (node) => {
	if (node.callee.type === "CallExpression" && TAGGED.some(([object, property]) => isMember(node.callee.callee, object, property))) {
		return node.arguments[0];
	}
	const named = isMember(node.callee, "Effect", "fn") || isMember(node.callee, "Effect", "withSpan");
	if (isMember(node.callee, "Context", "Reference") || (named && stringOf(node.arguments[0]) !== null)) {
		return node.arguments[0];
	}
	return null;
};

const tagShape = {
	meta: { type: "suggestion", docs: { description: "Name every tag and span after the module that owns it" } },
	create(context) {
		const owner = moduleOf(pathOf(context));
		return {
			CallExpression(node) {
				const argument = tagOf(node);
				if (argument === null) {
					return;
				}
				const tag = stringOf(argument);
				const name = tag?.split(".").at(-1) ?? "Nome";
				if (tag === null || tag !== `${owner}.${name}` || !/^[A-Za-z][A-Za-z0-9_]*$/u.test(name)) {
					context.report({
						message: `A tag tem a forma Modulo.Nome, com o módulo deste arquivo: "${owner}.${name}". É o mesmo caminho que o código usa para chegar nela, como Effect.catchTag("${owner}.${name}", ...) (CODE_STANDARDS.md, Como um módulo é escrito).`,
						node: argument ?? node,
					});
				}
			},
		};
	},
};

const LOGS = new Set(["log", "logTrace", "logDebug", "logInfo", "logWarning", "logError", "logFatal"]);
const EVENT = /^[a-z][a-z0-9]*(_[a-z0-9]+)*(\.[a-z][a-z0-9]*(_[a-z0-9]+)*)+$/u;

const logEvent = {
	meta: { type: "suggestion", docs: { description: "Name every log after its event" } },
	create(context) {
		return {
			CallExpression(node) {
				if (!isMember(node.callee, "Effect") || !LOGS.has(node.callee.property.name)) {
					return;
				}
				const event = stringOf(node.arguments[0]);
				if (event === null || !EVENT.test(event)) {
					context.report({
						message: `O primeiro argumento de um log é o nome do evento, em minúsculas com pontos, como "turn.failed" ou "update.prepare_failed"; os dados vão em Effect.annotateLogs (CODE_STANDARDS.md, A borda com Effect).`,
						node: node.arguments[0] ?? node,
					});
				}
			},
		};
	},
};

const rootOf = (node) => {
	if (node?.type === "CallExpression") {
		return rootOf(node.callee);
	}
	return node;
};

const classShape = {
	meta: { type: "problem", docs: { description: "Allow only classes that extend the library or the platform" } },
	create(context) {
		const check = (node) => {
			if (node.superClass === null) {
				context.report({
					message: "Sem classes próprias: dados são Schema.Struct, comportamento é função de módulo e estado vem de um Layer, de um Scope ou de quem chama. Classe só estendendo uma da biblioteca, como Context.Service ou Schema.TaggedError (CODE_STANDARDS.md, Como um módulo é escrito).",
					node: node.id ?? node,
				});
				return;
			}
			const root = rootOf(node.superClass);
			if (isMember(root, "Schema") && root.property.name !== "TaggedError") {
				context.report({
					message: `Dados são Schema.Struct, nunca Schema.${root.property.name}: o estado é copiado com spread, e a cópia perde a classe. A única classe de schema é o erro, com Schema.TaggedError (CODE_STANDARDS.md, Como um módulo é escrito).`,
					node: node.superClass,
				});
			}
		};
		return { ClassDeclaration: check, ClassExpression: check };
	},
};

const ENTRIES = new Set(["apps/desktop/src/main/index.ts", "apps/desktop/src/renderer/main.ts", "apps/desktop/src/cli/main.ts"]);
const RUNS = new Set(["runPromise", "runPromiseExit", "runSync", "runSyncExit", "runFork", "runCallback"]);

const runAtEntry = {
	meta: { type: "problem", docs: { description: "Run effects only from the entry of each process" } },
	create(context) {
		if (ENTRIES.has(pathOf(context))) {
			return {};
		}
		return {
			MemberExpression(node) {
				if (!node.computed && node.property.type === "Identifier" && RUNS.has(node.property.name)) {
					context.report({
						message: `Cada processo monta os services uma vez, na entrada (${[...ENTRIES].join(", ")}). ${node.property.name} aqui reconstruiria os services a cada chamada: devolva o efeito a quem chama, ou entregue a fiber a um executor de FiberSet.makeRuntime() no escopo (CODE_STANDARDS.md, Rodando efeitos).`,
						node: node.property,
					});
				}
			},
		};
	},
};

export default {
	meta: { name: "mimo" },
	rules: {
		"no-comments": noComments,
		boundaries,
		"pure-core": pureCore,
		"tag-shape": tagShape,
		"log-event": logEvent,
		"class-shape": classShape,
		"run-at-entry": runAtEntry,
	},
};
