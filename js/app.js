/**
 * 应用入口：事件绑定与启动加载。
 * 配置与渲染见 js/registry.js、js/components/；加载与实体选择见 js/runtime.js。
 * 使用普通 script 顺序加载，便于直接双击 index.html（file://）打开。
 */

/* ---------- 统一搜索：命令面板式下拉 + 哈希自动识别 ---------- */

// 匹配逻辑沿用原 searchEntity：先目录（哈希/中英文名包含），无结果再兜底已加载的组件记录。
function findEntityMatches(query, limit = 8) {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return [];
  const catalogMatches = state.hashCatalog.filter((entity) =>
    `${entity.hashHex} ${entity.hash} ${entity.name || ""} ${entity.name_zh || ""}`.toLocaleLowerCase().includes(normalized));
  if (catalogMatches.length) return catalogMatches.slice(0, limit);
  return [...Object.values(state.stores).flatMap((store) => [...store.entries()])]
    .map(([hash, entity]) => ({ hashHex: hash, name: entity.name, name_zh: entity.name_zh }))
    .filter((entity) => `${entity.hashHex} ${entity.name || ""} ${entity.name_zh || ""}`.toLocaleLowerCase().includes(normalized))
    .slice(0, limit);
}

// 原「手动哈希读取」的核心：自动识别十六进制（16 位）或十进制（10-20 位），其余走名字搜索。
function detectHashInput(value) {
  const raw = value.trim().replace(/[=\s"]/g, "");
  if (/^(0x)?[0-9a-f]{16}$/i.test(raw)) return { format: "hex", raw };
  if (/^\d{10,20}$/.test(raw)) return { format: "decimal", raw };
  return null;
}

function lookupEntityByHash(value) {
  const detected = detectHashInput(value);
  if (!detected) return null;
  const hash = normalizeHashInput(detected.raw, detected.format);
  if (!hash) return { error: state.locale === "zh" ? "哈希格式无效。" : "Invalid hash format." };
  const hasComponent = Object.values(state.stores).some((store) => store.has(hash));
  if (!hasComponent) {
    return { error: state.locale === "zh" ? `未在已加载组件中找到 ${hash}。` : `${hash} was not found in loaded components.` };
  }
  return { hash };
}

let searchActiveIndex = -1;
let searchMatches = [];

function closeSearchResults() {
  dom.searchResults.hidden = true;
  dom.search.setAttribute("aria-expanded", "false");
  dom.search.removeAttribute("aria-activedescendant");
  searchActiveIndex = -1;
}

function announceSearch(text) {
  dom.searchResult.textContent = text;
}

function setActiveSearchResult(index) {
  const options = [...dom.searchResults.querySelectorAll(".search-result-item")];
  if (!options.length) return;
  searchActiveIndex = (index + options.length) % options.length;
  options.forEach((option, position) => {
    const active = position === searchActiveIndex;
    option.setAttribute("aria-selected", String(active));
    option.classList.toggle("is-active", active);
  });
  dom.search.setAttribute("aria-activedescendant", options[searchActiveIndex].id);
  options[searchActiveIndex].scrollIntoView({ block: "nearest" });
}

function chooseSearchMatch(match) {
  closeSearchResults();
  setSelectedEntity(match.hashHex);
  announceSearch(state.locale === "zh"
    ? `已切换至：${text(match.name_zh, "N/A")} — ${text(match.name, "N/A")}`
    : `Switched to: ${text(match.name, "N/A")} — ${text(match.name_zh, "N/A")}`);
}

function searchEntity(query) {
  const normalized = query.trim();
  if (!normalized) {
    closeSearchResults();
    announceSearch("");
    return;
  }
  // 哈希形态输入：不走名字搜索，直接按哈希跳转（沿用原手动读取的提示文案）。
  const hashResult = lookupEntityByHash(normalized);
  if (hashResult) {
    if (hashResult.hash) {
      dom.searchResults.innerHTML = `<div class="search-status">${escapeHtml(state.locale === "zh" ? `读取 ${decimalHash(hashResult.hash)}` : `Load ${decimalHash(hashResult.hash)}`)}</div>`;
      dom.searchResults.hidden = false;
      dom.search.setAttribute("aria-expanded", "true");
      setSelectedEntity(hashResult.hash);
      announceSearch(state.locale === "zh" ? `已读取 ${decimalHash(hashResult.hash)}。` : `Loaded ${decimalHash(hashResult.hash)}.`);
    } else {
      dom.searchResults.innerHTML = `<div class="search-status is-error">${escapeHtml(hashResult.error)}</div>`;
      dom.searchResults.hidden = false;
      dom.search.setAttribute("aria-expanded", "true");
      announceSearch(hashResult.error);
    }
    searchMatches = [];
    return;
  }
  searchMatches = findEntityMatches(normalized);
  if (!searchMatches.length) {
    const empty = state.locale === "zh" ? "没有匹配的实体。" : "No matching entity.";
    dom.searchResults.innerHTML = `<div class="search-status">${escapeHtml(empty)}</div>`;
    dom.searchResults.hidden = false;
    dom.search.setAttribute("aria-expanded", "true");
    announceSearch(empty);
    return;
  }
  dom.searchResults.innerHTML = searchMatches.map((match, index) => `
    <div class="search-result-item" role="option" id="search-result-${index}" aria-selected="false" data-hash="${escapeHtml(match.hashHex)}">
      <span class="sr-name-zh">${escapeHtml(text(match.name_zh, "N/A"))}</span>
      <span class="sr-name-en">${escapeHtml(text(match.name, "N/A"))}</span>
      ${match.category ? `<span class="sr-category">${escapeHtml(match.category)}</span>` : ""}
      <code class="sr-hash">${escapeHtml(decimalHash(match.hashHex))}</code>
    </div>`).join("");
  dom.searchResults.hidden = false;
  dom.search.setAttribute("aria-expanded", "true");
  dom.searchResults.querySelectorAll(".search-result-item").forEach((item, index) => {
    item.addEventListener("click", () => chooseSearchMatch(searchMatches[index]));
  });
  setActiveSearchResult(0);
}

dom.search.addEventListener("input", (event) => searchEntity(event.target.value));
dom.search.addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown" && !dom.searchResults.hidden) {
    event.preventDefault();
    setActiveSearchResult(searchActiveIndex + 1);
  } else if (event.key === "ArrowUp" && !dom.searchResults.hidden) {
    event.preventDefault();
    setActiveSearchResult(searchActiveIndex - 1);
  } else if (event.key === "Enter") {
    const hashResult = lookupEntityByHash(dom.search.value);
    if (hashResult?.hash) {
      closeSearchResults();
      setSelectedEntity(hashResult.hash);
      return;
    }
    if (!dom.searchResults.hidden && searchMatches[searchActiveIndex]) {
      event.preventDefault();
      chooseSearchMatch(searchMatches[searchActiveIndex]);
    }
  } else if (event.key === "Escape") {
    if (!dom.searchResults.hidden) {
      event.stopPropagation();
      closeSearchResults();
    } else dom.search.blur();
  }
});
dom.search.addEventListener("focus", () => {
  if (dom.search.value.trim()) searchEntity(dom.search.value);
});
// Ctrl+K 或 / 聚焦搜索框（输入控件内不拦截 /）。
document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    dom.search.focus();
    dom.search.select();
    return;
  }
  if (event.key === "/" && !/^(input|textarea|select)$/i.test(event.target.tagName) && !event.target.isContentEditable) {
    event.preventDefault();
    dom.search.focus();
  }
});
document.addEventListener("click", (event) => {
  if (!event.target.closest(".search-wrap")) closeSearchResults();
});

/* ---------- 实体列表（顶栏触发按钮） ---------- */

dom.select.addEventListener("change", (event) => setSelectedEntity(event.target.value));
dom.entityPickerTrigger.addEventListener("click", () => {
  const isOpening = dom.entityPickerMenu.hidden;
  dom.entityPickerMenu.hidden = !isOpening;
  dom.entityPickerTrigger.setAttribute("aria-expanded", String(isOpening));
  // 打开时直接定位到当前实体：进入它所在大类的二级列表并把它滚到中间（不论当前实体是怎么选出来的，
  // 搜索、嵌套跳转都一样）；当前实体不在哈希表里才回到一级大类。「← 返回分类」仍可回到一级。
  if (isOpening) {
    const current = state.currentHash;
    const major = majorOfEntity(current);
    if (major) renderEntityPickerFull(major, false, current);
    else renderEntityPickerLevel1();
  }
});
// 嵌套实体标题上的哈希：点击跳转到该实体（preventDefault 防止同时展开/收起 <details>）。
document.addEventListener("click", (event) => {
  const jump = event.target.closest?.(".mount-hash[data-jump-hash]");
  if (!jump) return;
  event.preventDefault();
  jumpToEntity(jump.dataset.jumpHash);
});
document.addEventListener("click", (event) => {
  if (!event.target.closest(".entity-picker")) {
    dom.entityPickerMenu.hidden = true;
    dom.entityPickerTrigger.setAttribute("aria-expanded", "false");
  }
});

/* ---------- 设置弹层：DATA LINK 本地工具 ---------- */

dom.settingsToggle?.addEventListener("click", (event) => {
  event.stopPropagation();
  const isOpening = dom.settingsPopover.hidden;
  dom.settingsPopover.hidden = !isOpening;
  dom.settingsToggle.setAttribute("aria-expanded", String(isOpening));
});
document.addEventListener("click", (event) => {
  if (dom.settingsPopover && !dom.settingsPopover.hidden && !event.target.closest(".settings-wrap")) {
    dom.settingsPopover.hidden = true;
    dom.settingsToggle.setAttribute("aria-expanded", "false");
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && dom.settingsPopover && !dom.settingsPopover.hidden) {
    dom.settingsPopover.hidden = true;
    dom.settingsToggle.setAttribute("aria-expanded", "false");
    dom.settingsToggle.focus();
  }
});

/* ---------- 横幅哈希 chip：点击复制十六进制 ---------- */

async function copyTextToClipboard(value) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    // file:// 或权限受限时退回 execCommand。
    const node = document.createElement("textarea");
    node.value = value;
    node.style.position = "fixed";
    node.style.opacity = "0";
    document.body.append(node);
    node.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    node.remove();
    return ok;
  }
}

dom.entityHashChip?.addEventListener("click", async () => {
  const hash = state.currentHash;
  if (!hash) return;
  const stateNode = dom.entityHashChip.querySelector(".hash-chip-state");
  // 复制的是横幅上当前显示的格式：HEX 模式复制 0x…，DEC 模式复制十进制。
  if (!(await copyTextToClipboard(hashDisplayMode() === "dec" ? decimalHash(hash) : hash))) return;
  stateNode.hidden = false;
  dom.entityHashChip.classList.add("is-copied");
  clearTimeout(dom.entityHashChip.copiedTimer);
  dom.entityHashChip.copiedTimer = setTimeout(() => {
    stateNode.hidden = true;
    dom.entityHashChip.classList.remove("is-copied");
  }, 1500);
});

/* ---------- DATA LINK 与全局按钮 ---------- */

dom.folderInput.addEventListener("change", (event) => loadFromFolder(event.target.files));
dom.selectEntitiesFolder.addEventListener("click", chooseEntitiesDirectory);
dom.languageToggle.addEventListener("click", () => {
  state.locale = state.locale === "zh" ? "en" : "zh";
  applyLanguage();
});
dom.themeToggle?.addEventListener("click", toggleTheme);
dom.hashToggle?.addEventListener("click", toggleHashDisplay);
// 受击部位表窄屏堆叠的「展开更多列」：事件委托，主表与挂载树里的嵌套只读表共用。
document.addEventListener("click", (event) => {
  const toggle = event.target.closest?.(".hitbox-more-toggle");
  if (!toggle) return;
  const scroll = toggle.closest(".table-scroll");
  if (!scroll) return;
  const expanded = scroll.classList.toggle("is-expanded");
  toggle.setAttribute("aria-expanded", String(expanded));
  toggle.textContent = expanded ? t("hitboxShowLess") : t("hitboxShowMore");
});
// 大图查看器：点遮罩（dialog 元素本身）或 ✕ 关闭；Esc 由原生 dialog 自带。
const imageViewer = document.querySelector(".image-viewer");
imageViewer?.addEventListener("click", (event) => {
  if (event.target === imageViewer) imageViewer.close();
});
imageViewer?.querySelector(".image-viewer-close")?.addEventListener("click", () => imageViewer.close());
// 受击部位表每行的「部位详情图」小按钮：点击才弹窗显示（默认不显示，不占版面）。
document.addEventListener("click", (event) => {
  const button = event.target.closest?.(".hitbox-image-btn[data-image-src]");
  if (!button) return;
  openImageViewer(button.dataset.imageSrc, button.dataset.imageTitle, button.dataset.imageTitle);
});
// 嵌套实体标题上的小图标加载失败（清单里有、磁盘上没有）时直接移除，不留破图。
document.addEventListener("error", (event) => {
  const node = event.target;
  if (node instanceof HTMLImageElement && node.classList.contains("mount-icon")) node.remove();
}, true);
// 每个顶层区块底部的「显示本组件原始 JSON」：点击才做高亮渲染（record 大，提前渲染浪费）。
document.addEventListener("click", (event) => {
  const toggle = event.target.closest?.(".raw-json-btn");
  if (!toggle) return;
  const box = toggle.parentElement?.querySelector(".raw-json-box");
  if (!box) return;
  const opening = box.hidden;
  if (opening && !box.dataset.built) {
    const record = state.stores[toggle.dataset.component]?.get(state.currentHash);
    if (record) box.innerHTML = renderRawJson(record);
    box.dataset.built = "1";
  }
  box.hidden = !opening;
  toggle.setAttribute("aria-expanded", String(opening));
  toggle.textContent = opening ? t("rawJsonHide") : t("rawJsonShow");
});
// 窄屏下载入状态只显示圆点，完整文本镜像到 title 作 tooltip
if (dom.statusNode) {
  const syncStatusTitle = () => { dom.statusNode.title = dom.statusNode.textContent; };
  new MutationObserver(syncStatusTitle).observe(dom.statusNode, { childList: true, characterData: true, subtree: true });
  syncStatusTitle();
}
dom.selectConfigFolder.addEventListener("click", chooseConfigDirectory);
dom.saveHitboxConfig.addEventListener("click", saveNameConfig);
dom.authorizeFolders.addEventListener("click", authorizeSavedFolders);

initRawViewer();
initHashDisplay();
applyLanguage();
if (!isWebsiteMode()) loadNameConfigFromStorage();
const startupLoads = isWebsiteMode()
  ? [loadNameConfigFromServer(), loadHashCatalogFromServer(), loadFromWebsite()]
  : [loadNameConfigFromServer(), restoreGrantedFolders()];
Promise.all(startupLoads).then(() => {
  if (Object.values(state.stores).some((store) => store?.size)) {
    if (dom.select.value) selectEntity(dom.select.value);
    return;
  }
  showWaitingForEntitiesFolder();
});
