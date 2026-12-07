import { type ExtensionAPI, ModelRuntime, SettingsManager } from "@earendil-works/pi-coding-agent";

// Blocks every model provider and model not in the "pi-block" settings key. Bad config throws, so pi exits.
export default async function (pi: ExtensionAPI) {
	// pi.getSettings() cannot be called while extensions load, so ask pi's settings engine directly; global settings only.
	const allow = (SettingsManager.create(process.cwd(), undefined, { projectTrusted: false }).getSettings() as any)["pi-block"];
	if (!allow || typeof allow !== "object" || Array.isArray(allow) || Object.values(allow).some((ids) => !Array.isArray(ids) || ids.some((id) => typeof id !== "string")))
		throw new Error('pi-block: settings key "pi-block" must be { "<provider>": ["<model id>" | "*", ...] }');
	const ok = (m: { provider: string; id: string }) => Object.hasOwn(allow, m.provider) && allow[m.provider].some((id: string) => id === "*" || id === m.id);
	const keep = <T extends { provider: string; id: string }>(models: readonly T[]) => models.filter(ok);
	const deny = (): never => { throw new Error("pi-block: provider or model not allowed"); };
	const runtime = await ModelRuntime.create({ refreshOnCreate: false });
	for (const p of runtime.getProviders()) {
		if (Object.hasOwn(allow, p.id) && allow[p.id].includes("*")) continue;
		// getModels stays unfiltered so pi routes every call through the checked stream below; listing uses getAllModels.
		pi.registerProvider(Object.assign(Object.create(p), {
			getAllModels: () => keep(p.getAllModels?.() ?? p.getModels()),
			filterModels: keep,
			filterAllModels: keep,
			stream: (m: any, c: any, o: any) => (ok(m) ? p.stream(m, c, o) : deny()),
			streamSimple: (m: any, c: any, o: any) => (ok(m) ? p.streamSimple(m, c, o) : deny()),
			...(Object.hasOwn(allow, p.id) ? {} : { auth: { apiKey: { name: "blocked", login: deny, check: async () => undefined, resolve: async () => undefined } }, refreshModels: undefined }),
		}));
	}
}
