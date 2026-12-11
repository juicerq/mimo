import { homedir } from "node:os";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

const HOME_DIR = ".mimo";
const ENV_FILE = ".env";

export interface Interface {
	readonly data: (...segments: readonly string[]) => string;
	readonly personal: (...segments: readonly string[]) => string;
	readonly user: (...segments: readonly string[]) => string;
}

export class Service extends Context.Service<Service, Interface>()("Home.Service") {}

const make = Effect.gen(function* () {
	const path = yield* Path.Path;
	const user = homedir();
	const mimo = path.join(user, HOME_DIR);
	const configured = yield* Config.option(Config.String("MIMO_DATA_DIR"));
	const data = Option.match(configured, {
		onNone: () => mimo,
		onSome: (dir) => path.resolve(dir),
	});
	return Service.of({
		data: (...segments) => path.join(data, ...segments),
		personal: (...segments) => path.join(mimo, ...segments),
		user: (...segments) => path.join(user, ...segments),
	});
});

const settings = Effect.gen(function* () {
	const path = yield* Path.Path;
	const env = ConfigProvider.fromEnv();
	return yield* ConfigProvider.fromDotEnv({ path: path.join(homedir(), HOME_DIR, ENV_FILE) }).pipe(
		Effect.map((file) => ConfigProvider.orElse(env, file)),
		Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(env)),
	);
});

export const configLayer = ConfigProvider.layer(settings);

export const layer = Layer.effect(Service, make);
