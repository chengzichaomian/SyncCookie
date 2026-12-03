/**
 * Zekun Sync Cookie — Background Service Worker (Manifest V3)
 * ---------------------------------------------------------------
 * 核心职责：监听浏览器全局 Cookie 变更，命中用户配置的同步规则后，
 * 将 Cookie 实时镜像到本地开发服务，使本地请求也能带上登录态。
 *
 * @author  Zekun
 * @version 1.0.0
 */
addCookiesChangeEvent();

/**
 * 注册 Cookie 变更监听。
 * 触发时机：任意站点产生/修改/删除 Cookie（cookie 字段 + removed 标记）。
 */
function addCookiesChangeEvent () {
  console.log('[Zekun SyncCookie] background service worker started');
  chrome.cookies.onChanged.addListener(async ({ cookie, removed }) => {
    // 删除事件不参与正向同步（否则会把本地会话一并清掉）
    if (removed) return;

    // 1) 总开关：未开启同步则直接返回，零开销
    const { isOpenSync } = await chrome.storage.local.get('isOpenSync');
    if (!isOpenSync) return;

    // 2) 读取用户配置的同步规则表
    const storage = await chrome.storage.local.get(['domainList']);
    if (!storage.domainList) return;
    const domainList = Object.values(storage.domainList);

    // 3) 找到「来源域名命中当前 Cookie」且已勾选同步的规则
    const target = domainList.find((item) => item.from && item.from.includes(cookie.domain));
    if (target && target.sync) {
      setCookie(cookie, target);
    }
  });
}

/**
 * 把一条 Cookie 写入目标地址（本地开发服务）。
 * @param {chrome.cookies.Cookie} cookie 源站 Cookie
 * @param {{to:string}} config            目标地址配置
 */
function setCookie (cookie, config) {
  return chrome.cookies.set({
    url: addProtocol(config.to || 'url'),
    name: cookie.name,
    path: '/',
    value: cookie.value,
  });
}

function removeCookie (cookie, config) {
  chrome.cookies.remove({
    url: addProtocol(config.to || 'url'),
    name: cookie.name,
  });
}

// 补齐协议头，chrome.cookies API 要求 url 完整
function addProtocol (uri) {
  return uri.startsWith('http') ? uri : `http://${uri}`;
}

// 去掉协议头，便于做域名比较
function removeProtocol (uri) {
  return uri.startsWith('http')
    ? uri.replace('http://', '').replace('https://', '')
    : uri;
}

function equalDomain (domain1, domain2) {
  return addProtocol(domain1) === addProtocol(domain2);
}
