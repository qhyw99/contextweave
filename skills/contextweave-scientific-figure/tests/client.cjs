const assert = require("node:assert/strict");
const test = require("node:test");
const { runBioScene } = require("../scripts/bio_scene.cjs");

test("unavailable mode does not submit a brief", async () => {
  const client = { getCapabilities: async () => ({}) };
  assert.equal((await runBioScene(client, "fast", {})).error.code, "BIO_SCENE_UNAVAILABLE");
});

test("confirmation submits only the selected plan and the user's tweak", async () => {
  const calls = [];
  const client = {
    getCapabilities: async () => ({ bio_scene: { version: 1, operations: { render: "/scientific/bio-scene/render" } } }),
    request: async (url, body) => { calls.push([url, body]); return { status: "ok", session_id: "example" }; },
  };
  await runBioScene(client, "render", { "--plan_id": "selected", "--user_request": "Shorten the title" });
  assert.deepEqual(calls, [["/scientific/bio-scene/render", { plan_id: "selected", tweak: "Shorten the title" }]]);
});

test("rejects an unadvertised aspect before submission", async () => {
  const client = { getCapabilities: async () => ({ bio_scene: { version:1,
    operations:{ plan:"/scientific/bio-scene/plan" }, aspect_ratios:["1:1"] } }) };
  const result = await runBioScene(client, "plan", { "--aspect_ratio":"2:9", "--user_request":"Study summary" });
  assert.equal(result.error.code, "UNSUPPORTED_PREFERENCE");
});
