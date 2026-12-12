import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "electron-vite";

const markdownAsText: Plugin = {
	name: "markdown-as-text",
	transform(code, id) {
		if (!id.endsWith(".md")) {
			return null;
		}
		return { code: `export default ${JSON.stringify(code)};`, map: null };
	},
};

const keepUiRegistrations: Plugin = {
	name: "keep-effect-ui-registrations",
	transform(code, id) {
		if (!id.includes("/effect/dist/ui/")) {
			return null;
		}
		return { code, map: null, moduleSideEffects: true };
	},
};

export default defineConfig({
	main: {
		plugins: [markdownAsText],
		resolve: { alias: { "@agent": fileURLToPath(new URL("../agent/src", import.meta.url)) } },
		build: {
			externalizeDeps: {
				include: ["@anthropic-ai/claude-agent-sdk", "ws", "baileys", "qrcode"],
				exclude: ["@mimo/contracts", "@mimo/codex-app-server", "effect", "@effect/platform-node", "@effect/platform-node-shared", "@effect/sql-sqlite-node"],
			},
		},
	},
	preload: {
		build: {
			rollupOptions: {
				input: {
					index: fileURLToPath(new URL("src/preload/index.ts", import.meta.url)),
					login: fileURLToPath(new URL("src/preload/login.ts", import.meta.url)),
				},
				output: { format: "cjs", entryFileNames: "[name].cjs" },
			},
		},
	},
	renderer: {
		plugins: [tailwindcss(), keepUiRegistrations],
		resolve: { alias: { "@renderer": fileURLToPath(new URL("src/renderer", import.meta.url)) } },
	},
});
