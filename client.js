// dsh-c2-bridge — 浏览器那一半（2026-12-18 上架版）
//
// 挂在插件详情页：plugins.bundle.config（按包名 dsh-c2-bridge 这个 key）。
// 让用户点一下会话就绑上，不用手写 ~/.dsh/c2-bridge.json。
// 数据走宿主同源接口：/c2-bridge/ui/state、/c2-bridge/ui/bind、/c2-bridge/ui/new。
window.__ModuleLoader__.load({
  id: "dsh-c2-bridge",
  factory(require) {
    const React = require("react");
    const h = React.createElement;

    const 中文时间 = (ms) => {
      try {
        const d = new Date(ms);
        const z = (n) => String(n).padStart(2, "0");
        return d.getFullYear() + "-" + z(d.getMonth() + 1) + "-" + z(d.getDate()) + " " + z(d.getHours()) + ":" + z(d.getMinutes());
      } catch (e) { return ""; }
    };

    const 短id = (id) => {
      const s = String(id || "");
      if (s.length <= 20) return s;
      return s.slice(0, 13) + "…" + s.slice(-5);
    };

    const 样式 = {
      卡: {
        border: "1px solid var(--dsw-alias-border-l1)",
        borderRadius: 12,
        padding: "14px 16px",
        display: "grid",
        gap: 10,
        background: "var(--dsw-alias-bg-layer-1)",
        color: "var(--dsw-alias-label-primary)",
        fontSize: 13,
        lineHeight: "20px",
      },
      标: { fontSize: 15, fontWeight: 600, margin: 0 },
      灰: { color: "var(--dsw-alias-label-secondary)", margin: 0 },
      行: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" },
      按钮: {
        border: "1px solid var(--dsw-alias-border-l2)",
        borderRadius: 10,
        padding: "7px 14px",
        background: "var(--dsw-alias-bg-layer-2)",
        color: "var(--dsw-alias-label-primary)",
        cursor: "pointer",
        fontSize: 13,
        fontWeight: 500,
        transition: "all .12s ease",
      },
      主按钮: {
        border: "1px solid var(--dsw-alias-brand-primary)",
        borderRadius: 8,
        padding: "5px 12px",
        background: "var(--dsw-alias-brand-primary)",
        color: "var(--dsw-alias-bg-base)",
        cursor: "pointer",
        fontWeight: 600,
        fontSize: 13,
      },
      列表: {
        maxHeight: 300,
        overflowY: "auto",
        border: "1px solid var(--dsw-alias-border-l1)",
        borderRadius: 10,
      },
      项: (选) => ({
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "7px 10px",
        cursor: "pointer",
        background: 选 ? "var(--dsw-alias-bg-layer-2)" : "transparent",
        borderBottom: "1px solid var(--dsw-alias-border-l1)",
      }),
      错: { color: "var(--dsw-alias-state-error-primary)", margin: 0 },
      好: { color: "var(--dsw-alias-state-success-primary)", margin: 0 },
    };

    function 直连桥配置(props) {
      const view = (props && props.view) || "page";
      const [st, setSt] = React.useState(null);
      const [err, setErr] = React.useState("");
      const [busy, setBusy] = React.useState(false);
      const [sel, setSel] = React.useState("");
      const [试话, set试话] = React.useState(null);
      const [试中, set试中] = React.useState(false);
      const [新名, set新名] = React.useState("");
      const [二维码, set二维码] = React.useState(null);
      const live = React.useRef(true);

      React.useEffect(() => {
        live.current = true;
        return () => { live.current = false; };
      }, []);

      const 吃 = async (r) => {
        let j = null;
        try { j = await r.json(); } catch (e) {}
        if (!j || j.ok !== true) throw new Error((j && j.error) || ("HTTP " + r.status));
        if (live.current) { setSt(j); setErr(""); }
        return j;
      };

      const 拉 = async () => {
        try {
          const r = await fetch("/c2-bridge/ui/state", { cache: "no-store" });
          await 吃(r);
        } catch (e) {
          if (live.current) setErr("拿不到状态：" + (e && e.message ? e.message : e));
        }
      };

      React.useEffect(() => { 拉(); }, []);

      React.useEffect(() => {
        const 手 = st && st.手机;
        if (!手 || 手.owner) { set二维码(null); return; }
        let alive = true;
        fetch("/c2-bridge/ui/qr?code=" + encodeURIComponent(手.code || ""))
          .then((r) => r.json())
          .then((j) => { if (alive && j && j.ok) set二维码(j); })
          .catch(() => {});
        return () => { alive = false; };
      }, [st && st.手机 && st.手机.code, st && st.手机 && st.手机.owner]);

      const 做 = async (名, url, body) => {
        if (busy) return;
        setBusy(true);
        setErr("");
        try {
          const r = await fetch(url, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body || {}),
          });
          await 吃(r);
        } catch (e) {
          if (live.current) setErr(名 + "失败：" + (e && e.message ? e.message : e));
        } finally {
          if (live.current) setBusy(false);
        }
      };

      const 试一句 = async () => {
        if (试中) return;
        set试中(true);
        set试话(null);
        try {
          const r = await fetch("/c2-bridge/ui/test", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{}",
          });
          let j = null;
          try { j = await r.json(); } catch (e) {}
          if (live.current) set试话(j || { ok: false, error: "HTTP " + r.status });
        } catch (e) {
          if (live.current) set试话({ ok: false, error: "发不出去：" + (e && e.message ? e.message : e) });
        } finally {
          if (live.current) set试中(false);
        }
      };

      if (view === "summary") {
        if (!st) return h("span", null, "直连桥：…");
        return h("span", null, st.主会话 ? ("直连桥：已绑 " + 短id(st.主会话)) : "直连桥：还没绑会话");
      }

      const 主 = (st && st.主会话) || "";
      const 工作区们 = ((st && st.工作区们) || []).filter((w) => (w.会话 || []).length > 0);
      let 当前 = "";
      try { 当前 = (window.__DSH_STATE__ && window.__DSH_STATE__.sessionId) || ""; } catch (e) {}

      const 选 = (id) => { setSel(id); };

      return h("div", { className: "dshc2-card", style: 样式.卡 },
        h("div", { style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" } },
          h("h3", { style: { fontSize: 20, fontWeight: 700, margin: 0, letterSpacing: ".5px" } }, "直连"),
          h("span", { className: "dshc2-tag" }, "本机 DSH 会话 · C2 / 手机都能用")),
        h("p", { style: 样式.灰 },
          "别的程序往 ", h("code", null, "http://127.0.0.1:" + ((st && st.端口) || 8093)),
          " 发消息，就送到这个会话里；回复也原路返回。钥匙在 ", h("code", null, (st && st.钥匙文件) || "~/.dsh/c2-key.txt"), "。"),
        st
          ? h("div", null,
              h("p", { style: 主 ? 样式.好 : 样式.错 },
                主 ? ("现在绑的是：" + 短id(主)) : "还没绑会话——下面选一个，或新建一个。"),
              h("p", { style: 样式.灰 },
                "桥那边：" + (st.在线 ? "会话在线" : "会话未在线（等你发话时会自动接上）") + " · 端口 " + st.端口 +
                (st.角色数 > 1 ? (" · 你另配了 " + st.角色数 + " 个角色（高级）") : ""))
            )
          : h("p", { style: 样式.灰 }, "正在读配置…"),
        err ? h("p", { style: 样式.错 }, err) : null,
        试话 ? h("p", { style: 试话.ok ? 样式.好 : 样式.错 },
          试话.ok ? ("它回了：" + (试话.reply || "（空的）")) : ("试试失败：" + (试话.error || "未知")))
          : null,
        h("div", { style: 样式.行 },
          h("button", { className: "dshc2-btn", style: 样式.按钮, disabled: busy, onClick: 拉 }, "刷新"),
          h("button", { className: "dshc2-btn", style: 样式.按钮, disabled: busy || !当前, title: 当前 ? 当前 : "当前没打开的会话", onClick: () => 选(当前) }, "用当前会话"),
          h("button", { className: "dshc2-btn", style: 样式.按钮, disabled: busy, onClick: () => 做("新建", "/c2-bridge/ui/new", { bind: false }) }, "新建一个"),
          h("button", { className: "dshc2-btn", style: 样式.按钮, disabled: 试中 || !主, title: "往绑定的会话发一句「在吗？」看它回不回", onClick: 试一句 }, 试中 ? "等回复…" : "发一句试试")
        ),
        h("div", null,
          h("p", { className: "dshc2-sec", style: 样式.灰 }, "选会话 · 按工作区"),
          h("div", { style: 样式.列表 },
            工作区们.length === 0
              ? h("div", { style: { padding: "10px" } }, "没找到会话——先在 DSH 里开一个对话。")
              : 工作区们.map((w) =>
                  h("div", { key: w.路径 || w.名 },
                    h("div", { style: { padding: "6px 10px", fontWeight: 600, background: "var(--dsw-alias-bg-layer-2)" } },
                      w.名 + "（" + w.会话.length + "）"),
                    w.会话.map((x) =>
                      h("div", {
                        key: x.id,
                        role: "button",
                        tabIndex: 0,
                        className: "dshc2-row" + (sel === x.id ? " dshc2-row-on" : ""),
                        style: 样式.项(sel === x.id),
                        onClick: () => 选(x.id),
                        onKeyDown: (e) => { if (e.key === "Enter" || e.key === " ") 选(x.id); },
                      },
                        h("span", null, sel === x.id ? "● " : "○ "),
                        h("span", { style: { flex: 1, minWidth: 0 } },
                          x.标题 || "（没标题）",
                          x.标题 ? h("span", { style: { marginLeft: 8, fontSize: 11, color: "var(--dsw-alias-label-secondary)", fontFamily: "monospace" } }, 短id(x.id)) : null),
                        h("span", { style: 样式.灰 }, 中文时间(x.创建)),
                        x.id === 主 ? h("span", { style: 样式.好 }, "（现在绑的）") : null
                      )
                    )
                  )
                )
          )
        ),
        h("div", { style: { borderTop: "1px solid var(--dsw-alias-border-l1)", paddingTop: 10, display: "grid", gap: 8 } },
          h("p", { className: "dshc2-sec", style: 样式.灰 }, "已绑的会话"),
          (st && st.名单 && st.名单.length)
            ? st.名单.map((r, i) =>
                h("div", { key: r.name, style: { display: "flex", alignItems: "center", gap: 8 } },
                  h("span", { style: { fontWeight: 600 } }, r.name),
                  i === 0 ? h("span", { style: 样式.灰 }, "（默认）") : null,
                  h("span", { style: { flex: 1, minWidth: 0, color: "var(--dsw-alias-label-secondary)", fontFamily: "monospace", fontSize: 12 } }, 短id(r.session)),
                  h("button", { className: "dshc2-btn", style: 样式.按钮, disabled: busy, onClick: () => 做("删", "/c2-bridge/ui/remove", { name: r.name }) }, "删")
                )
              )
            : h("p", { style: 样式.灰 }, "还没绑。"),
          h("div", { style: 样式.行 },
            h("input", {
              value: 新名,
              onChange: (e) => set新名(e.target.value),
              placeholder: "先在上面选会话 → 再在这里起个名字（如：写代码）",
              style: { flex: 1, minWidth: 120, padding: "6px 10px", borderRadius: 8, border: "1px solid var(--dsw-alias-border-l2)", background: "var(--dsw-alias-bg-base)", color: "var(--dsw-alias-label-primary)", fontSize: 13 },
            }),
            h("button", {
              className: "dshc2-btn", style: 样式.按钮,
              disabled: busy || !sel || !新名.trim(),
              onClick: async () => { await 做("加一个", "/c2-bridge/ui/add", { name: 新名.trim(), session: sel }); set新名(""); },
            }, "绑这个会话")
          )
        ),
        h("div", { style: { borderTop: "1px solid var(--dsw-alias-border-l1)", paddingTop: 10, display: "grid", gap: 8 } },
          h("p", { className: "dshc2-sec", style: 样式.灰 }, "手机私聊 · 湫言 App"),
          (st && st.手机)
            ? h("div", { style: { display: "grid", gap: 8 } },
                st.手机.owner
                  ? h("p", { style: 样式.好 }, "已和手机配对上：" + st.手机.owner)
                  : h("div", null,
                      h("p", { style: 样式.灰 }, "用手机扫二维码，或手机打开链接填配对码：" + st.手机.code),
                      二维码 ? h("img", { src: "data:image/png;base64," + 二维码.png, width: 180, height: 180, alt: "手机配对二维码" }) : null,
                      二维码 ? h("p", { style: { ...样式.灰, wordBreak: "break-all" } }, 二维码.url) : null
                    ),
                h("button", { className: "dshc2-btn", style: 样式.按钮, disabled: busy, onClick: () => 做("重新生成配对码", "/c2-bridge/ui/pair", {}) }, "重新生成配对码")
              )
            : h("button", { className: "dshc2-btn", style: 样式.按钮, disabled: busy, onClick: () => 做("生成配对码", "/c2-bridge/ui/pair", {}) }, "生成配对码")
        ),
        h("p", { style: { ...样式.灰, fontSize: 12, marginTop: 6 } },
          "手机端用「湫言」，电脑端用「湫言 C2」——",
          h("a", { href: "https://sixstarsworks.com/官网", target: "_blank", rel: "noreferrer" }, "去官网下载"),
          "（装好用上面的配对码连这台电脑）")
      );
    }

    function 直连桥主页面() {
      // 2026-12-18：页面变长后滚不动 → 自己给一个滚动容器
      return h("div", { style: { height: "100%", overflowY: "auto", boxSizing: "border-box" } },
        h("div", { style: { padding: "24px", maxWidth: 860, margin: "0 auto" } }, h(直连桥配置, {})));
    }

    function 直连桥侧栏(props) {
      // 2026-12-18：sidebar.panellist 要的是图标组件（size/active）——侧栏自己会再显示 label
      const size = (props && props.size) || 16;
      return h("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", "aria-hidden": true },
        h("path", { d: "M9.5 14.5a3.5 3.5 0 0 1 0-5l2-2a3.5 3.5 0 0 1 5 5l-1 1", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" }),
        h("path", { d: "M14.5 9.5a3.5 3.5 0 0 1 0 5l-2 2a3.5 3.5 0 0 1-5-5l1-1", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" })
      );
    }

    function 打开直连桥(props) {
      const s = props && props.subject;
      if (!s) return null;
      if (s.kind !== "bundle" && s.kind !== "row") return null;
      if (!s.pkg || s.pkg.name !== "dsh-c2-bridge") return null;
      if (s.kind === "row" && s.row && s.row.moduleName && s.row.moduleName !== "dsh-c2-bridge") return null;
      return h("button", { type: "button", className: "dshc2-btn", style: 样式.按钮, onClick: props.onOpen }, "打开直连桥");
    }

    function 直连桥设置区() {
      return h(直连桥配置, {});
    }

    return {
      inject: ["slots"],
      apply(ctx) {
        // 2026-12-18：美化样式（只加类，不改主题变量）
        try {
          if (typeof document !== "undefined" && !document.getElementById("dshc2-style")) {
            const st = document.createElement("style");
            st.id = "dshc2-style";
            st.textContent = ".dshc2-card{background:linear-gradient(180deg,var(--dsw-alias-bg-layer-1),var(--dsw-alias-bg-base))!important;border-radius:18px!important;padding:22px 24px!important;box-shadow:0 8px 24px rgba(0,0,0,.08)}.dshc2-sec{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:700;letter-spacing:.04em}.dshc2-sec::after{content:'';flex:1;height:1px;background:var(--dsw-alias-border-l1)}.dshc2-tag{display:inline-block;padding:1px 9px;border-radius:999px;font-size:11px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}.dshc2-row{transition:background .12s ease;border-radius:8px}.dshc2-row:hover{background:var(--dsw-alias-bg-layer-2)}.dshc2-row-on{background:var(--dsw-alias-bg-layer-2);box-shadow:inset 3px 0 0 var(--dsw-alias-brand-primary)}.dshc2-btn:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary)!important;color:var(--dsw-alias-brand-primary)!important}.dshc2-btn:disabled{opacity:.45;cursor:not-allowed}.dshc2-card h3{letter-spacing:.5px}.dshc2-card input:focus{outline:none;border-color:var(--dsw-alias-brand-primary)!important;box-shadow:0 0 0 3px rgba(0,160,255,.12)}.dshc2-card>[style*=\"border-top\"]{margin-top:4px;padding-top:14px!important}";
            document.head.appendChild(st);
          }
        } catch (e) {}
        const 注册 = () => ctx.slots.register(
          { name: "plugins.bundle.config", key: "dsh-c2-bridge" },
          直连桥配置
        );
        if (typeof ctx.slots.inject === "function") {
          ctx.slots.inject("plugins.bundle.config", 注册);
        } else {
          ctx.effect(注册, "dsh-c2-bridge: 设置页");
        }

        // 2026-12-18 借 BuzBuzz：左边栏「直连桥」入口 + 整页 + 详情页「打开直连桥」按钮 + 设置里一节
        try {
          ctx.slots.inject("settings.section", () => ctx.slots.register(
            { name: "settings.section", id: "dsh-c2-bridge", order: 8, label: "直连桥" },
            直连桥设置区
          ));
        } catch (e) {}

        const ctxInject = ctx.inject;
        if (typeof ctxInject === "function") {
          ctxInject.call(ctx, ["layout"], (pageCtx) => {
            try {
              const ps = pageCtx.slots;
              const layout = pageCtx.layout;
              if (!ps || !layout) return;
              const stopMain = ps.inject("main", () => ps.register({ name: "main", key: "dsh-c2-bridge" }, 直连桥主页面));
              const stopSidebar = ps.inject("sidebar.panellist", () => ps.register({ name: "sidebar.panellist", id: "dsh-c2-bridge", order: 12, label: "直连" }, 直连桥侧栏));
              const stopActions = ps.inject("plugins.detail.actions", () => ps.register({
                name: "plugins.detail.actions",
                id: "dsh-c2-bridge-open",
                order: 30,
                inject: () => ({ packageName: "dsh-c2-bridge", onOpen: () => layout.selectPanel("dsh-c2-bridge") }),
              }, 打开直连桥));
              return () => { try { stopActions(); } catch (e) {} try { stopSidebar(); } catch (e) {} try { stopMain(); } catch (e) {} };
            } catch (e) {}
          });
        }
      },
    };
  },
});
