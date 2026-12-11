import { app } from "electron";
import module from "node:module";
import { join } from "node:path";
import * as Early from "./early.ts";

if (!app.requestSingleInstanceLock()) {
	app.quit();
} else {
	app.setDesktopName("mimo.desktop");
	if (process.env["MIMO_SOFTWARE_RENDERING"] === "1") {
		app.commandLine.appendSwitch("disable-gpu-compositing");
	}
	Early.claim();
	void app.whenReady().then(async () => {
		Early.window();
		module.enableCompileCache(join(app.getPath("userData"), "compile-cache"));
		await Promise.race([Early.served, new Promise((resolve) => setTimeout(resolve, 250))]);
		const App = await import("./app.ts");
		App.finish(await App.runtime.runPromiseExit(App.lifetime));
	});
}
