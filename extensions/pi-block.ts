import { type ExtensionAPI, ModelRuntime, SettingsManager } from "@earendil-works/pi-coding-agent";
// Blocks every model provider and model not in the "pi-block" settings key. Bad config exits pi.
export default async function (pi: ExtensionAPI) {
	const fail = (e: unknown): never => (console.error(`pi-block: ${e}`), process.exit(1));
	// pi.getSettings() cannot be called while extensions load, so ask pi's settings engine directly; global settings only.
	const allow = (SettingsManager.create(process.cwd(), undefined, { projectTrusted: false }).getSettings() as any)["pi-block"];
	if (!allow || typeof allow !== "object" || Array.isArray(allow) || Object.values(allow).some((ids) => !Array.isArray(ids) || ids.some((id) => typeof id !== "string")))
		fail('settings key "pi-block" must be { "<provider>": ["<model id>" | "*", ...] }');
	const ok = (m: { provider: string; id: string }) => Object.hasOwn(allow, m.provider) && allow[m.provider].some((id: string) => id === "*" || id === m.id);
	const keep = <T extends { provider: string; id: string }>(models: readonly T[]) => models.filter(ok);
	const deny = (): never => { throw new Error("pi-block: provider or model not allowed"); };
	const guard = (p: any) => {
		if (p.piBlock || (Object.hasOwn(allow, p.id) && allow[p.id].includes("*"))) return; // already wrapped, or fully allowed
		// getModels stays unfiltered so pi routes every call through the checked stream below; listing uses getAllModels.
		pi.registerProvider(Object.assign(Object.create(p), {
			piBlock: true, getAllModels: () => keep(p.getAllModels?.() ?? p.getModels()),
			filterModels: keep,
			filterAllModels: keep,
			stream: (m: any, c: any, o: any) => (ok(m) ? p.stream(m, c, o) : deny()),
			streamSimple: (m: any, c: any, o: any) => (ok(m) ? p.streamSimple(m, c, o) : deny()),
			...(Object.hasOwn(allow, p.id) ? {} : { auth: { apiKey: { name: "blocked", login: deny, check: async () => undefined, resolve: async () => undefined } }, refreshModels: undefined }),
		}));
	};
	(await ModelRuntime.create({ refreshOnCreate: false })).getProviders().forEach(guard);
	// Backstops for providers that appear later (a live models.json refresh): exit when a model not allowed is selected or requested.
	pi.on("model_select", (e) => { if (!ok(e.model)) fail(`model ${e.model.provider}/${e.model.id} not allowed`); });
	pi.on("before_provider_request", (_e, ctx) => { if (!ctx.model || !ok(ctx.model)) fail(`model ${ctx.model?.provider}/${ctx.model?.id} not allowed`); });
	// Providers registered by pi's built-in extensions (llama.cpp) replace or miss the wrappers above; wrap them once the session exists.
	pi.on("session_start", (_e, ctx) => { try { ctx.modelRegistry.getRegisteredProviderIds().forEach((id) => guard(ctx.modelRegistry.getRegisteredNativeProvider(id) ?? ctx.modelRegistry.getProvider(id))); } catch (e) { fail(e); } });
}
