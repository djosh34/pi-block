import type { Provider, ProviderAuth } from "@earendil-works/pi-ai";
import { type ExtensionAPI, ModelRuntime, SettingsManager } from "@earendil-works/pi-coding-agent";

// Provider id to allowed model ids; "*" allows every model of that provider.
type Allowlist = Record<string, string[]>;
type ModelRef = { provider: string; id: string };
type Wrapper = Provider & { piBlock: true };

// Exit, not throw: a throw does not stop /new, /resume or --list-models.
function fail(reason: unknown): never {
	console.error(`pi-block: ${reason}`);
	process.exit(1);
}

// pi.getSettings() throws while extensions load. Global only, so a project cannot widen it.
function readAllowlist(): Allowlist {
	const options = { projectTrusted: false };
	const settings = SettingsManager.create(process.cwd(), undefined, options).getSettings();
	const list: unknown = (settings as Record<string, unknown>)["pi-block"];
	const isIds = (ids: unknown) => Array.isArray(ids) && ids.every((id) => typeof id === "string");
	const isMap = !!list && typeof list === "object" && !Array.isArray(list);
	if (!isMap || !Object.values(list).every(isIds))
		fail('settings key "pi-block" must be { "<provider>": ["<model id>" | "*", ...] }');
	return list as Allowlist;
}

export default async function piBlock(pi: ExtensionAPI) {
	const allow = readAllowlist();
	const ids = (provider: string) => (Object.hasOwn(allow, provider) ? allow[provider] : null);
	const allowed = (m: ModelRef) => !!ids(m.provider)?.some((id) => id === "*" || id === m.id);
	const keep = <T extends ModelRef>(models: readonly T[]) => models.filter(allowed);
	const refuse = (): never => { throw new Error("pi-block: provider or model not allowed"); };
	const check = (m?: ModelRef) => {
		if (!m || !allowed(m)) fail(`model ${m?.provider}/${m?.id} not allowed`);
	};
	// A provider missing from the list looks unconfigured: no key, no login, no catalog fetch.
	const none = async () => undefined;
	const auth: ProviderAuth = {
		apiKey: { name: "blocked", login: refuse, check: none, resolve: none },
	};

	// Recognized by marker, not id: pi's llama.cpp extension replaces a wrapper under the same id.
	function guard(p: Provider) {
		if ((p as Partial<Wrapper>).piBlock || ids(p.id)?.includes("*")) return;
		const overrides: Partial<Wrapper> = {
			piBlock: true,
			// getModels must stay unfiltered: pi routes a call through this checked stream only when
			// the model's API is in getModels(). Any other model takes pi's generic API path and skips
			// the check; that is how a blocked models.json model with another API leaked before.
			getAllModels: () => keep(p.getAllModels?.() ?? p.getModels()),
			filterModels: keep,
			filterAllModels: keep,
			stream: (m, c, o) => (allowed(m) ? p.stream(m, c, o) : refuse()),
			streamSimple: (m, c, o) => (allowed(m) ? p.streamSimple(m, c, o) : refuse()),
			...(ids(p.id) ? {} : { auth, refreshModels: undefined }),
		};
		// The prototype keeps every other member of the original provider.
		pi.registerProvider(Object.assign(Object.create(p) as Provider, overrides));
	}

	(await ModelRuntime.create({ refreshOnCreate: false })).getProviders().forEach(guard);
	// Built-in extensions (llama.cpp) add providers after load, so wrap again at session start.
	pi.on("session_start", (_e, { modelRegistry: r }) => {
		try {
			for (const id of r.getRegisteredProviderIds())
				guard(r.getRegisteredNativeProvider(id) ?? r.getProvider(id)!);
		} catch (e) {
			fail(e);
		}
	});
	// Backstops for providers added later. Summaries use the selected model and skip
	// before_provider_request, so selecting a model not allowed must exit too.
	pi.on("model_select", (e) => check(e.model));
	pi.on("before_provider_request", (_e, ctx) => check(ctx.model));
}
