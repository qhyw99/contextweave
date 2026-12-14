const fs = require("node:fs");

function failure(code, message) {
  return { status: "error", error: { code, message } };
}

async function runBioScene(client, mode, args) {
  const result = await client.getCapabilities();
  if (result.status === "error") return result;
  const caps = result.bio_scene;
  const endpoint = caps?.operations?.[mode];
  const operations = ["fast", "plan", "render", "revise"];
  const expected = "/scientific/bio-scene" + (mode === "fast" ? "" : "/" + mode);
  if (!operations.includes(mode) || caps?.version !== 1 || endpoint !== expected) {
    return failure("BIO_SCENE_UNAVAILABLE", "当前服务未提供所选的生医绘图操作。");
  }
  let text = args["--user_request"] ?? "";
  if (args["--input_file"]) {
    if (text) return failure("AMBIGUOUS_BRIEF", "请选择文字简报或简报文件。");
    try { text = fs.readFileSync(args["--input_file"], "utf8").replace(/^\uFEFF/, ""); }
    catch { return failure("BRIEF_UNREADABLE", "无法读取本地简报。"); }
  }
  text = text.trim();
  let payload;
  if (mode === "render") {
    if (!args["--plan_id"]) return failure("PLAN_REQUIRED", "请提供已确认的方案编号。");
    payload = { plan_id: args["--plan_id"], tweak: text };
  } else if (mode === "revise") {
    if (!text || !args["--session_id"]) return failure("REVISION_REQUIRED", "请提供原图编号和修改要求。");
    payload = { session_id: args["--session_id"], modification: text };
  } else {
    if (!text) return failure("BRIEF_REQUIRED", "请提供从原材料提炼的科学简报。");
    payload = { user_request: text };
    for (const [key, advertised] of [["style", caps.styles], ["composition", caps.compositions],
                                       ["aspect_ratio", caps.aspect_ratios]]) {
      const value = args["--" + key] ?? "auto";
      if (value !== "auto" && !advertised?.includes(value)) {
        return failure("UNSUPPORTED_PREFERENCE", "服务不支持该偏好：" + key);
      }
      payload[key] = value;
    }
  }
  const response = await client.request(endpoint, payload);
  if (mode === "plan" && response.status === "ok" && (!response.plan_id || !response.preview_card)) {
    return failure("PLAN_INCOMPLETE", "服务未返回完整的方案预览。");
  }
  return response;
}

module.exports = { runBioScene };
