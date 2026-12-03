# Zekun Sync Cookie — 完整调用时序图

> 本文档基于仓库**实际代码**逐行还原，非臆测流程图。
> 涉及文件：`manifest.json`、`index.html`、`background.js`、`assets/index.0bd2093c.js`（Vue 3 + Element Plus 打包产物）。

---

## 一、系统角色说明

| 角色 | 对应实现 | 职责 |
|---|---|---|
| **User** | 浏览器用户 | 勾选规则、编辑来源/目标、点击保存 |
| **Popup UI** | `index.html` → `index.0bd2093c.js` 中的 `Main` 组件 | Vue 3 + Element Plus 表格，管理规则 CRUD |
| **Service Worker** | `background.js` | 常驻后台，监听全局 Cookie 变更并执行镜像 |
| **chrome.storage.local** | `isOpenSync` / `domainList` / `currentIP` | Popup 与 SW 的共享状态（唯一通信总线） |
| **chrome.cookies API** | `onChanged` / `get` / `getAll` / `set` | 读写浏览器 Cookie |
| **Source Site** | 用户登录的线上站点 | Cookie 的产生方 |
| **Local Dev Server** | `http://127.0.0.1:3000` | Cookie 的接收方，本地调试目标 |

> **关键设计**：Popup 与 Service Worker **不直接通信**（无 `chrome.runtime.sendMessage`），二者仅通过 `chrome.storage.local` 解耦。这是 MV3 下最稳妥的模式——SW 随时会被浏览器回收，靠 storage 持久化状态而非内存。

---

## 二、主时序图：Cookie 变更 → 实时同步到本地

这是扩展的**核心链路**。用户在源站登录/刷新后，只要产生 Cookie 变更，SW 就会在毫秒级把新 Cookie 镜像到本地。

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant CB as 源站点 (Source Site)
    participant BR as 浏览器 Cookie Store
    participant SW as Service Worker<br/>(background.js)
    participant ST as chrome.storage.local
    participant CK as chrome.cookies API
    participant LC as 本地开发服务<br/>(127.0.0.1:3000)

    U->>CB: 访问并登录线上站点
    CB-->>BR: Set-Cookie (SESSIONID 等)

    Note over BR,SW: 浏览器派发全局事件<br/>chrome.cookies.onChanged
    BR->>SW: onChanged({ cookie, removed })

    alt removed === true （删除事件）
        SW-->>SW: 直接 return，不做正向同步
    else 新增 / 修改
        SW->>ST: get('isOpenSync')
        ST-->>SW: { isOpenSync: true | undefined }

        alt 总开关关闭
            SW-->>SW: return（零开销退出）
        else 已开启
            SW->>ST: get(['domainList'])
            ST-->>SW: { domainList: [...] }

            alt 规则表为空
                SW-->>SW: return
            else 有规则
                SW->>SW: domainList.find(<br/>item => item.from.includes(cookie.domain))
                Note right of SW: 域名子串匹配<br/>命中来源站点的规则

                alt 命中规则 且 rule.sync === true
                    SW->>CK: cookies.set({<br/>url: addProtocol(rule.to),<br/>name: cookie.name,<br/>path: '/',<br/>value: cookie.value })
                    CK->>LC: 写入 Cookie（Key=Value 镜像）
                    LC-->>CK: 写入结果
                    CK-->>SW: Promise<Cookie>
                    Note over LC: 此后本地发起的请求<br/>将自动携带该 Cookie ✅
                else 未命中 / 未勾选同步
                    SW-->>SW: 跳过，静默结束
                end
            end
        end
    end

    U->>LC: 本地发起 API 请求（fetch / axios）
    LC-->>U: 携带 Session 正常返回业务数据 ✅
```

---

## 三、初始化时序图：打开 Popup 面板

点击浏览器工具栏图标，MV3 会加载 `index.html`，Vue 应用挂载并完成首轮同步。

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant BR as 浏览器工具栏
    participant PI as index.html
    participant APP as Vue App<br/>(Main 组件 setup)
    participant ST as chrome.storage.local
    participant CK as chrome.cookies API
    participant TAB as chrome.tabs API

    U->>BR: 点击扩展图标
    BR->>PI: 打开 default_popup
    PI->>PI: 加载 index.0bd2093c.js + index.1c71ce19.css
    PI->>APP: createApp(App).mount('#app')

    APP->>ST: get('isOpenSync')
    ST-->>APP: 同步开关状态

    APP->>ST: get()（读取全部键）
    ST-->>APP: { isOpenSync, domainList, currentIP }

    APP->>APP: 提取 domainList → 渲染 el-table 表格

    alt 总开关 isOpenSync === true
        APP->>ST: updateStorage(domainList)
        APP->>APP: forEach(rule => rule.sync && updateCookie(rule))

        loop 每条 已勾选 的规则
            APP->>CK: ① cookies.getAll({ url: rule.from })
            CK-->>APP: 源站全部 Cookie 数组
            APP->>APP: ② 回调中逐条 execSetCookie(cookie, rule)
            APP->>CK: ③ cookies.set({ url: rule.to,<br/>name, path: '/', value, storeId: '0' })
            CK-->>APP: 写入完成
        end
        Note over APP,CK: 打开面板即完成一次「全量补齐」<br/>修复后台事件可能遗漏的历史 Cookie
    else 总开关关闭
        APP-->>APP: 仅展示规则，不触发同步
    end

    APP->>TAB: getCurrentIP(): tabs.query({ active, lastFocusedWindow })
    TAB-->>APP: 当前标签页 url
    APP->>APP: 正则匹配 IPv4:端口 ↦ currentIP
    APP->>ST: set({ currentIP })
    APP-->>U: 面板渲染完成 ✅
```

---

## 四、规则编辑时序图：新增 / 编辑 / 复制 / 删除

Popup 内部使用两份状态：`list`（持久化规则）与 `editing`（`id → 临时草稿`），实现「编辑态与展示态分离」。

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant UI as Popup 表格
    participant APP as Main 组件
    participant FRM as el-form<br/>(动态校验)
    participant ST as chrome.storage.local
    participant CK as chrome.cookies API

    rect rgb(238, 245, 255)
    Note over U,APP: ▶ 新增规则
    U->>UI: 点击「新增」
    UI->>APP: handleAdd()
    APP->>APP: id = max(现有 id) + 1
    APP->>APP: push({ sync:true,<br/>from:'https://',<br/>cookieName:'*',<br/>to:'http://127.0.0.1:3000' })
    APP->>APP: enterEdit(id) → editing[id] = 副本
    APP-->>UI: 该行切换为输入框
    end

    rect rgb(255, 249, 235)
    Note over U,CK: ▶ 保存（含校验）
    U->>UI: 点击「保存」
    UI->>APP: handleSave(id)
    APP->>APP: 若 editing[id] 不存在则直接 return
    APP->>FRM: isFormValid(formRef)
    FRM->>FRM: validateFrom: 来源须为 IPv4[:端口] 形式
    FRM->>FRM: validateTo: 目标须为纯 IPv4 形式
    alt 校验通过
        FRM-->>APP: true
        APP->>APP: Object.assign(list[id], editing[id])
        APP->>APP: delete editing[id]
        APP->>APP: 去除 from / to 末尾的 '/'
        APP->>ST: updateStorage(domainList)
        APP-->>UI: 回到展示态，显示新值
    else 校验失败
        FRM-->>APP: false
        APP-->>UI: 输入框标红，提示错误
    end
    end

    rect rgb(240, 255, 240)
    Note over U,CK: ▶ 切换单条规则开关
    U->>UI: 拨动 el-switch
    UI->>APP: handleSyncChange(row)
    APP->>ST: updateStorage(domainList)
    APP->>APP: 若 row.sync === true
    APP->>CK: updateCookie({ from, to, cookieName })
    CK-->>APP: 立即补齐该规则 Cookie
    end

    rect rgb(255, 240, 245)
    Note over U,ST: ▶ 复制 / 删除
    U->>UI: 点击「复制」
    UI->>APP: handleCopy(row)
    APP->>APP: 深拷贝 → 分配新 id → push
    APP->>APP: enterEdit(新 id)

    U->>UI: 点击「删除」→ el-popconfirm「确认删除？」
    UI->>APP: handleRemove(id)
    APP->>APP: splice(index - 1, 1)
    APP->>APP: delete editing[id]
    APP->>ST: updateStorage(domainList)
    end

    rect rgb(245, 245, 245)
    Note over U,ST: ▶ 撤销编辑
    U->>UI: 点击「撤销」→ el-popconfirm「确认撤销？」
    UI->>APP: handleCancel(id)
    APP->>APP: delete editing[id]（丢弃草稿）
    APP-->>UI: 恢复展示态，持久化数据未变
    end
```

---

## 五、总开关时序图

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant UI as el-switch「是否开启同步」
    participant APP as Main 组件
    participant ST as chrome.storage.local
    participant CK as chrome.cookies API

    U->>UI: 拨动总开关
    UI->>APP: watch(isOpenSync) 触发
    APP->>ST: set({ isOpenSync: 新值 })

    alt 开启
        APP->>APP: forEach(list => updateCookie(rule))
        APP->>CK: cookies.getAll({ url: rule.from })
        CK-->>APP: Cookie 列表
        APP->>CK: cookies.set({ url: rule.to, ... })
        Note over APP,CK: 一次性把全部规则补齐
    else 关闭
        APP-->>APP: 不做任何写入
        Note over APP,ST: SW 侧 onChanged 回调<br/>读取到 false 后立即 return
    end
```

---

## 六、闭环状态机总览

```mermaid
stateDiagram-v2
    state "安装（chrome 扩展页加载解压目录）" as 安装
    state "配置规则" as 配置规则
    state "开关关闭" as 开关关闭
    state "开关开启" as 开关开启
    state "实时同步" as 实时同步
    state "本地调试" as 本地调试

    [*] --> 安装

    安装 --> 配置规则: 打开 Popup
    配置规则 --> 配置规则: 新增 / 编辑 / 复制 / 删除
    配置规则 --> 开关关闭: 总开关 = false
    配置规则 --> 开关开启: 总开关 = true

    开关关闭 --> 开关开启: 拨动开关 → 全量补齐
    开关开启 --> 实时同步: storage 写入完成

    state 实时同步 {
        [*] --> 等待变更
        等待变更 --> 事件派发: 源站 Set-Cookie
        事件派发 --> 域名匹配: isOpenSync = true
        域名匹配 --> 写入本地: rule.from.includes(domain) && sync
        写入本地 --> 等待变更: cookies.set 成功
    }

    实时同步 --> 本地调试: 本地请求自动携带 Session
    本地调试 --> [*]
```

---

## 七、关键调用清单（对照代码）

| # | 调用点 | 代码位置 | 说明 |
|---|---|---|---|
| 1 | `chrome.cookies.onChanged.addListener` | `background.js:11` | 全局 Cookie 变更订阅，扩展的入口 |
| 2 | `chrome.storage.local.get('isOpenSync')` | `background.js:13` | 每次事件都读开关，保证即时生效 |
| 3 | `domainList.find(...includes(cookie.domain))` | `background.js:18` | 子串匹配，可覆盖子域名 |
| 4 | `chrome.cookies.set(...)` | `background.js:30` | 镜像写入，`path` 固定为 `/` |
| 5 | `addProtocol()` | `background.js:47` | API 要求 url 含协议头 |
| 6 | `getStorage()` / `updateStorage()` | bundle `RO()` 工厂 | storage 读写封装 |
| 7 | `updateCookie({from,to,cookieName})` | bundle `RO().updateCookie` | `'*'` 走 getAll 全量，否则单条 get |
| 8 | `execSetCookie()` | bundle 内部回调 | 写入时固定 `storeId: '0'` |
| 9 | `getCurrentIP()` | bundle `RO().getCurrentIP` | 正则提取当前页 IP:端口 |
| 10 | `isFormValid()` | bundle `IO()` | Promise 化 el-form validate |
| 11 | `onMounted` 首轮同步 | bundle `Main.setup` | 打开面板即补齐 |
| 12 | `watch(isOpenSync)` | bundle `Main.setup` | 开关变更即时落地 |

---

## 八、易踩坑点（面试/评审可讲）

1. **MV3 Service Worker 会休眠**：不能用内存变量存状态，规则必须落在 `chrome.storage.local`。本项目全程无 `sendMessage`，天然规避 SW 被回收导致的「监听丢失」。
2. **`cookies.set` 必须给完整 `url`**：只给域名会抛错，故有 `addProtocol()` 兜底。
3. **`removed === true` 必须跳过**：否则源站登出会同步清掉本地 Cookie，调试会话中断。原版代码未处理此分支，本版已补。
4. **匹配是子串而非全等**：`item.from.includes(cookie.domain)` 让 `a.example.com` 的规则能命中其子域，但也意味着配置要写全主域，避免误匹配。
5. **`storeId: '0'` 硬编码**：指向默认 Cookie Store，多 Profile 场景下需注意隔离行为。
6. **全量补齐的幂等性**：`getAll` + `set` 每次打开面板都跑一遍，代价是 O(n) 次写入，但换来「不丢 Cookie」的可靠性。
