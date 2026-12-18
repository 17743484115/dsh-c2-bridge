import fs from "node:fs";
import path from "node:path";

/**
 * dsh-c2-bridge —— 电脑端 C2 本地直连
 *
 * 2026-12-04 新建：C2 第 3 步用
 *
 * 干什么：
 *   在 127.0.0.1:8093 开一个本地 HTTP 服务，电脑端 C2 直接调：
 *     POST /c2/chat  {text}  → 投进默认会话 → 等回复 → 返回
 *     GET  /c2/ping          → 探活
 *     GET  /c2/status        → 会话状态
 *
 * 和手机直连的区别：
 *   手机直连走服务器 → 插件 → 收件.md → 唤醒
 *   这个走本地 HTTP → 直接投消息 → 拿回复
 *
 */

import { createServer } from "node:http";
import { appendFileSync, mkdirSync, existsSync, copyFileSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";

export const name = "dsh-c2-bridge";
// 上架版 2026-12-18：去掉了硬编码的角色/路径，全部走 ~/.dsh/c2-bridge.json

// 2026-12-05：配置外部化（老用户支持）
// 桥启动时先读 ~/.dsh/c2-bridge.json（有就用，没有用默认）
const 配置文件 = path.join(
  process.env.USERPROFILE || process.env.HOME || ".",
  ".dsh", "c2-bridge.json"
);
let 外部配置 = null;
try {
  if (fs.existsSync(配置文件)) {
    // 2026-12-05：剥掉 BOM（PowerShell 写出来的 UTF-8 常带 BOM，JSON.parse 会报错）
    let 原文 = fs.readFileSync(配置文件, "utf8");
    if (原文.charCodeAt(0) === 0xfeff) 原文 = 原文.slice(1);
    外部配置 = JSON.parse(原文);
  }
} catch (e) {
  // 配置坏了就用默认
}

const 端口 = (外部配置 && 外部配置.port) || 8093;
const 默认会话 = (外部配置 && 外部配置.主会话) || "";

// 角色名册：在 ~/.dsh/c2-bridge.json 里配 "角色们": [{ name, session, cwd }]；没配就只有一个「默认」
const ROOMS = (外部配置 && Array.isArray(外部配置.角色们) && 外部配置.角色们.length)
  ? 外部配置.角色们
  : [{ name: "默认", session: 默认会话, cwd: (外部配置 && 外部配置.cwd) || "" }];

function 找屋(角色) {
  const 名 = String(角色 || (ROOMS[0] && ROOMS[0].name) || "默认").trim();
  const 屋 = ROOMS.find((r) => r.name === 名);
  return 屋 || ROOMS[0];
}
function 选日志文件() {
  const 家 = process.env.USERPROFILE || process.env.HOME || ".";
  const 候选 = [
    path.join(家, "c2-bridge.log"),                       // 用户目录根，最好找
    path.join(家, ".dsh", "c2-bridge.log"),
    path.join(process.env.TEMP || process.env.TMP || 家, "c2-bridge.log"),
  ];
  for (const c of 候选) {
    try {
      const d = path.dirname(c);
      if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
      // 试写一下
      fs.appendFileSync(c, "");
      return c;
    } catch (e) {}
  }
  return 候选[1];   // 兜底
}
const 日志文件 = 选日志文件();

// 2026-12-05：本机钥匙。只有拿得到这把钥匙的进程（我们自己）才能指挥 DSH 干活，
// 避免本机任何软件都能 POST /c2/chat 让 DSH 执行命令。
function 取桥钥匙() {
  const p = path.join(process.env.USERPROFILE || process.env.HOME || ".", ".dsh", "c2-key.txt");
  try {
    if (fs.existsSync(p)) {
      const k = fs.readFileSync(p, "utf8").trim();
      if (k) return k;
    }
  } catch (e) {}
  try {
    const k = randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, k, "utf8");
    return k;
  } catch (e) {
    return "";
  }
}
const 桥钥匙 = 取桥钥匙();

// 危险接口先验钥匙（/c2/ping、/c2/status、/c2/log 不验，方便排查）
function 验钥匙(req) {
  if (!桥钥匙) return true;
  return String(req.headers["x-c2-key"] || "").trim() === 桥钥匙;
}


function 记(s) {
  const 行 = new Date().toISOString() + " " + s + "\n";
  try {
    mkdirSync(dirname(日志文件), { recursive: true });
    appendFileSync(日志文件, 行);
    return;
  } catch (e) {}
  // 兜底：主路径写不了换 TEMP
  try {
    const 备 = path.join(process.env.TEMP || process.env.TMP || ".", "c2-bridge.log");
    appendFileSync(备, 行);
  } catch (e2) {}
}

// 2026-12-05：干活前备份被改的文件（撤销用）
const 家目录 = process.env.USERPROFILE || process.env.HOME || ".";
const 备份根 = (外部配置 && 外部配置.备份根) || path.join(家目录, ".dsh", "c2-bridge-backup");
let 本次备份目录 = "";
let 已备份文件 = new Set();   // 2026-12-05：同一文件只备份一次（第一次=改前）
// 2026-12-05：实时进度（C2 干活时轮询 /c2/progress）
// 2026-12-05：用 globalThis（插件可能被加载多份，各自的 let 变量不共享）
globalThis.__c2进度 = globalThis.__c2进度 || { 在干: false, 角色: "", 步骤: 0, 最后工具: "", 开始时间: 0, 明细: null };

function 建本次备份目录() {
  const 时间 = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  本次备份目录 = 备份根 + "\\" + 时间;
  try { mkdirSync(本次备份目录, { recursive: true }); } catch (e) { 本次备份目录 = ""; }
  return 本次备份目录;
}

function 备份文件(文件路径) {
  try {
    // 2026-12-05：同一文件只备份一次（第一次是改前，最准）
    if (已备份文件.has(文件路径)) return "";
    已备份文件.add(文件路径);
    if (!本次备份目录) 建本次备份目录();
    if (!本次备份目录) return "";
    if (!existsSync(文件路径)) return false;
    const 基名 = 文件路径.replace(/[:\\/]/g, "_");
    // 2026-12-05：同名文件多次备份要加序号，否则互相覆盖（撤销回不到最初）
    let 目标 = 本次备份目录 + "\\" + 基名;
    let 序 = 1;
    while (existsSync(目标)) {
      目标 = 本次备份目录 + "\\" + 基名 + "." + 序;
      序++;
    }
    mkdirSync(dirname(目标), { recursive: true });
    copyFileSync(文件路径, 目标);
    return 目标;   // 2026-12-05：返回备份的完整路径（撤销要用）
  } catch (e) {
    记("备份失败：" + (e && e.message ? e.message : String(e)));
    return "";
  }
}

function 造用户消息(文本) {
  return {
    id: randomUUID(),
    role: "user",
    content: [{ type: "text", text: 文本 }],
    source: { kind: "user" },
  };
}

export function apply(ctx) {
  try { 记("=== 插件加载开始 ==="); } catch (e) {}
  let 服务 = null;
  let  disposing = false;

  function svc(n) {
    try {
      return ctx.get?.(n);
    } catch (e) {
      return undefined;
    }
  }

  async function setupFn(agentCtx) {
    const presets = agentCtx.get?.("agentPresets");
    if (presets?.mount) await presets.mount(agentCtx);
  }

  // 拿到某个角色的会话（已在跑 / 存档恢复 / 现开）
  async function 拿会话(角色) {
    const 屋 = 找屋(角色);
    const sid = 屋.session;
    const agents = svc("agents");
    if (!agents) return undefined;

    if (typeof agents.get === "function") {
      const live = agents.get(sid);
      if (live) return live;
    }

    const selection = svc("agentDefaultModel")?.currentSelection?.();
    const agentOptions = selection
      ? { provider: selection.provider, model: selection.model }
      : {};

    try {
      const resumed = await agents.resume({
        resumeSessionId: sid,
        agentOptions,
        setup: setupFn,
      });
      记("会话已恢复：" + 屋.name);
      return resumed?.agent ?? resumed;
    } catch (e) {
      记("恢复失败(" + 屋.name + ")：" + (e && e.message ? e.message : String(e)));
    }

    if (typeof agents.create === "function") {
      try {
        const created = await agents.create({
          sessionId: sid,
          meta: { cwd: 屋.cwd },
          agentOptions,
          setup: setupFn,
        });
        记("现开会话：" + 屋.name);
        return created?.agent ?? created;
      } catch (e) {
        记("现开失败(" + 屋.name + ")：" + (e && e.message ? e.message : String(e)));
      }
    }
    return undefined;
  }

  // 投一条消息、等回复、返回文本 + 工具调用明细
  async function 说(agent, 文本) {
    if (!agent || typeof agent.followup !== "function") {
      throw new Error("会话不可用");
    }
    const session = agent.session;
    // 等空闲
    if (typeof agent.whenIdle === "function") {
      await agent.whenIdle();
    }
    const 起 = session ? Number(session.seq) || 0 : 0;
    const 起时 = Date.now();
    // 2026-12-05：明细提前定义（实时监控要往里推备份）
    const 明细 = { 读: 0, 写: 0, 命令: 0, 文件: [], 用时: 0, 步骤: 0, 成功: true, 脑子: "", 备份: [] };
    globalThis.__c2进度 = { 在干: true, 角色: (agent && agent.name) || "", 步骤: 0, 最后工具: "", 开始时间: Date.now(), 明细: 明细 };
    // 2026-12-05：干活时每 50ms 检查事件，write/edit 前抢先备份（tool/call 是执行前事件）
    已备份文件.clear();
    建本次备份目录();
    let 已见调用 = new Set();
    const 监控 = setInterval(() => {
      try {
        const 事件们 = session && typeof session.snapshotEvents === "function"
          ? session.snapshotEvents(起)
          : session && Array.isArray(session.events) ? session.events : [];
        for (const ev of 事件们) {
          if (Number(ev.seq) < 起) continue;
          if (String(ev.type) !== "tool/call") continue;
          const d = ev.data || {};
          const 名 = String(d.name || "");
          const k = String(d.callId || ev.seq);
          if (已见调用.has(k)) continue;
          已见调用.add(k);
          let 参 = d.arguments;
          if (typeof 参 === "string") { try { 参 = JSON.parse(参); } catch (e) { 参 = {}; } }
          // 2026-12-05：步骤统计所有工具调用（不只 write/edit）
          const 进 = globalThis.__c2进度;
          进.最后工具 = 名;
          进.步骤 = (进.步骤 || 0) + 1;
          // 只有写/改才备份
          const 是改 = /^write$|^edit$|WriteFile|改|save/i.test(名);
          const 文件 = 是改 ? (参?.file_path || 参?.path || 参?.filename || "") : "";
          if (文件) {
            const 路径4 = 备份文件(文件);
            if (路径4) {
              明细.备份.push({ 原文件: 文件, 备份: 路径4 });
              记("实时备份：" + 文件 + " → " + 路径4);
            }
          }
        }
      } catch (e) {}
    }, 50);
    agent.followup(造用户消息(文本));
    if (typeof agent.whenIdle === "function") {
      await agent.whenIdle();
    }
    clearInterval(监控);
    globalThis.__c2进度 = { 在干: false, 角色: "", 步骤: 0, 最后工具: "", 开始时间: 0, 明细: null };
    const 用时 = Number(((Date.now() - 起时) / 1000).toFixed(1));

    // 从事件里取最后一条 assistant 文本 + 工具调用明细
    let 出 = "";
    // 2026-12-05：明细已在上面定义，这里只补用量
    明细.用时 = 用时;
    const 类型名单 = new Set();
    try {
      const 事件们 =
        session && typeof session.snapshotEvents === "function"
          ? session.snapshotEvents(起)
          : session && Array.isArray(session.events)
            ? session.events
            : [];
      for (const ev of 事件们) {
        if (Number(ev.seq) < 起) continue;
        const 类 = String(ev.type || "");
        类型名单.add(类);
        // 回复文本
        if (类 === "assistant/message") {
          const 拼 = (ev.data?.message?.content ?? [])
            .filter((b) => b?.type === "text")
            .map((b) => b.text ?? "")
            .join("");
          if (拼) 出 = 拼;
        }
        // 2026-12-05：收集 脑子(model) / 步骤数 / 成功状态
        if (类 === "request/header") {
          try {
            const cfg = ev.data?.header?.config || {};
            if (cfg.model) 明细.脑子 = String(cfg.model);
          } catch (e) {}
        }
        if (类 === "step/end") {
          明细.步骤 = (明细.步骤 || 0) + 1;
        }
        if (类 === "turn/end") {
          try {
            const k = ev.data?.reason?.kind || '';
            明细.成功 = (k === "completed");
            明细.结束原因 = k;
          } catch (e) {}
        }
        // 工具调用（兼容多种命名）
        const 是工具 = /tool/i.test(类);
        if (是工具) {
          const d = ev.data || {};
          // 2026-12-04 调试：打出 tool 事件的结构，摸清字段名
          记("TOOL事件[" + 类 + "] keys=" + Object.keys(d).join(",") + " data=" + JSON.stringify(d).slice(0, 300));
          // 工具名在 d.name
          const 名 = String(d.name || d.tool || d.toolName || d.kind || "");
          // 2026-12-04：arguments 是 JSON **字符串**，先解析再取文件
          let 参 = d.arguments !== undefined ? d.arguments : (d.args || d.input || d.params || {});
          if (typeof 参 === "string") {
            try { 参 = JSON.parse(参); } catch (e) { 参 = { raw: 参 }; }
          }
          const 参串 = JSON.stringify(参);
          // 2026-12-05：write/edit 前备份文件（撤销用）
          if (/^write$|^edit$|WriteFile|改|save/i.test(名)) {
            try {
              const 参2 = 参 || {};
              const 文件2 = 参2.file_path || 参2.path || 参2.filename || "";
              const 备份路径 = 文件2 ? 备份文件(文件2) : "";
              if (备份路径) {
                if (!明细.备份) 明细.备份 = [];
                明细.备份.push({ 原文件: 文件2, 备份: 备份路径 });
                记("已备份：" + 文件2 + " → " + 备份路径);
              }
            } catch (e) {}
          }
          // 2026-12-05：工具名覆盖全（read/write/edit/pwsh/glob/grep/...）
          if (/^read$|ReadFile|读|open/i.test(名)) 明细.读++;
          else if (/^write$|^edit$|WriteFile|改|save/i.test(名)) 明细.写++;
          else if (/^bash$|^pwsh$|shell|exec|命令|^run$/i.test(名)) 明细.命令++;
          else if (/^glob$|^grep$|search|find/i.test(名)) 明细.命令++;
          // 文件名（从参数里找，路径原样保留）
          const 文件们 = 参串.match(/[A-Za-z]:[\\/][^"]+?\.(md|txt|py|js|json|html|css|docx|xlsx|yaml|yml)|[\w\u4e00-\u9fa5]+\.(md|txt|py|js|json|html|css|docx|xlsx|yaml|yml)/g) || [];
          for (let f of 文件们) {
            f = f.replace(/\\\\/g, "\\");   // 双反斜杠还原成单
            if (明细.文件.length < 6 && !明细.文件.includes(f)) 明细.文件.push(f);
          }
        }
      }
    } catch (e) {
      记("取事件失败：" + e.message);
    }
    记("事件类型：" + Array.from(类型名单).join(","));
    return { 回复: 出.trim(), 明细 };
  }

  function 回(响应, 码, 体, 额外头) {
    const 头 = Object.assign(
      {
        "content-type": "application/json; charset=utf-8",
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "content-type",
        "access-control-allow-methods": "GET,POST,OPTIONS",
        "cache-control": "no-store",
      },
      额外头 || {}
    );
    响应.writeHead(码, 头);
    响应.end(JSON.stringify(体));
  }

  async function 读体(req) {
    return new Promise((resolve) => {
      let 串 = "";
      req.on("data", (c) => {
        串 += c;
        if (串.length > 200000) 串 = 串.slice(0, 200000);
      });
      req.on("end", () => resolve(串));
      req.on("error", () => resolve(""));
    });
  }

  服务 = createServer(async (req, res) => {
    try {
      // CORS 预检
      if (req.method === "OPTIONS") {
        回(res, 204, {});
        return;
      }
      const 路 = (req.url || "").split("?")[0];

      if (req.method === "GET" && 路 === "/c2/ping") {
        回(res, 200, { ok: true, service: "dsh-c2-bridge", pid: process.pid });
        return;
      }

      if (req.method === "GET" && 路 === "/c2/log") {
        // 2026-12-05：网页直接看日志，省得用户到处找文件
        let 行们 = [];
        try {
          const 全 = readFileSync(日志文件, "utf8");
          行们 = 全.split("\n").filter(Boolean).slice(-120);
        } catch (e) {}
        let 备行们 = [];
        try {
          const 备2 = path.join(process.env.TEMP || process.env.TMP || ".", "c2-bridge.log");
          const 全2 = readFileSync(备2, "utf8");
          备行们 = 全2.split("\n").filter(Boolean).slice(-40);
        } catch (e) {}
        回(res, 200, {
          ok: true,
          日志文件,
          角色们: ROOMS.map((r) => r.name),
          主会话: 默认会话,
          会话数: ROOMS.length,
          行们,
          备用日志: 备行们,
        });
        return;
      }
      if (req.method === "GET" && 路 === "/c2/status") {
        const agents = svc("agents");
        let 活 = false;
        try {
          if (agents && typeof agents.get === "function") {
            活 = !!agents.get(默认会话);
          }
        } catch (e) {}
        回(res, 200, { ok: true, 会话在线: 活, 端口, 角色们: ROOMS.map((r) => r.name) });
        return;
      }

      if (req.method === "GET" && 路 === "/c2/progress") {
        回(res, 200, { ok: true, ...(globalThis.__c2进度 || {}) });
        return;
      }

      if (req.method === "POST" && 路 === "/c2/undo") {
        if (!验钥匙(req)) {
          回(res, 401, { ok: false, error: "没有桥钥匙（C2 未授权）" });
          return;
        }
        const 原 = await 读体(req);
        let 体 = {};
        try { 体 = JSON.parse(原 || "{}"); } catch (e) {}
        const 备份们 = 体.备份 || [];
        if (!备份们.length) {
          回(res, 400, { ok: false, error: "没有可撤销的文件" });
          return;
        }
        let 恢复 = 0;
        for (const 文件 of 备份们) {
          try {
            // 2026-12-05：文件可能是 {原文件, 备份} 或纯路径
            const 原文件 = (typeof 文件 === "object" && 文件) ? (文件.原文件 || "") : String(文件);
            const 备份路径5 = (typeof 文件 === "object" && 文件) ? (文件.备份 || "") : "";
            if (备份路径5 && existsSync(备份路径5) && 原文件) {
              mkdirSync(dirname(原文件), { recursive: true });
              copyFileSync(备份路径5, 原文件);
              恢复++;
            }
          } catch (e) { 记("撤销失败：" + (e && e.message ? e.message : String(e))); }
        }
        记("撤销完成：恢复 " + 恢复 + " 个文件");
        回(res, 200, { ok: true, 恢复 });
        return;
      }

      if (req.method === "POST" && 路 === "/c2/chat") {
        if (!验钥匙(req)) {
          记("拒绝：没有桥钥匙");
          回(res, 401, { ok: false, error: "没有桥钥匙（C2 未授权）" });
          return;
        }
        const 原 = await 读体(req);
        let 体 = {};
        try {
          体 = JSON.parse(原 || "{}");
        } catch (e) {
          回(res, 400, { ok: false, error: "不是 JSON" });
          return;
        }
        const 文本 = String(体.text || "").trim();
        const 角色 = String(体.角色 || 体.role || (ROOMS[0] && ROOMS[0].name) || "默认").trim();
        if (!文本) {
          回(res, 400, { ok: false, error: "text 不能为空" });
          return;
        }
        记("收到（" + 角色 + "）：" + 文本.slice(0, 40));
        const agent = await 拿会话(角色);
        if (!agent) {
          回(res, 503, { ok: false, error: "默认会话不可用（DSH 可能没开或者会话被占）" });
          return;
        }
        let 结果 = null;
        try {
          结果 = await 说(agent, 文本);
        } catch (e) {
          记("说失败：" + (e && e.message ? e.message : String(e)));
          回(res, 500, { ok: false, error: "会话出错：" + (e && e.message ? e.message : String(e)) });
          return;
        }
        const 回复 = (结果 && 结果.回复) || "";
        const 明细 = (结果 && 结果.明细) || {};
        // 2026-12-05：会话停在"等你批准/回答"上时，别只报"失败"，说清楚该怎么办
        if (明细.结束原因 === "blocked") {
          记("会话被挡住：" + 角色 + "（blocked）");
          回(res, 200, {
            ok: false,
            error: "这个会话停在「等你批准 / 回答」上，请先去 DSH 打开它处理掉，再回来发",
            blocked: true,
            角色,
          });
          return;
        }
        记("回了：" + 回复.slice(0, 40) + " 明细=" + JSON.stringify(明细));
        回(res, 200, { ok: true, reply: 回复, 明细 });
        return;
      }

      回(res, 404, { ok: false, error: "没有这个接口" });
    } catch (e) {
      记("处理出错：" + (e && e.message ? e.message : String(e)));
      try {
        回(res, 500, { ok: false, error: String(e && e.message ? e.message : e) });
      } catch (e2) {}
    }
  });

  服务.listen(端口, "127.0.0.1", () => {
    记("C2 桥已开：http://127.0.0.1:" + 端口 + "（会话 " + 默认会话.slice(0, 18) + "）");
  });
  服务.on("error", (e) => {
    记("端口监听失败：" + e.message);
  });

  ctx.on?.("dispose", () => {
    disposing = true;
    try {
      服务 && 服务.close();
    } catch (e) {}
  });
}
