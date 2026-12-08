const StatusEffectReceiverComponentData = (() => {
const name = "StatusEffectReceiverComponentData";

const schema = {
  zone: [
    { field: "zone", labelPath: `${name}.zone.id`, kind: "value" },
    { field: "type", labelPath: `${name}.zone.type` },
    { field: "min", labelPath: `${name}.zone.min`, kind: "value" },
    { field: "max", labelPath: `${name}.zone.max`, kind: "value" },
    { field: "multiplier", labelPath: `${name}.zone.multiplier`, kind: "percent" },
  ],
  zoneGrouped: [
    { field: "type", labelPath: `${name}.zone.type` },
    { field: "min", labelPath: `${name}.zone.min`, kind: "value" },
    { field: "max", labelPath: `${name}.zone.max`, kind: "value" },
    { field: "multiplier", labelPath: `${name}.zone.multiplier`, kind: "percent" },
  ],
  resistance: [
    { field: "type", labelPath: `${name}.resistance.type` },
    { field: "scale", labelPath: `${name}.resistance.scale`, kind: "value" },
  ],
};

const i18n = {
  zh: {
    zoneHeader: "部位",
    zone: { id: "受击部位 ID", type: "效果类型", min: "最低阈值", max: "最高阈值", multiplier: "伤害倍率" },
    resistance: { type: "效果类型", scale: "持续时间倍率" },
  },
  en: {
    zoneHeader: "Zone",
    zone: { id: "Zone ID", type: "Effect Type", min: "Min Threshold", max: "Max Threshold", multiplier: "Damage Multiplier" },
    resistance: { type: "Effect Type", scale: "Duration Scale" },
  },
};

function toResistanceRows(record) {
  return (record.status_effect_resistances || []).filter((item) => !/SusceptibilityType_None/.test(item.susceptibilities_type || ""))
    .map((item) => ({ type: item.susceptibilities_type, scale: item.duration_scale }));
}

// 两个表格的 type 列都是 StatusEffectSusceptibilityType；取首个非 None 的原始值提取类型名。
function susceptibilityType(record) {
  for (const zone of record.zones || []) {
    const item = (zone.susceptibilities || []).find((entry) => !/SusceptibilityType_None/.test(entry.type || ""));
    if (item) return enumTypeName(item.type);
  }
  const resistance = (record.status_effect_resistances || []).find((entry) => !/SusceptibilityType_None/.test(entry.susceptibilities_type || ""));
  return enumTypeName(resistance?.susceptibilities_type);
}

// 对照同一实体的 HealthComponentData 与 hitbox-details.json，补出部位人工名称（若有）。
function resolveZoneName(entityHash, zoneId) {
  const health = entityHash ? state.stores.HealthComponentData?.get(entityHash) : null;
  if (!health) return "";
  const idText = String(zoneId);
  const matchId = (raw) => {
    const s = text(raw, "");
    return s.includes(" ^_^ ") ? s.split(" ^_^ ", 2)[1] : (/^\d+$/.test(s) ? s : "");
  };
  if (matchId(health.default_damageable_zone_info?.zone_name) === idText) {
    return configuredHitboxDetail("default", "name", "main", entityHash);
  }
  const zones = health.damageable_zones || [];
  for (let i = 0; i < zones.length; i += 1) {
    const raw = zones[i]?.info?.zone_name;
    if (matchId(raw) === idText) {
      const base = text(raw, "").includes(" ^_^ ") ? text(raw, "").split(" ^_^ ", 2)[0] : "";
      return configuredHitboxDetail(i + 1, "name", base, entityHash);
    }
  }
  return "";
}

// 与 createTable 单元格同规则：kind → KIND_FORMATTERS / kindCellClass / 未知枚举悬停提示。
function statusCellHtml({ field, kind = "text" }, row) {
  const raw = row[field];
  const cls = kindCellClass(kind, raw);
  const tip = kind === "enum" && isUnknownEnum(raw) ? ` title="${escapeHtml(unknownEnumTitle(raw))}"` : "";
  return `<td class="column-${field} kind-${kind} ${cls}"${tip}>${escapeHtml(kindFormatter(kind)(raw))}</td>`;
}

// 一块表格：表头与 createTable 相同（枚举列带 col-type 类型徽标）；
// 部位格用 rowspan 只在每段首行出现，continued 表示本块首个部位是从上一块续接的。
function statusTableChunkHtml(columns, rows, entityHash, continued) {
  const header = columns.map(({ field, labelPath, kind = "text", enumType }) => {
    const badge = (typeof enumType === "function" ? enumType(rows) : enumType) || "";
    return `<th class="column-${field} kind-${kind}">${escapeHtml(translate(labelPath))}${badge ? `<span class="col-type" title="${escapeHtml(badge)}">${escapeHtml(badge)}</span>` : ""}</th>`;
  }).join("");
  const body = [];
  rows.forEach((row, index) => {
    const zoneStart = index === 0 || row.zoneId !== rows[index - 1].zoneId;
    let zoneCell = "";
    if (zoneStart) {
      let span = 1;
      while (index + span < rows.length && rows[index + span].zoneId === row.zoneId) span += 1;
      const zoneLabel = state.locale === "zh" ? `部位 ID ${formatHash32(row.zoneId)}` : `Zone ID ${formatHash32(row.zoneId)}`;
      const cont = continued && index === 0
        ? `<span class="status-zone-cont snap-ignore">${state.locale === "zh" ? "（续）" : "(cont.)"}</span>`
        : "";
      const customName = resolveZoneName(entityHash, row.zoneId);
      zoneCell = `<td class="status-zone-cell column-zone" rowspan="${span}"><span class="status-zone-id">${escapeHtml(zoneLabel)}${cont}</span>${customName ? `<span class="status-zone-name">${escapeHtml(customName)}</span>` : ""}</td>`;
    }
    const dataCells = columns.slice(1).map((column) => statusCellHtml(column, row)).join("");
    body.push(`<tr${zoneStart ? ' class="status-zone-start"' : ""}>${zoneCell}${dataCells}</tr>`);
  });
  return `<div class="table-scroll"><table class="status-table"><thead><tr>${header}</tr></thead><tbody>${body.join("")}</tbody></table></div>`;
}

// 全部部位合成一张表（保持 JSON 顺序：部位顺序、部位内行序不变，过滤 None，不折叠不去重不排序）；
// 行数 ≥16 时均衡切成两块并排（前一块多一行），部位允许跨块断开。
function renderZoneTables(record, type, entityHash) {
  const zones = (record.zones || []).map((zone) => ({
    id: zone.damageable_zone_name,
    rows: (zone.susceptibilities || [])
      .filter((item) => !/SusceptibilityType_None/.test(item.type || ""))
      .map((item) => ({ type: item.type, min: item.min_threshold, max: item.max_threshold, multiplier: item.damage_multiplier })),
  })).filter((zone) => zone.rows.length);
  if (!zones.length) return { html: `<div class="no-data">${translate("common.noData")}</div>`, single: false };

  const flat = zones.flatMap((zone) => zone.rows.map((row) => ({ zoneId: zone.id, ...row })));
  const split = Math.ceil(flat.length / 2);
  const chunks = flat.length >= 16 ? [flat.slice(0, split), flat.slice(split)] : [flat];
  const columns = [{ field: "zone", labelPath: `${name}.zoneHeader` }, ...enumColumn(schema.zoneGrouped, "type", type)];
  const tables = chunks.map((rows, index) => statusTableChunkHtml(
    columns, rows, entityHash,
    index > 0 && rows[0].zoneId === chunks[index - 1][chunks[index - 1].length - 1].zoneId,
  )).join("");
  return { html: `<div class="status-zone-tables">${tables}</div>`, single: chunks.length === 1 };
}

return defineComponentView({
  name,
  contentId: "#status-effect-receiver-component-data-content",
  summarize(record) {
    return `${(record.zones || []).length} ${state.locale === "zh" ? "个区域" : "zones"}`;
  },
  schema,
  i18n,
  build(record, hash) {
    const type = susceptibilityType(record);
    const resistances = toResistanceRows(record);
    const zones = renderZoneTables(record, type, hash);
    const resistance = resistances.length
      ? subpanel(state.locale === "zh" ? "状态效果抗性" : "Status Effect Resistance", `<div class="status-resist">${createTable(enumColumn(schema.resistance, "type", type), resistances)}</div>`)
      : "";
    // 只有一块部位表（<16 行）时，抗性表放它右边，省出右侧空白；两块并排时抗性表放下面。
    if (zones.single && resistance) {
      return `<div class="subpanel-pair">${subpanel(state.locale === "zh" ? "部位状态效果" : "Zone Susceptibilities", zones.html)}${resistance}</div>`;
    }
    return zones.html + resistance;
  },
});
})();
