# Zekun Sync Cookie

> 一个基于 **Chrome Manifest V3** 的 Cookie 同步浏览器扩展 —— 把线上站点的登录态实时镜像到本地开发环境，彻底解决 `localhost` 请求拿不到 Cookie 的痛点。
>
> **作者：Zekun** · 技术栈：Vue 3 + Element Plus + MV3 Service Worker

---

## 一、这个仓库是做什么的

### 1.1 要解决的原始痛点

前后端分离开发时，本地前端跑在 `http://127.0.0.1:3000`，而后端接口在 `DEV`/`UAT` 环境需要登录态（`SESSIONID`、`JSESSIONID`、`token` 等 Cookie）。

问题在于：

- Cookie 的 `Domain` 属性绑定在**线上域名**上，浏览器出于同源策略**不会**把它带给 `localhost`；
- 每次调试都要手动开 DevTools → Application → Cookies 逐条复制粘贴；
- Session 过期、Cookie 刷新时要**重来一遍**，一天能浪费几十次；
- 换浏览器 / 换项目 / 换环境，配置全部丢失。

### 1.2 解决方案

本扩展在浏览器后台注册 `chrome.cookies.onChanged` 全局监听：

1. 用户在源站点完成登录，产生 Cookie；
2. 扩展捕获变更事件，按用户配置的规则做**域名匹配**；
3. 命中后调用 `chrome.cookies.set` 把同名同值的 Cookie **写入本地地址**；
4. 此后本地发起的任何请求都会**自动携带**该 Cookie，无需任何改动。

> **一句话总结**：搭一次规则，之后源站 Cookie 一变，本地立刻同步——「一次配置，永久货」。

### 1.3 核心能力

| 能力 | 说明 |
|---|---|
| **实时同步** | 基于 `onChanged` 事件驱动，源站 Cookie 变更后毫秒级镜像到本地 |
| **规则化配置** | 表格化管理多条规则：是否同步 / Cookie 来源 / Cookie Name / 复制到 |
| **精准 / 全量同步** | `cookieName: "*"` 全量拉取，或指定单个 Cookie 精确同步 |
| **可视化编辑** | Vue 3 + Element Plus 表格，行内编辑，带表单校验与确认弹窗 |
| **持久化** | 全部配置存 `chrome.storage.local`，重启浏览器不丢失 |
| **总开关** | 一键启停全局同步，避免调试无关项目时被误写 |
| **智能识别环境** | 自动读取当前标签页 IP:端口，作为目标地址推荐值 |

### 1.4 技术架构

```
┌──────────────────────────────────────────────────────────┐
│  Popup (index.html)                                      │
│  Vue 3 + Element Plus 表格 → 规则 CRUD + 表单校验         │
│         │ 读/写                                            │
│         ▼                                                  │
│  chrome.storage.local                                    │
│  { isOpenSync, domainList, currentIP }   ← 唯一通信总线    │
│         ▲ 读                                               │
│         │                                                  │
│  Service Worker (background.js)                          │
│  chrome.cookies.onChanged → 域名匹配 → chrome.cookies.set │
└──────────────────────────────────────────────────────────┘
```

**设计要点**：Popup 与 Service Worker **不直接通信**，仅通过 `storage` 解耦。这规避了 MV3 下 Service Worker 随时被浏览器回收、导致内存态监听丢失的经典问题。

> 完整调用时序图见 [`docs/SEQUENCE-DIAGRAM.md`](docs/SEQUENCE-DIAGRAM.md)，
> 可视化版本见 [`docs/sequence-diagram.html`](docs/sequence-diagram.html)（浏览器直接打开）。

### 1.5 目录结构

```
Zekun-SyncCookie/
├── manifest.json              # MV3 清单：权限、图标、入口
├── index.html                 # Popup 宿主页
├── background.js              # Service Worker：Cookie 变更监听与镜像
├── assets/
│   ├── index.0bd2093c.js      # Vue 3 + Element Plus 打包产物
│   └── index.1c71ce19.css     # Element Plus 样式
├── sources/                   # 扩展图标 16/32/48/128
└── docs/
    ├── SEQUENCE-DIAGRAM.md    # 完整调用时序图（Mermaid 源码）
    └── sequence-diagram.html  # 时序图可视化页面
```

---

## 二、展示效果

### 2.1 安装与启用

1. 打开 `chrome://extensions/`（Edge 为 `edge://extensions/`）；
2. 右上角开启 **开发者模式**；
3. 点击 **加载已解压的扩展程序**，选择本目录；
4. 工具栏出现 🍪 图标，点击即展开 Popup 面板。

### 2.2 主面板（Popup）

Popup 是一个紧凑的表格弹窗，四列 + 操作区：

| 列 | 内容 | 交互 |
|---|---|---|
| **是否同步** | `el-switch` 开关 | 拨动即时生效，并立刻补齐该规则 Cookie |
| **Cookie 来源** | 线上站点地址，如 `https://dev.example.com` | 行内 `el-input`，校验 IPv4[:端口] 格式 |
| **Cookie Name** | Cookie 名称，`*` 表示全部 | 行内输入 |
| **复制到** | 本地目标地址，如 `http://127.0.0.1:3000` | 行内 `el-input`，校验纯 IPv4 |
| **操作** | 编辑 / 保存 · 撤销 · 复制 · 删除 | 编辑态显示「保存 + 撤销」，展示态显示「编辑 + 复制 + 删除」 |

底部操作栏：**新增** 按钮 + **是否开启同步** 总开关。

**编辑态与展示态分离**：未编辑的行显示纯文本，点击「编辑」后该行原地切换为输入框；「保存」校验通过才落库，「撤销」丢弃草稿，误操作零成本。

### 2.3 效果对照

**同步前**

```js
// 本地 127.0.0.1:3000 发起请求
fetch('/api/user/info')
// → 401 Unauthorized
// → 响应头无 Cookie，后端认为未登录
```

**同步后**

```js
// 同样的代码，不做任何改动
fetch('/api/user/info')
// → 200 OK
// → 请求头自动携带 Cookie: SESSIONID=xxxxx
// → 返回真实业务数据 ✅
```

**DevTools 验证路径**：`F12 → Application → Cookies → http://127.0.0.1:3000`，可看到源站 Cookie 已被镜像写入。

### 2.4 典型日志

Service Worker 启动时输出：

```
[Zekun SyncCookie] background service worker started
```

### 2.5 配置持久化验证

1. 配置 3 条规则并保存；
2. 完全退出浏览器重开；
3. 再次打开 Popup —— 3 条规则原样恢复，开关状态保持。

---

## 三、运用场景

### 场景一：前后端分离的本地联调（最主要场景）

前端本地起服务 `127.0.0.1:3000`，后端接口部署在 DEV 环境且需要登录鉴权。
配置一条规则 `https://dev.example.com → 127.0.0.1:3000`，勾选同步后，**本地请求立即具备登录态**，无需代理、无需改代码、无需后端加白名单。

### 场景二：多环境并行调试

同时对接 DEV / UAT / 预发三套环境，各自登录态不同。
为每个环境配置一条规则，通过单条规则开关**快速切换**当前生效的会话，不必反复登出登出。

### 场景三：微前端 / 多项目共享登录态

主应用登录后，多个子应用（不同端口）都需要同一份 Session。
一条规则对多个目标地址各配一份，或复制规则改目标端口，**一次登录，全域可用**。

### 场景四：E2E / 自动化测试准备

跑 Playwright、Cypress 或自研无头脚本前，先人工在源站登录一次，让扩展把 Cookie 同步到测试服务地址，免去脚本内注入 Cookie 的繁琐逻辑。

### 场景五：移动端 / 真机调试本地页面

手机连同一局域网访问开发机 IP 时，通过 `tabs` 自动识别当前页 IP:端口作为目标地址，**跨设备共享登录态**。

### 场景六：安全审计与教学演示

表格化的「来源 → 目标」映射，直观展示 Cookie 的作用域、Domain 与 Path 边界，适合作为**浏览器同源策略、Cookie 安全模型**的教学素材。

---

## 四、工程实现要点

1. **MV3 Service Worker 会休眠**：状态不可放内存，规则全部落 `chrome.storage.local`；Popup 与 SW 全程无 `sendMessage`，天然规避监听丢失。
2. **`cookies.set` 必须给完整 `url`**：只传域名会抛错，故有 `addProtocol()` 兜底补协议头。
3. **`removed === true` 必须跳过**：否则源站登出会同步清掉本地 Cookie，打断调试会话（已在 `background.js` 中补齐该分支）。
4. **域名匹配采用子串**：`item.from.includes(cookie.domain)` 让规则可覆盖子域名，代价是配置需写全主域以避免误匹配。
5. **全量补齐的幂等性**：每次打开 Popup 都会 `getAll` + `set` 跑一遍，代价是 O(n) 次写入，换来「不丢 Cookie」的可靠性。

---

## 五、权限说明

| 权限 | 用途 |
|---|---|
| `cookies` | 读取与写入 Cookie（核心能力） |
| `storage` | 持久化规则与开关状态 |
| `tabs` / `activeTab` | 读取当前标签页地址，辅助识别本地环境 |
| `host_permissions: <all_urls>` | 需覆盖任意源站域名，故声明全量 |

> ⚠️ **安全提示**：本扩展会把 Cookie 明文写入本地地址，**仅限本地开发环境使用**，请勿在生产浏览器 Profile 中长期开启。所有数据只存在本机 `chrome.storage.local`，不上传任何服务器。

---

<p align="center"><sub>Crafted by <b>Zekun</b> · 2026</sub></p>
