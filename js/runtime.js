/**
 * 运行时：实体选择/渲染编排、Hash 目录与组件 JSON 加载、文件夹授权与配置读写。
 */

function getEntityComponents(hash) {
  return Object.fromEntries(Object.keys(COMPONENT_REGISTRY)
    .map((componentName) => [componentName, state.stores[componentName]?.get(hash)])
    .filter(([, record]) => Boolean(record)));
}

function getEntityDisplayName(hash, components = getEntityComponents(hash)) {
  const catalogEntry = state.hashCatalogByHex.get(hash);
  const record = Object.values(components)[0];
  const chinese = catalogEntry?.name_zh || (record?.name_zh && record.name_zh !== "N/A" ? record.name_zh : record?.name);
  const english = catalogEntry?.name || record?.name;
  return state.locale === "zh" ? chinese || "未命名实体" : english || "Unnamed entity";
}

// 详情两件套（目录 / 正文）同显隐；#entity-details 内部结构保持不变。
function setEntityDetailsVisible(visible) {
  dom.details.hidden = !visible;
  const nav = document.querySelector("#section-nav");
  if (nav) nav.hidden = !visible;
}

// 区块顺序：先按分组顺序（COMPONENT_GROUP_ORDER），组内按 COMPONENT_GROUP_MAP 里的书写顺序，
// 没登记的组件落到「其他」组并按字母序排在最后。新增组件只需在 registry.js 登记一行即可，不用手动排位置。
function primaryComponentName(section) {
  return (section.dataset.componentAny || section.dataset.component).split(",")[0].trim();
}

function sectionOrderKey(section) {
  const name = primaryComponentName(section);
  const group = componentGroupOf(name);
  const groupIndex = COMPONENT_GROUP_ORDER.indexOf(group);
  const mapKeys = Object.keys(COMPONENT_GROUP_MAP);
  const inGroupIndex = mapKeys.indexOf(name);
  return [groupIndex < 0 ? COMPONENT_GROUP_ORDER.length : groupIndex, inGroupIndex < 0 ? mapKeys.length : inGroupIndex, name];
}

function sortComponentSections() {
  const sections = [...dom.details.querySelectorAll(".data-section[data-component]")].sort((left, right) => {
    const a = sectionOrderKey(left);
    const b = sectionOrderKey(right);
    return (a[0] - b[0]) || (a[1] - b[1]) || a[2].localeCompare(b[2], "en");
  });
  sections.forEach((section) => dom.details.append(section));
  applyComponentGroups();
  numberSections();
  renderSectionNav();
}

// 区块编号是全站固定的（按上面的排序位置），不随实体变化：同一个组件在任何实体上编号都一样，
// 没有数据的组件只是不显示，编号会跳过。左侧目录用同一套编号。
function numberSections() {
  dom.details.querySelectorAll(".data-section[data-component]").forEach((section, index) => {
    const label = section.querySelector(".section-index");
    if (label) label.textContent = String(index + 1).padStart(2, "0");
  });
}

/* ---------- 分组 Tab ----------
   组件按 registry.js 的 COMPONENT_GROUP_MAP 归组，数据链单独一组。
   只在当前实体有 ≥2 个组有数据时显示；选择记在 localStorage，换实体后保留（该组没数据则回落「全部」）。 */
const GROUP_STORAGE_KEY = "helldivers2-group";
const CHAIN_GROUP = "chain";
const CHAIN_GROUP_LABEL = { zh: "数据链", en: "Data chain" };

function applyComponentGroups() {
  dom.details.querySelectorAll(".data-section[data-component]").forEach((section) => {
    const names = (section.dataset.componentAny || section.dataset.component).split(",").map((name) => name.trim());
    section.dataset.group = componentGroupOf(names[0]);
  });
}

function sectionGroupOf(section) {
  if (section.id === "data-chain-section") return CHAIN_GROUP;
  return section.dataset.group || "other";
}

// 当前实体上有数据的组（按 registry 的组顺序；数据链排最后）。
function presentGroups() {
  const present = new Set();
  dom.details.querySelectorAll(".data-section[data-component]").forEach((section) => {
    if (!section.hidden) present.add(sectionGroupOf(section));
  });
  const groups = COMPONENT_GROUP_ORDER.filter((group) => present.has(group));
  const chain = document.querySelector("#data-chain-section");
  if (chain && !chain.hidden) groups.push(CHAIN_GROUP);
  return groups;
}

function storeActiveGroup(group) {
  state.activeGroup = group;
  try { localStorage.setItem(GROUP_STORAGE_KEY, group); } catch { /* 隐私模式忽略 */ }
}

function renderGroupTabs() {
  const nav = document.querySelector("#group-tabs");
  if (!nav) return;
  const groups = presentGroups();
  if (groups.length < 2) {
    nav.hidden = true;
    nav.innerHTML = "";
    state.activeGroup = "all";
    return;
  }
  nav.hidden = false;
  let active = state.activeGroup || "all";
  if (active !== "all" && !groups.includes(active)) active = "all";
  state.activeGroup = active;
  nav.innerHTML = "";
  const entries = [["all", { zh: "全部", en: "All" }]].concat(
    groups.map((group) => [group, group === CHAIN_GROUP ? CHAIN_GROUP_LABEL : COMPONENT_GROUP_LABELS[group]]),
  );
  entries.forEach(([group, label]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "group-tab";
    button.dataset.group = group;
    button.setAttribute("aria-pressed", String(group === active));
    const members = group === "all" || group === CHAIN_GROUP ? [] : groupMembers(group);
    button.textContent = (state.locale === "en" ? label.en : label.zh);
    if (members.length) {
      const present = members.filter((member) => member.present);
      const absent = members.filter((member) => !member.present);
      const count = document.createElement("span");
      count.className = "group-tab-count";
      count.textContent = `${present.length}/${members.length}`;
      button.append(count);
      // 悬停显示这一组「总共包含」哪些组件，并标出当前实体没有数据的
      const none = state.locale === "zh" ? "本实体无数据：" : "No data on this entity: ";
      button.title = `${members.map((member) => member.short).join(" · ")}${absent.length ? `\n${none}${absent.map((member) => member.short).join(" · ")}` : ""}`;
    }
    button.addEventListener("click", () => {
      storeActiveGroup(group);
      renderGroupTabs();
      applyGroupFilter();
      scheduleChainWires();
      scheduleHitboxFit();
      // 切组后页面高度会变，浏览器可能把滚动位置夹到别处；下一帧再把 Tab 条滚到页眉下方。
      requestAnimationFrame(() => {
        const top = nav.getBoundingClientRect().top + window.scrollY - 70;
        window.scrollTo({ top, behavior: "smooth" });
      });
    });
    nav.append(button);
  });
}

// 某个分组「总共包含」的全部组件（取自组件注册表 + COMPONENT_GROUP_MAP，新增组件自动出现），
// 组内按 COMPONENT_GROUP_MAP 的书写顺序；present 表示当前实体有没有这个组件的数据。
function groupMembers(group) {
  const mapKeys = Object.keys(COMPONENT_GROUP_MAP);
  const order = (name) => { const i = mapKeys.indexOf(name); return i < 0 ? mapKeys.length : i; };
  return Object.keys(COMPONENT_REGISTRY)
    .filter((name) => componentGroupOf(name) === group)
    .sort((left, right) => (order(left) - order(right)) || left.localeCompare(right, "en"))
    .map((name) => ({ name, short: name.replace(/ComponentData$/, ""), present: Boolean(state.stores[name]?.get(state.currentHash)) }));
}

function visibleSectionsOfGroup(group) {
  return [...dom.details.querySelectorAll(".data-section[data-component]")]
    .filter((section) => !section.hidden && sectionGroupOf(section) === group);
}

// 「全部」视图里每组的第一个区块前插一条分组标题带，写明这一组在当前实体上有哪些组件，
// 让用户一眼知道分类里包含什么（不是每个实体都有全部组件）。
function renderGroupDividers() {
  dom.details.querySelectorAll(".group-divider").forEach((node) => node.remove());
  COMPONENT_GROUP_ORDER.forEach((group) => {
    const shown = visibleSectionsOfGroup(group);
    if (!shown.length) return;
    const members = groupMembers(group);
    const label = COMPONENT_GROUP_LABELS[group] || { zh: group, en: group };
    const divider = document.createElement("div");
    divider.className = "group-divider";
    divider.dataset.group = group;
    const presentCount = members.filter((member) => member.present).length;
    const countText = state.locale === "zh" ? `本实体 ${presentCount} / 本组共 ${members.length} 个组件` : `${presentCount} of ${members.length} components on this entity`;
    // 列出这一组总共包含的全部组件，当前实体没有数据的置灰
    divider.innerHTML = `<span class="gd-name">${escapeHtml(state.locale === "en" ? label.en : label.zh)}</span>`
      + `<span class="gd-count">${escapeHtml(countText)}</span>`
      + `<span class="gd-list">${members.map((member) => `<span${member.present ? "" : ' class="is-absent"'}>${escapeHtml(member.short)}</span>`).join("")}</span>`;
    shown[0].before(divider);
  });
}

// 一次性刷新所有依赖「哪些区块可见」的结构：编号、分组标题带、Tab、过滤、跨列、目录。
function refreshEntityLayout() {
  renderGroupDividers();
  renderGroupTabs();
  applyGroupFilter();
  renderSectionNav();
}

// 只切显示，不改 hidden（hidden 仍表示「该实体没有这个组件」）。目录里同步灰显。
function applyGroupFilter() {
  const active = state.activeGroup || "all";
  dom.details.querySelectorAll(".data-section").forEach((section) => {
    section.classList.toggle("is-out-of-group", active !== "all" && sectionGroupOf(section) !== active);
  });
  dom.details.querySelectorAll(".group-divider").forEach((divider) => {
    divider.classList.toggle("is-out-of-group", active !== "all" && divider.dataset.group !== active);
  });
  applySectionSpans();
  document.querySelectorAll("#section-nav .toc-item").forEach((item) => {
    let group = "other";
    if (item.dataset.target === "__dataChain") group = CHAIN_GROUP;
    else {
      const section = dom.details.querySelector(`.data-section[data-component="${CSS.escape(item.dataset.target)}"]`);
      if (section) group = sectionGroupOf(section);
    }
    item.classList.toggle("is-out-of-group", active !== "all" && group !== active);
  });
}

// 目录里点到别的组的条目：先把该组切出来，再滚动过去。
function revealSectionGroup(section) {
  if (!section.classList.contains("is-out-of-group")) return;
  storeActiveGroup(sectionGroupOf(section));
  renderGroupTabs();
  applyGroupFilter();
  scheduleChainWires();
  scheduleHitboxFit();
}

// Wiki 文字目录：首项数据链 + 全部组件区块（被空组件栏隐藏的条目 is-empty 灰显）。
// 点击隐藏区块会先还原再滚动；滚动时高亮当前区块，active 项出可视区时只滚目录自身。
function renderSectionNav() {
  const nav = document.querySelector("#section-nav");
  if (!nav) return;
  nav.innerHTML = "";
  const head = document.createElement("div");
  head.className = "toc-head";
  const title = document.createElement("span");
  title.className = "toc-title";
  title.textContent = t("toc");
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "toc-toggle";
  toggle.setAttribute("aria-label", t("toc"));
  toggle.setAttribute("aria-expanded", String(nav.classList.contains("is-open")));
  toggle.addEventListener("click", () => {
    toggle.setAttribute("aria-expanded", String(nav.classList.toggle("is-open")));
  });
  head.append(title, toggle);
  const list = document.createElement("div");
  list.className = "toc-list";

  // 目录显示名去掉 ComponentData 后缀，并在大小写边界插 <wbr> 优先断行
  const makeItem = (target, indexText, name, subText) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "toc-item";
    button.dataset.target = target;
    const indexNode = document.createElement("span");
    indexNode.className = "toc-index";
    indexNode.textContent = indexText;
    const nameNode = document.createElement("span");
    nameNode.className = "toc-name";
    nameNode.innerHTML = escapeHtml(name.replace(/ComponentData\s*$/, ""))
      .replace(/([a-z0-9)])(?=[A-Z(])/g, "$1<wbr>");
    button.append(indexNode, nameNode);
    if (subText) {
      const subNode = document.createElement("span");
      subNode.className = "toc-sub";
      subNode.textContent = subText;
      nameNode.append(subNode);
    }
    list.append(button);
    return button;
  };

  const chainSection = document.querySelector("#data-chain-section");
  if (chainSection) {
    const heading = chainSection.querySelector("h2");
    const item = makeItem("__dataChain", "DC", t("dataChain"), "");
    item.classList.add("toc-item-chain");
    item.hidden = chainSection.hidden;
    item.title = heading?.dataset.full || heading?.textContent || "";
    item.addEventListener("click", () => {
      revealSectionGroup(chainSection);
      chainSection.querySelector(".section-heading").scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  // 列出全部组件（按分组顺序，每组前一条分组标题，写明「本实体有几个 / 本组共几个」）；
  // 当前实体没有数据的条目灰显，点击会先还原再跳转。编号是全站固定的，不随实体变化。
  let lastGroup = "";
  dom.details.querySelectorAll(".data-section[data-component]").forEach((section) => {
    const group = sectionGroupOf(section);
    if (group !== lastGroup) {
      lastGroup = group;
      const members = groupMembers(group);
      const label = COMPONENT_GROUP_LABELS[group] || { zh: group, en: group };
      const header = document.createElement("div");
      header.className = "toc-group";
      header.innerHTML = `<span class="toc-group-name">${escapeHtml(state.locale === "en" ? label.en : label.zh)}<em>${members.filter((m) => m.present).length}/${members.length}</em></span>`;
      list.append(header);
    }
    const heading = section.querySelector("h2");
    const name = heading?.querySelector(".h-name")?.textContent || heading?.textContent || section.dataset.component;
    const sub = heading?.querySelector(".h-zh")?.textContent || "";
    const item = makeItem(section.dataset.component, section.querySelector(".section-index").textContent, name, sub);
    item.classList.toggle("is-empty", section.hidden);
    item.title = heading?.dataset.full || name;
    item.addEventListener("click", () => {
      // 空组件栏隐藏过的区块，从目录点进来时先还原
      revealEmptySection(section.dataset.component);
      revealSectionGroup(section);
      section.querySelector(".section-heading").scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });
  nav.append(head, list);
  updateSectionNavActive();
}

function updateSectionNavActive() {
  const nav = document.querySelector("#section-nav");
  if (!nav || nav.hidden) return;
  let current = null;
  dom.details.querySelectorAll(".data-section").forEach((section) => {
    if (section.hidden || section.classList.contains("is-out-of-group")) return;
    if (section.getBoundingClientRect().top < window.innerHeight * 0.4) current = section.dataset.component || "__dataChain";
  });
  let activeItem = null;
  nav.querySelectorAll(".toc-item").forEach((item) => {
    const active = item.dataset.target === current;
    item.classList.toggle("active", active);
    if (active) activeItem = item;
  });
  // active 项在目录可视区外时滚目录自身（等效 scrollIntoView({block:"nearest"}) 但不牵连页面）
  if (activeItem && nav.scrollHeight > nav.clientHeight) {
    const top = activeItem.offsetTop;
    const bottom = top + activeItem.offsetHeight;
    if (top < nav.scrollTop) nav.scrollTop = top;
    else if (bottom > nav.scrollTop + nav.clientHeight) nav.scrollTop = bottom - nav.clientHeight;
  }
}
document.addEventListener("scroll", updateSectionNavActive, { passive: true });

function setSectionCollapsed(section, collapsed) {
  const button = section.querySelector(":scope > .section-heading > .collapse-toggle");
  const body = section.querySelector(":scope > .section-body");
  if (!button || !body) return;
  body.classList.toggle("is-collapsed", collapsed);
  section.classList.toggle("is-collapsed-section", collapsed);
  button.setAttribute("aria-expanded", String(!collapsed));
  button.textContent = collapsed ? t("expand") : t("collapse");
  updateSectionSummary(section);
}

// 区块折叠时在标题右侧显示该组件 summarize(record) 摘要；展开时移除。
function updateSectionSummary(section) {
  const heading = section.querySelector(":scope > .section-heading");
  if (!heading) return;
  const names = (section.dataset.componentAny || section.dataset.component || "").split(",").map((name) => name.trim());
  let summaryText = "";
  if (section.classList.contains("is-collapsed-section")) {
    const componentName = names.find((name) => state.stores[name]?.get(state.currentHash));
    const record = componentName ? state.stores[componentName].get(state.currentHash) : null;
    try {
      summaryText = record ? (COMPONENT_REGISTRY[componentName]?.summarize?.(record) || "") : "";
    } catch {
      summaryText = "";
    }
  }
  let node = heading.querySelector(".section-summary");
  if (summaryText) {
    if (!node) {
      node = document.createElement("span");
      node.className = "section-summary snap-ignore";
      heading.append(node);
    }
    node.textContent = summaryText;
  } else {
    node?.remove();
  }
}

function syncSectionCollapse(hash) {
  const emptySections = [];
  let order = 0;
  dom.details.querySelectorAll(".data-section[data-component]").forEach((section) => {
    // data-component-any：多个组件共用一个区块（如三个 Sensor），任一有数据即展开。
    const names = (section.dataset.componentAny || section.dataset.component).split(",");
    const hasData = names.some((componentName) => state.stores[componentName.trim()]?.get(hash));
    if (hasData) {
      section.hidden = false;
      // 进场编排的错峰序号：只给可见区块编号，封顶 8 级。
      section.style.setProperty("--i", String(Math.min(++order, 8)));
      setSectionCollapsed(section, false);
    } else {
      // 无数据的组件整体隐藏，收进底部一条「空组件栏」；点 chip 或目录条目才拉回来。
      section.hidden = true;
      emptySections.push(section);
    }
    // 目录条目同步灰显/恢复
    document.querySelector(`#section-nav .toc-item[data-target="${CSS.escape(section.dataset.component)}"]`)
      ?.classList.toggle("is-empty", !hasData);
  });
  renderEmptyComponentsBar(emptySections);
  const total = dom.details.querySelectorAll(".data-section[data-component]").length;
  const countNode = document.querySelector("#entity-component-count");
  if (countNode) {
    const filled = total - emptySections.length;
    countNode.textContent = state.locale === "zh" ? `${filled} / ${total} 个组件有数据` : `${filled} / ${total} components with data`;
  }
}

// 区块标题「组件名（中文名）」拆成两层：组件名用大号压缩体，中文名降为灰色小字。
// 完整文本留在 data-full，供导航提示使用。
function splitSectionTitles() {
  document.querySelectorAll(".section-heading h2").forEach((heading) => {
    const full = heading.textContent;
    const match = full.match(/^(.*?)（(.*)）\s*$/);
    if (!match) return;
    heading.dataset.full = full;
    heading.innerHTML = `<span class="h-name">${escapeHtml(match[1])}</span><span class="h-zh">${escapeHtml(match[2])}</span>`;
  });
}

// 哈希「解码」：前缀 0x 固定，其余十六进制位随机跳动后从左到右依次定格。
function decodeHash(node, finalText) {
  cancelAnimationFrame(node.decodeFrame);
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || finalText.length < 4) {
    node.textContent = finalText;
    return;
  }
  const digits = "0123456789ABCDEF";
  const duration = 520;
  const start = performance.now();
  const tick = (now) => {
    const progress = Math.min(1, (now - start) / duration);
    if (progress >= 1) {
      node.textContent = finalText;
      return;
    }
    const locked = 2 + Math.floor(progress * (finalText.length - 2));
    const noise = [...finalText.slice(locked)].map(() => digits[Math.floor(Math.random() * 16)]).join("");
    node.textContent = finalText.slice(0, locked) + noise;
    node.decodeFrame = requestAnimationFrame(tick);
  };
  node.decodeFrame = requestAnimationFrame(tick);
}

// 分级布局判定（全自动，新增组件无需配置）：
//   tiny  — 字段≤4、无表格、子面板≤1（如 Faction、EnemyPackage、LoadoutPackage、Deposit、Eagle）
//   small — 其余满足「无挂载树、无大表格、字段≤8、子面板≤1」的轻量组件
//   wide  — 中大型组件（Health、WeaponData、StatusEffectReceiver、带嵌套树的组件等）整行铺开
// 顶层区块用 6 栏网格装箱：tiny 每行 3 个（<1500px 时 2 个），small 每行 2 个，wide 独占一行；
// 同类相邻区块成「行」，行尾落单的自动拉宽补满，不留空洞也不打乱顺序。嵌套面板沿用两栏（data-span）。
function isCompactPanelContainer(container) {
  if (!container || container.dataset.component === "HealthComponentData") return false;
  if (container.querySelector(".mount-tree, .status-zone-tables")) return false;
  const tables = [...container.querySelectorAll("table")];
  if (tables.some((table) => table.querySelectorAll("thead th").length >= 4 || table.querySelectorAll("tbody tr").length >= 5)) return false;
  const statCount = container.querySelectorAll(".spec-row, .flag").length;
  const subpanelCount = container.querySelectorAll(".subpanel").length;
  return statCount <= 8 && subpanelCount <= 1;
}

function panelSizeClass(container) {
  if (!isCompactPanelContainer(container)) return "wide";
  const statCount = container.querySelectorAll(".spec-row, .flag").length;
  return statCount <= 4 && !container.querySelector("table") ? "tiny" : "small";
}

function tinyPerRow() {
  return window.innerWidth >= 1500 ? 3 : 2;
}

function applySectionSpans() {
  let run = [];
  let runClass = "";
  const flush = () => {
    if (run.length) {
      const perRow = runClass === "tiny" ? tinyPerRow() : 2;
      const full = run.length - (run.length % perRow);
      run.forEach((node, index) => {
        node.dataset.cols = String(index < full ? 6 / perRow : 6 / (run.length - full));
      });
    }
    run = [];
    runClass = "";
  };
  [...dom.details.children].forEach((node) => {
    // 横幅 / 摘要带 / Tab / 分组标题带 / 数据链 / 空组件栏打断「行」；隐藏与不在当前分组的区块不参与也不打断
    if (!node.classList.contains("data-section") || !node.dataset.component) {
      if (!node.hidden && !node.classList.contains("is-out-of-group")) flush();
      return;
    }
    if (node.hidden || node.classList.contains("is-out-of-group")) return;
    const sizeClass = panelSizeClass(node);
    if (sizeClass === "wide") {
      flush();
      node.dataset.cols = "6";
      return;
    }
    if (sizeClass !== runClass) flush();
    runClass = sizeClass;
    run.push(node);
  });
  flush();
  dom.details.querySelectorAll(".nested-component-panel").forEach((panel) => {
    const isHealth = panel.querySelector(".panel-heading h4")?.textContent.trim() === "HealthComponentData";
    panel.dataset.span = !isHealth && isCompactPanelContainer(panel) ? "1" : "2";
  });
}

// 窗口宽度跨过 1500px 时 tiny 每行个数会变，重新装箱。
let spanResizeTimer = 0;
window.addEventListener("resize", () => {
  clearTimeout(spanResizeTimer);
  spanResizeTimer = setTimeout(applySectionSpans, 150);
});

// 摘要带：各组件模块可选地提供 vitals(record) → [{label, value, kind}]（最多 6 项）。
// 没有 vitals 的实体只显示「N / 总数 个组件有数据」。
function collectEntityVitals(hash) {
  const items = [];
  for (const [componentName, definition] of Object.entries(COMPONENT_REGISTRY)) {
    const record = state.stores[componentName]?.get(hash);
    if (!record || typeof definition.vitals !== "function") continue;
    items.push(...(definition.vitals(record) || []));
    if (items.length >= 6) return items.slice(0, 6);
  }
  return items;
}

// 纯数字（可带 % 后缀）的值在实体切换时做 ≤400ms count-up；含 [±N/s] 等字符的直接显示。
function animateVitalValue(node, value) {
  const match = /^(-?[\d.]+)(%?)$/.exec(String(value));
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!match || reduced) {
    node.textContent = value;
    return;
  }
  const target = parseFloat(match[1]);
  const suffix = match[2];
  const duration = 380;
  const start = performance.now();
  cancelAnimationFrame(node.vitalFrame);
  const tick = (now) => {
    const progress = Math.min(1, (now - start) / duration);
    const eased = 1 - (1 - progress) ** 3;
    const current = target * eased;
    node.textContent = `${Number.isInteger(target) ? Math.round(current) : current.toFixed(1)}${suffix}`;
    if (progress < 1) node.vitalFrame = requestAnimationFrame(tick);
    else node.textContent = `${match[1]}${suffix}`;
  };
  node.vitalFrame = requestAnimationFrame(tick);
}

function renderVitalsStrip(hash, animate) {
  const strip = dom.vitalsStrip;
  if (!strip) return;
  const items = collectEntityVitals(hash);
  // 没有 vitals 的实体整条隐藏摘要带；组件计数只在横幅显示一处。
  if (!items.length) {
    strip.hidden = true;
    strip.innerHTML = "";
    return;
  }
  strip.innerHTML = items.slice(0, 6).map((item) => {
    const kind = item.kind === "enum" ? "is-enum" : item.kind === "value" || item.kind === "percent" ? "is-num" : "";
    return `<div class="vital-item"><span class="vital-value ${kind}">${escapeHtml(text(item.value))}</span><span class="vital-label">${escapeHtml(item.label)}</span></div>`;
  }).join("");
  strip.hidden = false;
  if (animate) {
    strip.querySelectorAll(".vital-value").forEach((node, index) => animateVitalValue(node, items[index]?.value));
  }
}

// 空组件栏：一行 chip 替代几十条灰色折叠行；chip 点击把该区块还原成折叠行并滚动过去。
function renderEmptyComponentsBar(emptySections) {
  let bar = document.querySelector("#empty-components-bar");
  if (!emptySections.length) {
    bar?.remove();
    return;
  }
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "empty-components-bar";
  }
  const label = state.locale === "zh" ? `此实体没有 ${emptySections.length} 个组件的数据：` : `${emptySections.length} components without data: `;
  bar.innerHTML = `<span class="empty-bar-label">${escapeHtml(label)}</span>${emptySections.map((section) => `<button type="button" class="empty-chip" data-target="${escapeHtml(section.dataset.component)}">${escapeHtml(section.dataset.component)}</button>`).join("")}`;
  bar.querySelectorAll(".empty-chip").forEach((chip) => chip.addEventListener("click", () => revealEmptySection(chip.dataset.target)));
  dom.details.append(bar);
}

function revealEmptySection(componentName) {
  const section = dom.details.querySelector(`.data-section[data-component="${CSS.escape(componentName)}"]`);
  if (!section || !section.hidden) return;
  section.hidden = false;
  setSectionCollapsed(section, true);
  document.querySelector(`#empty-components-bar .empty-chip[data-target="${CSS.escape(componentName)}"]`)?.remove();
  refreshEntityLayout();
  const bar = document.querySelector("#empty-components-bar");
  if (!bar) return;
  const chips = bar.querySelectorAll(".empty-chip");
  if (!chips.length) bar.remove();
  else bar.querySelector(".empty-bar-label").textContent = state.locale === "zh" ? `此实体没有 ${chips.length} 个组件的数据：` : `${chips.length} components without data: `;
  section.querySelector(".section-heading").scrollIntoView({ behavior: "smooth", block: "start" });
  scheduleHitboxFit();
}

// 表头自适应：列宽是固定值（按中文键名实测定的），英文表头比中文长得多，会从单词中间断开。
// 这里按列宽把表头字号往下调（下限 8.5px），直到每个词能完整放进一列；到下限仍放不下时
// 交给 CSS 在词与词之间换行（th 已设 overflow-wrap: normal，不再拆词）。
const HEADER_FONT_FLOOR = 8.5;
function fitTableHeaders(root = document) {
  root.querySelectorAll("table").forEach((table) => {
    if (!table.offsetParent) return;
    const headers = [...table.querySelectorAll("thead th")].filter((th) => !th.colSpan || th.colSpan === 1);
    headers.forEach((th) => { th.style.fontSize = ""; });
    const range = document.createRange();
    headers.forEach((th) => {
      const style = getComputedStyle(th);
      const available = th.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      if (available <= 0) return;
      const labelNodes = [...th.childNodes].filter((node) => node.nodeType === 3 && node.textContent.trim());
      if (!labelNodes.length) return;
      const widthOf = (node) => {
        range.selectNodeContents(node);
        return range.getBoundingClientRect().width;
      };
      // 只看主标签：类型徽标是次要标注，放不下时 CSS 单行省略（完整名在 title 里）
      const needed = () => Math.max(0, ...labelNodes.map(widthOf));
      let size = parseFloat(style.fontSize);
      while (needed() > available + 0.5 && size > HEADER_FONT_FLOOR) {
        size = Math.max(HEADER_FONT_FLOOR, size - 0.5);
        th.style.fontSize = `${size}px`;
      }
    });
  });
}

// 受击部位表缩放适配：列宽自适应（table-layout: auto）后，表格按 min-content 撑开，
// 超出 .table-scroll 容器宽时给 table 设 zoom 收缩到容器内；低于 0.6 下限不再缩放也不滚动，
// 改切堆叠卡片（.is-stacked，次级列由「展开更多列」开关控制）。
// scrollWidth 在 zoom 下返回未缩放的 CSS px；每轮先摘掉 .is-stacked 再量，
// 保证测量永远发生在非堆叠态，不会来回震荡。缩放态给容器加 .is-zoomed 关掉 overflow-x。
const HITBOX_ZOOM_FLOOR = 0.6;
function fitHitboxTables() {
  document.querySelectorAll(".hitbox-table").forEach((table) => {
    const scroll = table.closest(".table-scroll");
    if (!scroll || !table.offsetParent || !scroll.clientWidth) return;
    table.style.zoom = "";
    scroll.classList.remove("is-stacked");
    const natural = table.scrollWidth;
    const available = scroll.clientWidth;
    const needed = natural > 0 ? available / natural : 1;
    if (needed >= 1) {
      scroll.classList.remove("is-zoomed");
      return;
    }
    if (needed < HITBOX_ZOOM_FLOOR) {
      scroll.classList.remove("is-zoomed");
      scroll.classList.add("is-stacked");
      return;
    }
    table.style.zoom = String(needed);
    scroll.classList.add("is-zoomed");
  });
}

// 两种自适应一起算：表头字号 + 部位表缩放
function fitTables() {
  fitTableHeaders();
  fitHitboxTables();
}
let hitboxFitFrame = 0;
function scheduleHitboxFit() {
  cancelAnimationFrame(hitboxFitFrame);
  hitboxFitFrame = requestAnimationFrame(fitTables);
}

function bindCollapseToggles(root = document) {
  root.querySelectorAll(".collapse-toggle").forEach((button) => {
    if (button.dataset.bound === "1") {
      button.textContent = button.getAttribute("aria-expanded") === "false" ? t("expand") : t("collapse");
      return;
    }
    button.dataset.bound = "1";
    button.addEventListener("click", () => {
      const container = button.closest(".data-section, .nested-component-panel");
      const body = container?.querySelector(":scope > .section-body, :scope > .panel-body");
      if (!body) return;
      const collapsed = body.classList.toggle("is-collapsed");
      if (container.classList.contains("data-section")) {
        container.classList.toggle("is-collapsed-section", collapsed);
        updateSectionSummary(container);
      }
      button.setAttribute("aria-expanded", String(!collapsed));
      button.textContent = collapsed ? t("expand") : t("collapse");
      if (!collapsed) scheduleHitboxFit();
    });
  });
}

function selectEntity(hash) {
  const healthComponentData = state.stores.HealthComponentData?.get(hash);
  const catalogEntry = state.hashCatalogByHex.get(hash);
  const componentRecord = healthComponentData
    || Object.values(state.stores).map((store) => store?.get(hash)).find(Boolean);
  if (!catalogEntry && !componentRecord) return;
  const changed = state.currentHash !== hash;
  state.currentHash = hash;
  dom.emptyState.hidden = true;
  setEntityDetailsVisible(true);
  const chineseName = catalogEntry?.name_zh || (componentRecord?.name_zh && componentRecord.name_zh !== "N/A" ? componentRecord.name_zh : componentRecord?.name) || "N/A";
  const englishName = catalogEntry?.name || componentRecord?.name || "N/A";
  document.querySelector("#entity-name").textContent = state.locale === "zh" ? chineseName : englishName;
  document.querySelector("#entity-name-en").textContent = state.locale === "zh" ? englishName : chineseName;
  const hashNode = document.querySelector("#entity-hash");
  const hashDisplayText = hashDisplayMode() === "dec" ? BigInt(hash).toString() : hash;
  if (changed && hashDisplayMode() === "hex") decodeHash(hashNode, hash);
  else hashNode.textContent = hashDisplayText;
  const categoryNode = document.querySelector("#entity-category");
  categoryNode.textContent = catalogEntry?.category || "";
  categoryNode.hidden = !catalogEntry?.category;
  // 阵营主题色：--faction 驱动背景光晕、分类 chip、搜索结果悬停条。
  document.body.dataset.faction = factionOfCategory(catalogEntry?.category);
  // 实体图：manifest 有记录才插入，加载失败立即移除（无图时 DOM 节点根本不存在）。
  //   总览模型图 → 横幅右侧；图标 → 标题左侧。点击都用大图查看器打开。
  const banner = document.querySelector(".entity-banner");
  banner?.querySelector(".entity-portrait")?.remove();
  banner?.querySelector(".entity-icon")?.remove();
  const bannerName = state.locale === "zh" ? chineseName : englishName;
  const portraitSrc = manifestImageUrl("entities", hash);
  if (banner && portraitSrc) {
    const figure = document.createElement("figure");
    figure.className = "entity-portrait";
    const image = document.createElement("img");
    image.src = portraitSrc;
    image.alt = bannerName;
    image.loading = "lazy";
    image.decoding = "async";
    image.onerror = () => figure.remove();
    image.addEventListener("load", () => capUpscale(image, image.clientHeight));
    figure.append(image);
    figure.addEventListener("click", () => openImageViewer(portraitSrc, bannerName));
    banner.append(figure);
  }
  const iconSrc = manifestImageUrl("icons", hash);
  const titleLine = banner?.querySelector(".banner-titleline");
  if (titleLine && iconSrc) {
    const icon = document.createElement("img");
    icon.className = "entity-icon";
    icon.src = iconSrc;
    icon.alt = bannerName;
    icon.decoding = "async";
    icon.addEventListener("error", () => icon.remove());
    icon.addEventListener("load", () => capUpscale(icon, 56, true));
    icon.addEventListener("click", () => openImageViewer(iconSrc, bannerName));
    titleLine.prepend(icon);
  }
  // 只在真正切换实体时重播进场编排；语言切换等重绘不重播。
  if (changed) {
    dom.details.classList.remove("is-switching");
    void dom.details.offsetWidth;
    dom.details.classList.add("is-switching");
  }

  Object.entries(COMPONENT_REGISTRY).forEach(([componentName, definition]) => {
    definition.render(hash, state.stores[componentName]?.get(hash));
  });
  renderDataChain(hash);
  // 目录里的数据链项跟随数据链区块显隐
  const chainItem = document.querySelector("#section-nav .toc-item-chain");
  const chainSection = document.querySelector("#data-chain-section");
  if (chainItem && chainSection) chainItem.hidden = chainSection.hidden;
  bindCollapseToggles(dom.details);
  syncSectionCollapse(hash);
  refreshEntityLayout();
  renderVitalsStrip(hash, changed);
  scheduleHitboxFit();
}

function setSelectedEntity(hash) {
  const option = [...dom.select.options].find((item) => item.value === hash);
  if (option) {
    dom.select.value = hash;
    dom.entityPickerTrigger.textContent = option.textContent;
  } else {
    dom.entityPickerTrigger.textContent = `${decimalHash(hash)} — ${getEntityDisplayName(hash)}`;
  }
  dom.entityPickerMenu.querySelectorAll(".entity-picker-option").forEach((item) => {
    const selected = item.dataset.hash === hash;
    item.classList.toggle("selected", selected);
    item.setAttribute("aria-selected", String(selected));
  });
  dom.entityPickerMenu.hidden = true;
  dom.entityPickerTrigger.setAttribute("aria-expanded", "false");
  selectEntity(hash);
}

// 从嵌套实体标题上的哈希跳转：顶栏实体框和页面内容一起切到这个实体，回到页面顶部。
function jumpToEntity(hash) {
  dom.search.value = "";
  setSelectedEntity(hash);
  window.scrollTo({ top: 0, behavior: "instant" });
}

// 某个实体所在的大类（实体列表一级菜单的名字）；不在哈希表里返回 null。
function majorOfEntity(hash) {
  if (!hash) return null;
  return state.entityGroups.find((group) => group.entries.some((entity) => entity.hashHex === hash))?.major || null;
}

// 实体列表两级菜单：一级为大类，二级为完整列表并定位到所选大类开头。
function renderEntityPickerLevel1() {
  const menu = dom.entityPickerMenu;
  state.entityPickerView = { major: null };
  const currentMajor = majorOfEntity(state.currentHash);
  menu.innerHTML = "";
  const majors = [];
  const groupsByMajor = new Map();
  state.entityGroups.forEach((group) => {
    if (!groupsByMajor.has(group.major)) { groupsByMajor.set(group.major, []); majors.push(group.major); }
    groupsByMajor.get(group.major).push(group);
  });
  majors.forEach((major) => {
    const count = groupsByMajor.get(major).reduce((sum, group) => sum + group.entries.length, 0);
    const button = document.createElement("button");
    button.type = "button";
    button.className = `entity-picker-option entity-picker-major${major === currentMajor ? " is-current" : ""}`;
    button.innerHTML = `${escapeHtml(major)}<span class="entity-picker-count">${count}</span>`;
    // 阻止冒泡：本处理器会清空 menu 内容、移除被点按钮，否则 document 的“点击外部关闭”会误判并收起菜单。
    button.addEventListener("click", (event) => { event.stopPropagation(); renderEntityPickerFull(major); });
    menu.append(button);
  });
}

function renderEntityPickerFull(scrollToMajor, keepScroll, focusHash) {
  const menu = dom.entityPickerMenu;
  const view = state.entityPickerView;
  const sameView = keepScroll && view.major === scrollToMajor;
  state.entityPickerView = { major: scrollToMajor, scrollTop: sameView ? view.scrollTop || 0 : 0 };
  menu.innerHTML = "";
  const back = document.createElement("button");
  back.type = "button";
  back.className = "entity-picker-back";
  back.textContent = `← ${t("backToCategories")}`;
  back.addEventListener("click", (event) => { event.stopPropagation(); renderEntityPickerLevel1(); });
  menu.append(back);
  let anchor = null;
  state.entityGroups.forEach((group) => {
    const categoryNode = document.createElement("div");
    categoryNode.className = "entity-picker-category";
    categoryNode.textContent = group.category;
    if (!anchor && group.major === scrollToMajor) anchor = categoryNode;
    menu.append(categoryNode);
    group.entries.forEach((entity) => {
      const optionNode = document.createElement("button");
      optionNode.type = "button";
      optionNode.className = "entity-picker-option";
      optionNode.dataset.hash = entity.hashHex;
      optionNode.textContent = `${decimalHash(entity.hashHex)} — ${text(entity.name_zh, "N/A")} — ${text(entity.name, "N/A")}`;
      if (entity.hashHex === dom.select.value) { optionNode.classList.add("selected"); optionNode.setAttribute("aria-selected", "true"); }
      optionNode.addEventListener("click", () => setSelectedEntity(entity.hashHex));
      menu.append(optionNode);
    });
  });
  // 打开时优先把当前实体滚到菜单中间；否则定位到所选大类开头，或恢复上次的滚动位置。
  const focused = focusHash ? menu.querySelector(`.entity-picker-option[data-hash="${focusHash}"]`) : null;
  if (focused) menu.scrollTop = Math.max(0, focused.offsetTop - Math.round((menu.clientHeight - focused.offsetHeight) / 2));
  else if (anchor && !sameView) menu.scrollTop = Math.max(0, anchor.offsetTop - back.offsetHeight);
  else if (sameView) menu.scrollTop = state.entityPickerView.scrollTop;
}

// 记住二级列表的滚动位置，重新打开时保持原样。
dom.entityPickerMenu.addEventListener("scroll", () => {
  if (state.entityPickerView.major) state.entityPickerView.scrollTop = dom.entityPickerMenu.scrollTop;
});

function populateSelect() {
  const previousHash = dom.select.value;
  dom.select.innerHTML = "";
  dom.entityPickerMenu.innerHTML = "";
  const entries = state.hashCatalog.length
    ? state.hashCatalog
    : [...(state.stores.HealthComponentData || new Map()).entries()].map(([hash, entity]) => ({ hashHex: hash, name: entity.name, name_zh: entity.name_zh, category: "HealthComponentData" }));
  const categories = new Map();
  entries.forEach((entry) => {
    const category = entry.category || "未分类";
    if (!categories.has(category)) categories.set(category, []);
    categories.get(category).push(entry);
  });
  // 供实体列表两级菜单使用：保持 Hash.csv 顺序，major 取 category 的 “-” 前段。
  state.entityGroups = [...categories.entries()].map(([category, items]) => ({
    category,
    major: category.split("-", 1)[0] || category,
    entries: items,
  }));
  [...categories.entries()].forEach(([category, categoryEntries]) => {
    const group = document.createElement("optgroup");
    group.label = category;
    // 保持 Hash.csv 中的原始顺序，不做名称排序。
    categoryEntries.forEach((entity) => {
      const option = document.createElement("option");
      option.value = entity.hashHex;
      option.textContent = `${decimalHash(entity.hashHex)} — ${text(entity.name_zh, "N/A")} — ${text(entity.name, "N/A")}`;
      group.append(option);
    });
    dom.select.append(group);
  });
  renderEntityPickerLevel1();
  if (!entries.length) {
    dom.select.innerHTML = `<option>${state.locale === "zh" ? "尚未加载 Hash.csv 或组件数据。" : "Hash.csv or component data has not loaded."}</option>`;
  }
  dom.select.disabled = !entries.length;
  dom.entityPickerTrigger.disabled = !entries.length;
  dom.search.disabled = false;
  dom.statusNode.classList.remove("error");
  dom.statusNode.classList.remove("is-loading");
  dom.statusNode.textContent = state.locale === "zh"
    ? `档案已就绪：${entries.length} 个已命名哈希`
    : `Archive ready: ${entries.length} named hashes`;
  if (entries.length) {
    if ([...dom.select.options].some((option) => option.value === previousHash)) dom.select.value = previousHash;
    setSelectedEntity(dom.select.value);
  }
}

function applyLanguage() {
  document.documentElement.lang = state.locale === "zh" ? "zh-CN" : "en";
  document.title = `HELLDIVERS 2 // ${t("pageTitle")}`;
  document.querySelectorAll("[data-i18n]").forEach((element) => { element.textContent = t(element.dataset.i18n); });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((element) => { element.placeholder = t(element.dataset.i18nPlaceholder); });
  document.querySelectorAll("[data-i18n-aria]").forEach((element) => { element.setAttribute("aria-label", t(element.dataset.i18nAria)); });
  // 未选中实体时浏览按钮显示「浏览 / Browse」，选中后由 setSelectedEntity 改写为实体名。
  if (!dom.select.value) dom.entityPickerTrigger.textContent = t("browse");
  dom.languageToggle.textContent = state.locale === "zh" ? "EN" : "中文";
  refreshThemeToggle();
  refreshHashToggle();
  dom.authorizeFolders.textContent = t("authorizeFolders");
  dom.selectConfigFolder.textContent = t("selectConfigFolder");
  dom.saveHitboxConfig.textContent = t("saveConfig");
  dom.nameConfigStatus.textContent = t("configHint");
  applySiteChrome();
  splitSectionTitles();
  sortComponentSections();
  if (dom.select.value && !isRawMode()) selectEntity(dom.select.value);
  bindCollapseToggles();
  syncRawViewerLanguage();
}

function loadHashCatalog(csvText, populate = true) {
  const [header, ...rows] = parseCsv(csvText);
  const columns = Object.fromEntries(header.map((columnName, index) => [columnName.replace(/^\uFEFF/, ""), index]));
  state.hashCatalog = rows
    .filter((row) => row[columns.row_type] === "entry" && row[columns.hash] && row[columns.name] && row[columns.name_zh])
    .map((row) => {
      const decimalHash = row[columns.hash].replace(/[="\s]/g, "");
      return {
        category: row[columns.category],
        hash: decimalHash,
        hashHex: decimalToHexHash(decimalHash),
        name: row[columns.name],
        name_zh: row[columns.name_zh],
      };
    });
  state.hashCatalogByHex = new Map(state.hashCatalog.map((entry) => [entry.hashHex, entry]));
  if (populate) populateSelect();
}

function loadPayloads(payloads) {
  Object.keys(DATA_FILES).forEach((key, index) => { state.stores[key] = asMap(payloads[index]); });
  Object.entries(state.nameConfig.entities).forEach(([hash, entry]) => {
    const healthComponentData = state.stores.HealthComponentData.get(hash);
    if (healthComponentData && (!entry.name || entry.name === "N/A")) {
      entry.name = healthComponentData.name || "N/A";
      entry.name_zh = healthComponentData.name_zh || "N/A";
    }
  });
  populateSelect();
}

function mergeNameConfig(config) {
  if (!config || typeof config !== "object" || typeof config.entities !== "object") return;
  const entities = Object.fromEntries(Object.entries(config.entities).map(([hash, entry]) => {
    const healthComponentData = state.stores.HealthComponentData?.get(hash);
    const sourceZones = entry?.zones || entry || {};
    const zones = Object.fromEntries(Object.entries(sourceZones).map(([zoneKey, detail]) => {
      if (detail?.zh && detail?.en) {
        return [zoneKey, {
          name_zh: detail.zh.name || "", note_zh: detail.zh.note || detail.zh.remark || "",
          name_en: detail.en.name || "", note_en: detail.en.note || detail.en.remark || "",
        }];
      }
      if (typeof detail === "string") {
        return [zoneKey, { name_zh: detail, note_zh: "", name_en: "", note_en: "" }];
      }
      return [zoneKey, {
        name_zh: detail?.name_zh || "",
        note_zh: detail?.note_zh || detail?.remark_zh || "",
        name_en: detail?.name_en || "",
        note_en: detail?.note_en || detail?.remark_en || "",
      }];
    }));
    return [hash, {
      name: entry?.name || healthComponentData?.name || "N/A",
      name_zh: entry?.name_zh || healthComponentData?.name_zh || "N/A",
      zones,
    }];
  }));
  state.nameConfig = { version: 5, entities };
  cacheNameConfig();
}

function loadNameConfigFromStorage() {
  try {
    const cached = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (cached) mergeNameConfig(JSON.parse(cached));
  } catch {
    // Storage can be unavailable for some file:// browser configurations.
  }
}

async function loadNameConfigFromServer() {
  try {
    const response = await fetch(CONFIG_FILE_NAME);
    if (response.ok) mergeNameConfig(await response.json());
  } catch {
    // Direct file opening cannot fetch a sibling config; folder authorization handles that case.
  }
}

// 按顺序尝试多个地址，返回第一个成功读到的文本（失败不抛错，继续下一个）。
async function fetchTextFirst(urls) {
  for (const url of urls) {
    try {
      const response = await fetch(url, { cache: "no-cache" });
      if (response.ok) return { text: await response.text(), url };
    } catch {
      // 跨站/离线/404 都继续试下一个候选地址
    }
  }
  return null;
}

// Hash.csv 统一放在数据仓库的 Data/ 下。网站模式从 ${dataRoot}/Hash.csv 取；
// 本地模式由 loadFromDirectoryHandle() 从已授权的数据文件夹根目录读取。
async function loadHashCatalogFromServer() {
  if (!isWebsiteMode()) return;
  const candidates = [`${websiteDataRootName()}/Hash.csv`];
  const found = await fetchTextFirst(candidates);
  if (found) {
    loadHashCatalog(found.text);
    return;
  }
  console.warn(`Hash.csv 未能加载，已尝试：${candidates.join("、")}`);
  if (dom.searchResult) {
    dom.searchResult.textContent = state.locale === "zh"
      ? `未能读取 Hash.csv（已尝试 ${candidates.join("、")}），实体名与分类暂不可用。`
      : `Could not load Hash.csv (tried ${candidates.join(", ")}); entity names and categories are unavailable.`;
  }
}

async function loadHashCatalogFromDirectory(handle) {
  // 换数据文件夹时先清空旧目录，读不到 Hash.csv 就回退到本次组件里的实体列表。
  state.hashCatalog = [];
  state.hashCatalogByHex = new Map();
  try {
    const fileHandle = await handle.getFileHandle("Hash.csv");
    loadHashCatalog(await (await fileHandle.getFile()).text(), false);
  } catch {
    // 数据文件夹根目录没有 Hash.csv 时，保留组件里的实体列表作为回退。
  }
}

function openHandleDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(HANDLE_DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(HANDLE_STORE_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveFolderHandle(kind, handle) {
  const database = await openHandleDatabase();
  await new Promise((resolve, reject) => {
    const request = database.transaction(HANDLE_STORE_NAME, "readwrite").objectStore(HANDLE_STORE_NAME).put(handle, kind);
    request.onsuccess = resolve;
    request.onerror = () => reject(request.error);
  });
  database.close();
}

async function getSavedFolderHandle(kind) {
  const database = await openHandleDatabase();
  const handle = await new Promise((resolve, reject) => {
    const request = database.transaction(HANDLE_STORE_NAME).objectStore(HANDLE_STORE_NAME).get(kind);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  database.close();
  return handle;
}

async function requestFolderPermission(handle, mode) {
  if ((await handle.queryPermission({ mode })) === "granted") return true;
  return (await handle.requestPermission({ mode })) === "granted";
}

function undatedComponentFileName(prefix) {
  return `${prefix}.json`;
}

function datedComponentFileName(prefix) {
  const date = SITE_CONFIG.patch_date;
  return date ? `${prefix}_${date}.json` : "";
}

function componentFileMatches(prefix, fileName) {
  return fileName === undatedComponentFileName(prefix) || fileName === datedComponentFileName(prefix);
}

// 与网站模式相同：先用没有日期的文件名，没有再使用 patch_date 对应的那一份。
function pickPreferredComponentFile(files, prefix) {
  return files.find((file) => file.name === undatedComponentFileName(prefix))
    || files.find((file) => file.name === datedComponentFileName(prefix))
    || null;
}

function pickComponentFile(files, prefix) {
  const matches = files.filter((file) => componentFileMatches(prefix, file.name));
  const inEntities = matches.filter((file) => (file.webkitRelativePath || "").split(/[/\\]/).includes("entities"));
  const pool = inEntities.length ? inEntities : matches;
  return pickPreferredComponentFile(pool, prefix);
}

async function listDirectoryEntries(handle) {
  const files = [];
  for await (const [name, entry] of handle.entries()) {
    if (entry.kind === "file") files.push({ name, handle: entry });
  }
  return files;
}

async function resolveEntitiesDirectory(handle) {
  const files = await listDirectoryEntries(handle);
  const prefixes = Object.values(DATA_FILES);
  if (prefixes.some((prefix) => files.some((file) => componentFileMatches(prefix, file.name)))) return handle;
  try {
    return await handle.getDirectoryHandle("entities");
  } catch {
    return handle;
  }
}

async function readComponentPayloads(files) {
  const missing = [];
  const used = [];
  const payloads = [];
  for (const prefix of Object.values(DATA_FILES)) {
    const match = pickComponentFile(files, prefix);
    if (!match) {
      missing.push(prefix);
      continue;
    }
    used.push(match.name);
    const blob = match.handle ? await match.handle.getFile() : match;
    payloads.push(JSON.parse(await blob.text()));
  }
  return { missing, used, payloads };
}

// 数据链功能所需：settings 目录的 generated_*_settings 文件（status_effect 文件含两张表）。
const SETTINGS_PREFIXES = [
  "generated_arc_settings", "generated_beam_settings", "generated_damage_settings",
  "generated_explosion_settings", "generated_projectile_settings", "generated_status_effect_settings",
];

function buildSettingsStores(payloads) {
  const stores = new Map();
  payloads.forEach((payload) => {
    const blocks = Array.isArray(payload) ? payload : [payload];
    blocks.forEach((block) => {
      if (!block || typeof block !== "object" || Array.isArray(block)) return;
      Object.entries(block).forEach(([tableName, body]) => {
        if (!body || !Array.isArray(body.items)) return;
        const byId = new Map();
        body.items.forEach((item) => {
          const id = Number(typeNumber(item?.type));
          if (Number.isFinite(id) && id > 0 && !byId.has(id)) byId.set(id, item);
        });
        stores.set(tableName, byId);
      });
    });
  });
  return stores.size ? stores : null;
}

async function loadSettingsStoresFromHandle(rootHandle) {
  let settingsStores = null;
  try {
    const settingsDir = await rootHandle.getDirectoryHandle("settings");
    const files = await listDirectoryEntries(settingsDir);
    const payloads = [];
    for (const prefix of SETTINGS_PREFIXES) {
      const match = pickComponentFile(files, prefix);
      if (!match) continue;
      payloads.push(JSON.parse(await match.handle.getFile().then((blob) => blob.text())));
    }
    settingsStores = buildSettingsStores(payloads);
  } catch {
    // 用户直接选择 entities 文件夹时无法访问 settings；数据链区块自行降级提示。
  }
  state.settingsStores = settingsStores;
}

function pickSettingsFiles(files) {
  const picked = [];
  SETTINGS_PREFIXES.forEach((prefix) => {
    const matches = files.filter((file) => (file.webkitRelativePath || "").split(/[/\\]/).includes("settings") && componentFileMatches(prefix, file.name));
    const chosen = pickPreferredComponentFile(matches, prefix);
    if (chosen) picked.push(chosen);
  });
  return picked;
}

function reportMissingComponentFiles(missing) {
  dom.statusNode.textContent = state.locale === "zh" ? "缺少所需组件 JSON。" : "Required component JSON is missing.";
  dom.statusNode.classList.add("error");
  dom.statusNode.classList.remove("is-loading");
  dom.emptyState.hidden = false;
  setEntityDetailsVisible(false);
  const help = isWebsiteMode()
    ? (state.locale === "zh"
      ? `网站模式从 ${websiteDataRootName()}/entities 读取。文件名可以是组件名.json，或组件名_${SITE_CONFIG.patch_date}.json。`
      : `Website mode reads ${websiteDataRootName()}/entities. Use Component.json or Component_${SITE_CONFIG.patch_date}.json.`)
    : (state.locale === "zh" ? "请选择含 entities、settings、entity_deltas、Hash.csv 的数据目录。文件名可以不带日期。" : "Select a data folder that contains entities, settings, entity_deltas, and Hash.csv. File names may omit the date.");
  dom.emptyState.innerHTML = `<p>${help}</p><p>${state.locale === "zh" ? "缺少" : "Missing"}：${escapeHtml(missing.join("、"))}</p>`;
}

function reportLoadedComponentFiles(used) {
  dom.statusNode.classList.remove("error");
  dom.statusNode.classList.remove("is-loading");
  dom.statusNode.textContent = state.locale === "zh"
    ? `档案已就绪，已匹配 ${used.length} 个组件文件`
    : `Archive ready. Matched ${used.length} component files`;
}

async function loadFromDirectoryHandle(handle) {
  dom.statusNode.classList.add("is-loading");
  dom.statusNode.textContent = state.locale === "zh" ? "正在读取授权的作战档案…" : "Reading authorized archive data…";
  const directory = await resolveEntitiesDirectory(handle);
  const { missing, used, payloads } = await readComponentPayloads(await listDirectoryEntries(directory));
  if (missing.length) {
    reportMissingComponentFiles(missing);
    return;
  }
  await loadHashCatalogFromDirectory(handle);
  loadPayloads(payloads);
  await loadSettingsStoresFromHandle(handle);
  reportLoadedComponentFiles(used);
  if (state.currentHash) renderDataChain(state.currentHash);
}

// 读 web 文件夹里的 hitbox-details.json。只读已存在的文件：选错文件夹时不在别人目录里新建文件。
// 返回 { file } 或 { error }（error 是给界面看的提示文案）。
async function readConfigFile(directoryHandle) {
  try {
    const fileHandle = await directoryHandle.getFileHandle(CONFIG_FILE_NAME);
    return { file: await fileHandle.getFile() };
  } catch (error) {
    if (error.name === "NotFoundError") {
      return {
        error: state.locale === "zh"
          ? `所选文件夹里没有 ${CONFIG_FILE_NAME}，请选择页面所在目录（网站仓库根目录）。`
          : `${CONFIG_FILE_NAME} not found in that folder; choose the page folder (the site repository root).`,
      };
    }
    return { error: state.locale === "zh" ? `读取 ${CONFIG_FILE_NAME} 失败：${error.message}` : `Failed to read ${CONFIG_FILE_NAME}: ${error.message}` };
  }
}

async function chooseConfigDirectory() {
  if (!window.showDirectoryPicker) {
    dom.nameConfigStatus.textContent = state.locale === "zh"
      ? "当前浏览器不支持文件夹写入。请使用 Chrome 或 Edge。"
      : "This browser does not support folder writing. Use Chrome or Edge.";
    return;
  }
  try {
    const directoryHandle = await window.showDirectoryPicker({ mode: "readwrite" });
    const { file, error } = await readConfigFile(directoryHandle);
    if (error) {
      // 不授权、不落盘、不建文件：换一个正确的文件夹再试。
      dom.nameConfigStatus.textContent = error;
      return;
    }
    state.configDirectoryHandle = directoryHandle;
    await saveFolderHandle("config", directoryHandle);
    if (file.size) mergeNameConfig(JSON.parse(await file.text()));
    dom.saveHitboxConfig.disabled = false;
    dom.nameConfigStatus.textContent = state.locale === "zh"
      ? "已授权 web 文件夹；可以保存部位名称配置。"
      : "web folder authorized; zone name configuration can now be saved.";
    if (dom.select.value) selectEntity(dom.select.value);
  } catch (error) {
    if (error.name !== "AbortError") {
      dom.nameConfigStatus.textContent = state.locale === "zh" ? `文件夹授权失败：${error.message}` : `Folder access failed: ${error.message}`;
    }
  }
}

async function chooseEntitiesDirectory() {
  if (!window.showDirectoryPicker) return dom.folderInput.click();
  try {
    state.entitiesDirectoryHandle = await window.showDirectoryPicker({ mode: "read" });
    await saveFolderHandle("entities", state.entitiesDirectoryHandle);
    // 数据文件夹同时供原始数据视图使用，选一次两处生效。
    await saveFolderHandle("raw", state.entitiesDirectoryHandle);
    rememberRawRoot(state.entitiesDirectoryHandle);
    await loadFromDirectoryHandle(state.entitiesDirectoryHandle);
  } catch (error) {
    if (error.name !== "AbortError") {
      dom.statusNode.classList.remove("is-loading");
      dom.statusNode.textContent = state.locale === "zh" ? `读取数据文件夹失败：${error.message}` : `Failed to read data folder: ${error.message}`;
    }
  }
}

async function authorizeSavedFolders() {
  try {
    const [savedEntities, savedConfig] = await Promise.all([getSavedFolderHandle("entities"), getSavedFolderHandle("config")]);
    const savedRaw = await getSavedFolderHandle("raw");
    if (!savedEntities && !savedConfig && !savedRaw) {
      dom.nameConfigStatus.textContent = state.locale === "zh" ? "尚未保存文件夹授权；请先选择数据文件夹和 web 文件夹。" : "No saved folder authorization; select a data folder and the web folder first.";
      return;
    }
    if (savedEntities && await requestFolderPermission(savedEntities, "read")) {
      state.entitiesDirectoryHandle = savedEntities;
      await loadFromDirectoryHandle(savedEntities);
    }
    if (savedConfig && await requestFolderPermission(savedConfig, "readwrite")) {
      // 授权目录里没有配置就跳过（不在那个目录里新建文件）。
      const { file, error } = await readConfigFile(savedConfig);
      if (error) {
        dom.nameConfigStatus.textContent = error;
      } else {
        state.configDirectoryHandle = savedConfig;
        if (file.size) mergeNameConfig(JSON.parse(await file.text()));
        dom.saveHitboxConfig.disabled = false;
        if (dom.select.value) selectEntity(dom.select.value);
      }
    }
    if (savedRaw && await requestFolderPermission(savedRaw, "read")) rememberRawRoot(savedRaw);
  } catch (error) {
    dom.nameConfigStatus.textContent = state.locale === "zh" ? `授权失败：${error.message}` : `Authorization failed: ${error.message}`;
  }
}

async function saveNameConfig() {
  if (!state.configDirectoryHandle) return chooseConfigDirectory();
  try {
    // 只写已存在的文件，不在目录里新建。
    const fileHandle = await state.configDirectoryHandle.getFileHandle(CONFIG_FILE_NAME);
    const writable = await fileHandle.createWritable();
    await writable.write(`${JSON.stringify(state.nameConfig, null, 2)}\n`);
    await writable.close();
    dom.nameConfigStatus.textContent = state.locale === "zh" ? "部位详情配置已保存到 web/hitbox-details.json。" : "Zone details saved to web/hitbox-details.json.";
  } catch (error) {
    dom.nameConfigStatus.textContent = state.locale === "zh" ? `保存失败：${error.message}` : `Save failed: ${error.message}`;
  }
}

function renderDataVersion() {
  const node = document.querySelector("#data-version");
  if (!node) return;
  const date = SITE_CONFIG.patch_date || "";
  const version = SITE_CONFIG.game_version || "";
  node.textContent = state.locale === "zh"
    ? `数据日期 ${date} · 游戏版本 ${version}`
    : `Patch date ${date} · Game version ${version}`;
}

function applySiteChrome() {
  renderDataVersion();
  document.querySelectorAll(".local-only").forEach((node) => { node.hidden = isWebsiteMode(); });
}

function websiteDataRootName() {
  return String(SITE_CONFIG.dataRoot || "data").replace(/\/$/, "");
}

// 无日期名在前。发布文件用它，成功就不再请求带日期的名字。
// 带日期名用 patch_date 拼出来，方便数据目录里仍是「前缀_日期.json」的导出。
function websiteFileCandidates(directory, fileName) {
  const root = websiteDataRootName();
  const names = [fileName];
  const date = SITE_CONFIG.patch_date;
  const stem = fileName.endsWith(".json") ? fileName.slice(0, -5) : fileName;
  if (date && !/_\d{4}-\d{2}-\d{2}$/.test(stem)) names.push(`${stem}_${date}.json`);
  return names.map((name) => `${root}/${directory}/${name}`);
}

async function fetchFirstWebsiteJson(urls) {
  for (const url of urls) {
    const response = await fetch(url);
    if (response.ok) return response.json();
  }
  return null;
}

async function loadFromWebsite() {
  dom.statusNode.classList.add("is-loading");
  dom.statusNode.textContent = state.locale === "zh" ? "正在读取网站数据…" : "Reading website data…";
  const listed = new Set(SITE_CONFIG.directories?.entities || []);
  const prefixes = Object.values(DATA_FILES);
  const results = await Promise.all(prefixes.map(async (prefix) => {
    const name = `${prefix}.json`;
    if (!listed.has(name)) return { prefix, ok: false };
    const payload = await fetchFirstWebsiteJson(websiteFileCandidates("entities", name));
    return payload ? { prefix, ok: true, payload } : { prefix, ok: false };
  }));
  const missing = results.filter((item) => !item.ok).map((item) => item.prefix);
  if (missing.length) {
    reportMissingComponentFiles(missing);
    return;
  }
  loadPayloads(results.map((item) => item.payload));
  const settingsPayloads = [];
  for (const prefix of SETTINGS_PREFIXES) {
    const payload = await fetchFirstWebsiteJson(websiteFileCandidates("settings", `${prefix}.json`));
    if (payload) settingsPayloads.push(payload);
  }
  state.settingsStores = buildSettingsStores(settingsPayloads);
  reportLoadedComponentFiles(prefixes);
  if (state.currentHash) renderDataChain(state.currentHash);
}

function showWaitingForEntitiesFolder() {
  if (Object.values(state.stores).some((store) => store?.size)) return;
  if (isWebsiteMode()) return;
  dom.statusNode.classList.add("error");
  dom.statusNode.classList.remove("is-loading");
  dom.statusNode.textContent = state.locale === "zh"
    ? "请选择数据文件夹（含 entities、settings、entity_deltas、Hash.csv）。"
    : "Select a data folder (with entities, settings, entity_deltas, and Hash.csv).";
  dom.emptyState.hidden = false;
  setEntityDetailsVisible(false);
  dom.emptyState.innerHTML = state.locale === "zh"
    ? '<p>点击“选择数据文件夹”。页面会按组件名查找 JSON，不用在脚本里写路径；Hash.csv、原始数据视图与数据链也使用同一个文件夹。</p><p>浏览器需要你的明确授权才能读取本地文件。已经授权过时，点“授权最近使用的文件夹”。</p>'
    : '<p>Use “Select data folder”. JSON is matched by component name, so scripts do not store dump paths; Hash.csv, the raw-data view, and the data chain reuse the same folder.</p><p>The browser needs your permission to read local files. If you already granted it, use “Authorize recent folders”.</p>';
}

async function restoreGrantedFolders() {
  try {
    const savedEntities = await getSavedFolderHandle("entities");
    if (savedEntities && (await savedEntities.queryPermission({ mode: "read" })) === "granted") {
      state.entitiesDirectoryHandle = savedEntities;
      await loadFromDirectoryHandle(savedEntities);
    }
  } catch (error) {
    console.error(error);
  }
  try {
    const savedConfig = await getSavedFolderHandle("config");
    if (savedConfig && (await savedConfig.queryPermission({ mode: "readwrite" })) === "granted") {
      const { file, error } = await readConfigFile(savedConfig);
      if (!error) {
        state.configDirectoryHandle = savedConfig;
        if (file.size) mergeNameConfig(JSON.parse(await file.text()));
        dom.saveHitboxConfig.disabled = false;
        if (dom.select.value && !isRawMode()) selectEntity(dom.select.value);
      }
    }
  } catch (error) {
    console.error(error);
  }
}

async function loadFromFolder(files) {
  try {
    dom.statusNode.classList.add("is-loading");
    dom.statusNode.textContent = state.locale === "zh" ? "正在读取本地作战档案…" : "Reading local archive data…";
    const fileList = [...files];
    const { missing, used, payloads } = await readComponentPayloads(fileList);
    if (missing.length) {
      reportMissingComponentFiles(missing);
      return;
    }
    state.hashCatalog = [];
    state.hashCatalogByHex = new Map();
    const hashFile = fileList.find((file) => file.name === "Hash.csv");
    if (hashFile) loadHashCatalog(await hashFile.text(), false);
    loadPayloads(payloads);
    const settingsPayloads = [];
    for (const file of pickSettingsFiles(fileList)) {
      settingsPayloads.push(JSON.parse(await file.text()));
    }
    state.settingsStores = buildSettingsStores(settingsPayloads);
    reportLoadedComponentFiles(used);
    if (state.currentHash) renderDataChain(state.currentHash);
  } catch (error) {
    console.error(error);
    dom.statusNode.textContent = state.locale === "zh" ? "本地 JSON 读取失败。" : "Failed to read local JSON.";
    dom.statusNode.classList.add("error");
    dom.statusNode.classList.remove("is-loading");
    dom.emptyState.hidden = false;
    setEntityDetailsVisible(false);
    dom.emptyState.innerHTML = `<p>${escapeHtml(error.message)}</p>`;
  }
}

/* ---------- 主题：深/浅双主题。手动选择写 localStorage；未选择过则跟随系统变化 ---------- */
const THEME_STORAGE_KEY = "helldivers2-theme";

function storedThemeChoice() {
  try { return localStorage.getItem(THEME_STORAGE_KEY); } catch { return null; }
}

function currentTheme() {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

// 按钮文案显示切换目标（深色下显示「浅色」），随 applyLanguage 刷新。
function refreshThemeToggle() {
  if (dom.themeToggle) dom.themeToggle.textContent = currentTheme() === "dark" ? t("themeToLight") : t("themeToDark");
}

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  refreshThemeToggle();
  scheduleChainWires(); // 连线颜色来自 CSS 变量，主题切换后重画
  scheduleHitboxFit();
}

function toggleTheme() {
  const next = currentTheme() === "dark" ? "light" : "dark";
  try { localStorage.setItem(THEME_STORAGE_KEY, next); } catch { /* file:// 下存储可能不可用 */ }
  setTheme(next);
}

// 图片大图查看：原生 <dialog>，点图打开，Esc/遮罩/✕ 关闭（遮罩与按钮的事件在 app.js 绑定）。
function openImageViewer(src, alt, caption = "") {
  const viewer = document.querySelector(".image-viewer");
  if (!viewer) return;
  const image = viewer.querySelector(".image-viewer-img");
  image.src = src;
  image.alt = alt || "";
  const captionNode = viewer.querySelector(".image-viewer-caption");
  captionNode.textContent = caption;
  captionNode.hidden = !caption;
  viewer.showModal();
}

/* ---------- 哈希 HEX / DEC 显示切换（只影响 kind hash32/hash64/hash32list 与横幅哈希的展示） ---------- */
const HASH_STORAGE_KEY = "helldivers2-hash";
function initHashDisplay() { try { const saved = localStorage.getItem(HASH_STORAGE_KEY); if (saved === "dec" || saved === "hex") state.hashDisplay = saved; } catch { /* file:// 下存储可能不可用 */ } }
function refreshHashToggle() { if (!dom.hashToggle) return; const hex = hashDisplayMode() === "hex"; dom.hashToggle.textContent = hex ? "HEX" : "DEC"; dom.hashToggle.title = state.locale === "zh" ? `哈希显示：${hex ? "十六进制（点击切十进制）" : "十进制（点击切十六进制）"}` : `Hash display: ${hex ? "hex (click for decimal)" : "decimal (click for hex)"}`; }
function toggleHashDisplay() { state.hashDisplay = hashDisplayMode() === "hex" ? "dec" : "hex"; try { localStorage.setItem(HASH_STORAGE_KEY, state.hashDisplay); } catch { /* file:// 下存储可能不可用 */ } refreshHashToggle(); if (state.currentHash) selectEntity(state.currentHash); }

window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", (event) => {
  if (storedThemeChoice()) return;
  setTheme(event.matches ? "light" : "dark");
});