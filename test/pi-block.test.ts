// Runs real pi in print mode against a fake OpenAI-compatible provider on localhost.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ext = resolve(import.meta.dir, "../extensions/pi-block.ts");
const hits: string[] = [];
const server = Bun.serve({
	port: 0,
	hostname: "127.0.0.1",
	fetch(req) {
		hits.push(new URL(req.url).pathname);
		const chunk = (delta: object, finish: string | null) =>
			`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
		const body = chunk({ role: "assistant", content: "pong" }, null) + chunk({}, "stop") + "data: [DONE]\n\n";
		return new Response(body, { headers: { "content-type": "text/event-stream" } });
	},
});
const dir = mkdtempSync(join(tmpdir(), "pi-block-test-"));
const provider = (path: string, ids: string[]) => ({
	baseUrl: `http://127.0.0.1:${server.port}/${path}/v1`,
	api: "openai-completions",
	apiKey: "fake",
	models: ids.map((id) => ({ id })),
});

beforeAll(() => writeFileSync(join(dir, "models.json"), JSON.stringify({ providers: { local: provider("local", ["m1", "m2"]), other: provider("other", ["x"]) } })));
afterAll(() => (server.stop(true), rmSync(dir, { recursive: true, force: true })));

// settings: the raw settings.json text, or undefined for no file at all.
async function pi(settings: string | undefined, model: string) {
	rmSync(join(dir, "settings.json"), { force: true });
	if (settings !== undefined) writeFileSync(join(dir, "settings.json"), settings);
	hits.length = 0;
	const proc = Bun.spawn([process.env.PI_BIN ?? "pi", "-p", "--no-session", "--offline", "-e", ext, "--model", model, "ping"], {
		cwd: dir,
		env: { PATH: process.env.PATH ?? "", HOME: dir, PI_CODING_AGENT_DIR: dir, PI_OFFLINE: "1" },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [code, out, err] = await Promise.all([proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
	return { code, out, err, hits: [...hits] };
}

const allow = JSON.stringify({ "pi-block": { local: ["m1"] } });

test("allowed model gets its request", async () => {
	const r = await pi(allow, "local/m1");
	expect(r.hits).toEqual(["/local/v1/chat/completions"]);
	expect(r.out).toContain("pong");
	expect(r.code).toBe(0);
});

test("model not allowed in an allowed provider gets no request", async () => {
	const r = await pi(allow, "local/m2");
	expect(r.hits).toEqual([]);
	expect(r.code).not.toBe(0);
});

test("provider not allowed gets no request", async () => {
	const r = await pi(allow, "other/x");
	expect(r.hits).toEqual([]);
	expect(r.code).not.toBe(0);
});

test("missing allowlist exits non-zero with no request", async () => {
	for (const settings of [undefined, "{}"]) {
		const r = await pi(settings, "local/m1");
		expect(r.hits).toEqual([]);
		expect(r.code).not.toBe(0);
	}
});

test("broken allowlist exits non-zero with no request", async () => {
	for (const settings of ['{"pi-block": "local"}', '{"pi-block": {"local": "m1"}}', '{"pi-block": {"local": [1]}}', "{not json"]) {
		const r = await pi(settings, "local/m1");
		expect(r.hits).toEqual([]);
		expect(r.code).not.toBe(0);
	}
});
