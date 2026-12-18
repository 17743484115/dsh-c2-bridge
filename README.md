# dsh-c2-bridge

**本地直连桥**：在 `127.0.0.1:8093` 开一个本地 HTTP 接口，把消息送进指定的 DeepSeek Harness（DSH）会话，等它回复后原路返回。给自己的桌面客户端、脚本或聊天前端用。

## 它干什么

- 只在本机开 HTTP 服务（监听 127.0.0.1，不对外）
- `POST /c2/chat` 把一段文本投进你在配置里指定的 DSH 会话，等回复，返回
- 可选多「角色」：一张表，几个名字各指一个 DSH 会话
- 依赖 DSH 在跑；DSH 没开，服务就没有

## 安装

DSH 左侧「插件」→「添加插件」→ 输入 `dsh-c2-bridge` → 安装。
装好、DSH 起来后，打开 `http://127.0.0.1:8093/c2/ping` 能通就说明桥起来了。

## 配置 `~/.dsh/c2-bridge.json`

不配也能启动：这时只有一个「默认」会话（`主会话` 为空 → 得配上才聊得起来）。

```json
{
  "port": 8093,
  "主会话": "session-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
  "角色们": [
    { "name": "默认", "session": "session-xxxx", "cwd": "C:\\path\\to\\workspace" }
  ],
  "备份根": "C:\\path\\to\\backup"
}
```

| 字段 | 说明 |
|---|---|
| `port` | 监听端口，默认 `8093`（只听 127.0.0.1） |
| `主会话` | 默认会话的 id（`session-` 开头） |
| `角色们` | 可选。`[{ name, session, cwd }]`；`POST /c2/chat` 的 `角色` 字段按 name 选。没配就只有一个「默认」 |
| `备份根` | 可选。改文件前备份到哪；默认 `~/.dsh/c2-bridge-backup` |

会话 id 在 DSH 的会话数据里找（`session-…`）。

## HTTP 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/c2/ping` | 探活（不用钥匙） |
| GET | `/c2/status` | 会话在不在线、端口、角色表（不用钥匙） |
| GET | `/c2/progress` | 干活进度（不用钥匙） |
| GET | `/c2/log` | 日志尾巴（不用钥匙） |
| POST | `/c2/chat` | `{ "text": "…", "角色": "默认" }` → 投进会话、等回复（**要钥匙**） |
| POST | `/c2/undo` | 用备份撤销上一次改动（**要钥匙**） |

```
curl -H "x-c2-key: <钥匙>" -H "content-type: application/json" \
     -d "{\"text\":\"在吗？\"}" http://127.0.0.1:8093/c2/chat
```

## 钥匙、日志、安全

- **桥钥匙**：第一次启动会生成 `~/.dsh/c2-key.txt`，请求头 `x-c2-key` 带它
- **日志**：`~/.dsh/c2-bridge.log`
- 只监听 127.0.0.1；**别**做端口转发/公网暴露
- 发到 `/c2/chat` 的内容会进 DSH 会话，模型能看到

## 版本

- 0.2.0 — 去掉内置角色表与本地路径；全部走 `~/.dsh/c2-bridge.json`；去掉默认路径兜底
- 0.1.0 — 初版

MIT
