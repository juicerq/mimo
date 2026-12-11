import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "electron-vite";
import agent from "../agent/package.json" with { type: "json" };

const markdownAsText: Plugin = {
	name: "markdown-as-text",
	transform(code, id) {
		if (!id.endsWith(".md")) {
			return null;
		}
		return { code: `export default ${JSON.stringify(code)};`, map: null };
	},
};

const workspace = (name: string): boolean => name.startsWith("@mimo/");

export default defineConfig({
	main: {
		plugins: [markdownAsText],
		resolve: { alias: { "@agent": fileURLToPath(new URL("../agent/src", import.meta.url)) } },
		build: {
			externalizeDeps: {
				include: Object.keys(agent.dependencies).filter((name) => !workspace(name)),
				exclude: ["@mimo/contracts", "@mimo/codex-app-server"],
			},
		},
	},
	preload: {
		build: {
			rollupOptions: { output: { format: "cjs", entryFileNames: "[name].cjs" } },
		},
	},
	renderer: {
		plugins: [tailwindcss()],
		resolve: { alias: { "@renderer": fileURLToPath(new URL("src/renderer", import.meta.url)) } },
	},
});
