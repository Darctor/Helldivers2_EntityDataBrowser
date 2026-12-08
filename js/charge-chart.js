/**
 * 武器充能曲线（WeaponChargeComponentData 区块里的「显示充能曲线」按钮）。
 * 自绘 SVG，不依赖任何第三方库：file:// 可用，颜色全部走 CSS 变量，随主题切换。
 *
 * 机制（由数据作者确认）：charge_state_settings 有 3 个时间点 t1 < t2 < t3，分成 4 个阶段：
 *   [0, t1)   武器不能发射；
 *   [t1, t2)  使用第 1 段的射弹类型，倍率从「最小」线性升到 1；
 *   [t2, t3)  使用第 2 段的射弹类型，倍率从 1 线性升到「过充」；
 *   [t3, ∞)   使用第 3 段的射弹类型，倍率保持「过充」。
 * 初速倍率乘射弹的初速；伤害倍率乘伤害（基础 / 耐久）；穿甲倍率乘四个角度的穿甲，结果四舍五入取整。
 * 基础值来自 settings 表里该阶段射弹类型引用的 ProjectileSettings / DamageSettings（与数据链同源）。
 * 与电弧有关的三项倍率（距离、额外分裂、额外连锁）不绘制。
 */
(() => {
const SVG_W = 360;
const SVG_H = 196;
const MARGIN = { left: 46, right: 14, top: 18, bottom: 32 };
const PEN_LABELS = [["穿甲 0-25°", "AP 0-25°"], ["穿甲 25-60°", "AP 25-60°"], ["穿甲 60-80°", "AP 60-80°"], ["穿甲 80-90°", "AP 80-90°"]];
const SEGMENT_CLASSES = ["cc-seg-1", "cc-seg-2", "cc-seg-3"];

function zh() {
  return state.locale === "zh";
}

// 阶段射弹类型为 0 的武器，用同一实体 ProjectileWeaponComponentData 的 projectile_type 代替每个阶段的射弹。
function chargeModel(record, hash) {
  const fallback = parseEnumRef(state.stores.ProjectileWeaponComponentData?.get(hash)?.projectile_type);
  const stages = (record.charge_state_settings || []).map((item) => {
    const own = parseEnumRef(item.projectile_type);
    return { time: Number(item.charge_time), ref: own || fallback, substituted: !own && Boolean(fallback) };
  });
  const valid = stages.filter((stage) => stage.time > 0 && stage.ref);
  if (!state.settingsStores) {
    return { error: zh() ? "未加载 settings 数据，无法取得射弹与伤害的基础值。" : "Settings data is not loaded, so projectile and damage base values are unavailable." };
  }
  if (valid.length !== 3) {
    const noProjectile = stages.some((stage) => stage.time > 0 && !stage.ref);
    const why = noProjectile
      ? (zh() ? "（阶段射弹类型为 0，且本实体的 ProjectileWeapon 组件没有可代替的射弹类型）" : " (stage projectile type is 0 and this entity's ProjectileWeapon component has none to substitute)")
      : "";
    return { error: zh() ? `该武器有 ${valid.length} 个有效充能阶段（需要 3 个），暂不绘制曲线。${why}` : `This weapon has ${valid.length} valid charge stages (3 required); the chart is not drawn.${why}` };
  }
  const projectiles = state.settingsStores.get("ProjectileSettings");
  const damages = state.settingsStores.get("DamageSettings");
  const resolved = valid.map((stage) => {
    const projectile = projectiles?.get(stage.ref.id);
    const damageRef = projectile ? parseEnumRef(projectile.damage_info_type) : null;
    const damage = damageRef ? damages?.get(damageRef.id) : null;
    return { time: stage.time, id: stage.ref.id, projectile, damage, substituted: stage.substituted };
  });
  if (resolved.some((stage) => !stage.projectile || !stage.damage)) {
    return { error: zh() ? "在 settings 里找不到某个充能阶段射弹或其伤害的数据，无法绘制。" : "Projectile or damage data for a charge stage is missing from settings; the chart is not drawn." };
  }
  const multipliers = record.projectile_multipliers || {};
  const pair = (prefix) => ({ min: Number(multipliers[`${prefix}_multiplier_min`]), over: Number(multipliers[`${prefix}_multiplier_overcharge`]) });
  const mult = { speed: pair("speed"), damage: pair("damage"), penetration: pair("penetration") };
  const quantities = [
    { key: "speed", label: zh() ? "初速 (m/s)" : "Muzzle speed (m/s)", mult: "speed", round: false, base: (stage) => Number(stage.projectile.speed) },
    { key: "damage", label: zh() ? "基础伤害" : "Base damage", mult: "damage", round: false, base: (stage) => Number(stage.damage.damage?.[0]) },
    { key: "durable", label: zh() ? "耐久伤害" : "Durable damage", mult: "damage", round: false, base: (stage) => Number(stage.damage.damage?.[1]) },
    ...PEN_LABELS.map((label, index) => ({
      key: `pen${index}`, label: zh() ? label[0] : label[1], mult: "penetration", round: true,
      base: (stage) => Number(stage.damage.armor_penetration_per_angle?.[index]),
    })),
  ];
  return { stages: resolved, times: resolved.map((stage) => stage.time), mult, quantities };
}

// t 所在的阶段：0 不能发射，1/2/3 对应第 1/2/3 段射弹。
function phaseOf(model, t) {
  const [t1, t2, t3] = model.times;
  if (t < t1) return 0;
  if (t < t2) return 1;
  if (t < t3) return 2;
  return 3;
}

function multiplierAt(model, key, t) {
  const { min, over } = model.mult[key];
  const [t1, t2, t3] = model.times;
  const phase = phaseOf(model, t);
  if (phase === 0) return null;
  if (phase === 1) return min + (1 - min) * ((t - t1) / (t2 - t1));
  if (phase === 2) return 1 + (over - 1) * ((t - t2) / (t3 - t2));
  return over;
}

function evaluate(model, quantity, t) {
  const phase = phaseOf(model, t);
  if (phase === 0) return null;
  const multiplier = multiplierAt(model, quantity.mult, t);
  const raw = quantity.base(model.stages[phase - 1]) * multiplier;
  return { phase, multiplier, raw, value: quantity.round ? Math.round(raw) : raw };
}

function niceMax(value) {
  if (!(value > 0)) return 1;
  const exponent = 10 ** Math.floor(Math.log10(value));
  const fraction = value / exponent;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return nice * exponent;
}

function fmt(value) {
  return formatNumber(Number(value.toFixed(3)));
}

function buildChart(model, quantity) {
  const [t1, t2, t3] = model.times;
  const xMax = t3 + Math.max(0.5, t3 * 0.2);
  const plotW = SVG_W - MARGIN.left - MARGIN.right;
  const plotH = SVG_H - MARGIN.top - MARGIN.bottom;
  const sx = (t) => MARGIN.left + (t / xMax) * plotW;
  const samples = [];
  for (let i = 0; i <= 240; i += 1) {
    const t = t1 + ((xMax - t1) * i) / 240;
    const sample = evaluate(model, quantity, Math.min(t, xMax));
    if (sample) samples.push(sample.value);
  }
  const maxSample = Math.max(...samples, 0);
  // 穿甲是整数：纵轴取整数上限、每格 1，避免出现 1.25 这种刻度
  const yMax = quantity.round ? Math.max(2, Math.ceil(maxSample * 1.15)) : niceMax(maxSample * 1.08);
  const sy = (v) => MARGIN.top + plotH - (v / yMax) * plotH;

  const segments = [[t1, t2, 1], [t2, t3, 2], [t3, xMax, 3]].filter(([a, b]) => b > a);
  const paths = [];
  const marks = [];
  segments.forEach(([a, b, phase]) => {
    const index = phase - 1;
    const startValue = evaluate(model, quantity, a).value;
    const endValue = evaluate(model, quantity, b - 1e-9).value;
    let d;
    if (quantity.round) {
      // 四舍五入后的值是阶梯：按细采样逐点画「先水平后垂直」
      const steps = 160;
      let prev = evaluate(model, quantity, a).value;
      d = `M ${sx(a)} ${sy(prev)}`;
      for (let i = 1; i <= steps; i += 1) {
        const t = a + ((b - a) * i) / steps - (i === steps ? 1e-9 : 0);
        const value = evaluate(model, quantity, t).value;
        if (value !== prev) d += ` L ${sx(t)} ${sy(prev)} L ${sx(t)} ${sy(value)}`;
        prev = value;
      }
      d += ` L ${sx(b)} ${sy(prev)}`;
    } else {
      d = `M ${sx(a)} ${sy(startValue)} L ${sx(b)} ${sy(endValue)}`;
    }
    paths.push(`<path class="cc-line ${SEGMENT_CLASSES[index]}" d="${d}"/>`);
    // 区间是左闭右开：左端实心点，右端空心点（最后一段向右延伸，没有右端）
    marks.push(`<circle class="cc-dot ${SEGMENT_CLASSES[index]}" cx="${sx(a)}" cy="${sy(startValue)}" r="3.2"/>`);
    if (phase < 3) marks.push(`<circle class="cc-dot-open ${SEGMENT_CLASSES[index]}" cx="${sx(b)}" cy="${sy(endValue)}" r="3.2"/>`);
  });

  const tickCount = quantity.round && yMax <= 6 ? yMax : 4;
  const yTicks = Array.from({ length: tickCount + 1 }, (_, i) => (yMax * i) / tickCount);
  const grid = yTicks.map((v) => `<line class="cc-grid" x1="${MARGIN.left}" x2="${SVG_W - MARGIN.right}" y1="${sy(v)}" y2="${sy(v)}"/><text class="cc-axis" x="${MARGIN.left - 6}" y="${sy(v) + 3.5}" text-anchor="end">${fmt(v)}</text>`).join("");
  const xTicks = [t1, t2, t3].map((t) => `<line class="cc-boundary" x1="${sx(t)}" x2="${sx(t)}" y1="${MARGIN.top}" y2="${MARGIN.top + plotH}"/><text class="cc-axis" x="${sx(t)}" y="${SVG_H - 12}" text-anchor="middle">${fmt(t)}s</text>`).join("");
  const noFire = `<rect class="cc-nofire" x="${sx(0)}" y="${MARGIN.top}" width="${sx(t1) - sx(0)}" height="${plotH}"/>`;
  const zero = t1 / xMax < 0.06 ? "" : `<text class="cc-axis" x="${sx(0)}" y="${SVG_H - 12}" text-anchor="middle">0</text>`;
  return `<figure class="cc-card" data-key="${quantity.key}">
    <figcaption>${escapeHtml(quantity.label)}<output class="cc-value"></output></figcaption>
    <svg class="cc-svg" viewBox="0 0 ${SVG_W} ${SVG_H}" role="img" aria-label="${escapeHtml(quantity.label)}" data-x-max="${xMax}" data-y-max="${yMax}" data-plot-left="${MARGIN.left}" data-plot-width="${plotW}">
      ${noFire}${grid}${xTicks}${zero}${paths.join("")}${marks.join("")}
      <g class="cc-cross" hidden><line class="cc-cross-line" y1="${MARGIN.top}" y2="${MARGIN.top + plotH}"/><circle class="cc-cross-dot" r="4"/></g>
      <rect class="cc-hit" x="${MARGIN.left}" y="${MARGIN.top}" width="${plotW}" height="${plotH}"/>
    </svg>
  </figure>`;
}

function legendHtml(model) {
  const [t1, t2, t3] = model.times;
  const [s1, s2, s3] = model.stages;
  const mark = (stage) => (stage.substituted ? "*" : "");
  const range = (a, b) => `[${fmt(a)}s, ${b === null ? "∞" : `${fmt(b)}s`})`;
  const rows = zh()
    ? [
      [null, range(0, t1), "武器无法发射"],
      ...(t2 > t1 ? [["cc-seg-1", range(t1, t2), `射弹类型 #${s1.id}${mark(s1)} · 倍率：最小 → 1`]] : []),
      ...(t3 > t2 ? [["cc-seg-2", range(t2, t3), `射弹类型 #${s2.id}${mark(s2)} · 倍率：1 → 过充`]] : []),
      ["cc-seg-3", range(t3, null), `射弹类型 #${s3.id}${mark(s3)} · 倍率保持过充`],
    ]
    : [
      [null, range(0, t1), "Cannot fire"],
      ...(t2 > t1 ? [["cc-seg-1", range(t1, t2), `Projectile #${s1.id}${mark(s1)} · multiplier: min → 1`]] : []),
      ...(t3 > t2 ? [["cc-seg-2", range(t2, t3), `Projectile #${s2.id}${mark(s2)} · multiplier: 1 → overcharge`]] : []),
      ["cc-seg-3", range(t3, null), `Projectile #${s3.id}${mark(s3)} · multiplier stays at overcharge`],
    ];
  return `<ul class="cc-legend">${rows.map(([cls, interval, text]) => `<li><i class="cc-swatch ${cls || "cc-swatch-none"}"></i><b>${escapeHtml(interval)}</b><span>${escapeHtml(text)}</span></li>`).join("")}</ul>`;
}

function renderChargeChart(container, record, hash) {
  const model = chargeModel(record, hash);
  if (model.error) {
    container.innerHTML = `<p class="cc-note is-error">${escapeHtml(model.error)}</p>`;
    return;
  }
  const substituted = model.stages.some((stage) => stage.substituted);
  const subNote = substituted
    ? (zh() ? "带 * 的射弹类型：充能阶段里该项为 0，改用本武器 ProjectileWeapon 组件的射弹类型。" : "Projectile types marked * are 0 in the charge stage and are replaced by the projectile type of this weapon's ProjectileWeapon component.")
    : "";
  const note = (subNote ? `${subNote} ` : "") + (zh()
    ? "穿甲按四舍五入取整；射弹类型在阶段时间点切换，基础值随之变化。曲线按区间画（左闭右开）：实心点是区间起点，空心点是区间终点的极限值。电弧相关的三项倍率不绘制。"
    : "Penetration is rounded to an integer; the projectile type switches at each stage time and the base values change with it. Segments are left-closed, right-open: filled dots mark the start, hollow dots the limit at the end. The three arc-related multipliers are not drawn.");
  const hover = zh() ? "把鼠标移到曲线上查看某一时刻的倍率与数值" : "Move the pointer over a chart to read the multiplier and value at that time";
  container.innerHTML = `${legendHtml(model)}
    <p class="cc-readout" aria-live="polite">${escapeHtml(hover)}</p>
    <div class="cc-grid-wrap">${model.quantities.map((quantity) => buildChart(model, quantity)).join("")}</div>
    <p class="cc-note">${escapeHtml(note)}</p>`;
  const readout = container.querySelector(".cc-readout");
  const cards = [...container.querySelectorAll(".cc-card")];
  const setCross = (t) => {
    cards.forEach((card) => {
      const quantity = model.quantities.find((item) => item.key === card.dataset.key);
      const svg = card.querySelector("svg");
      const cross = svg.querySelector(".cc-cross");
      const out = card.querySelector(".cc-value");
      if (t === null) { cross.hidden = true; out.textContent = ""; return; }
      const xMax = Number(svg.dataset.xMax);
      const left = Number(svg.dataset.plotLeft);
      const width = Number(svg.dataset.plotWidth);
      const sample = evaluate(model, quantity, t);
      const x = left + (t / xMax) * width;
      cross.hidden = false;
      cross.querySelector("line").setAttribute("x1", x);
      cross.querySelector("line").setAttribute("x2", x);
      if (!sample) {
        cross.querySelector("circle").setAttribute("cx", -10);
        out.textContent = zh() ? "无法发射" : "cannot fire";
        return;
      }
      const yMax = Number(svg.dataset.yMax);
      const y = MARGIN.top + (SVG_H - MARGIN.top - MARGIN.bottom) * (1 - sample.value / yMax);
      cross.querySelector("circle").setAttribute("cx", x);
      cross.querySelector("circle").setAttribute("cy", y);
      out.textContent = quantity.round ? `${fmt(sample.value)}（${fmt(sample.raw)}）` : fmt(sample.value);
    });
    if (t === null) { readout.textContent = hover; return; }
    const phase = phaseOf(model, t);
    if (phase === 0) { readout.textContent = `t = ${fmt(t)}s · ${zh() ? "武器无法发射" : "cannot fire"}`; return; }
    const m = (key) => fmt(multiplierAt(model, key, t));
    readout.textContent = zh()
      ? `t = ${fmt(t)}s · 射弹类型 #${model.stages[phase - 1].id} · 倍率：初速 ${m("speed")}、伤害 ${m("damage")}、穿甲 ${m("penetration")}`
      : `t = ${fmt(t)}s · projectile #${model.stages[phase - 1].id} · multipliers: speed ${m("speed")}, damage ${m("damage")}, penetration ${m("penetration")}`;
  };
  cards.forEach((card) => {
    const svg = card.querySelector("svg");
    const hit = svg.querySelector(".cc-hit");
    hit.addEventListener("pointermove", (event) => {
      const rect = svg.getBoundingClientRect();
      const viewX = ((event.clientX - rect.left) / rect.width) * SVG_W;
      const xMax = Number(svg.dataset.xMax);
      const t = Math.min(xMax, Math.max(0, ((viewX - MARGIN.left) / Number(svg.dataset.plotWidth)) * xMax));
      setCross(t);
    });
    hit.addEventListener("pointerleave", () => setCross(null));
  });
}

// 事件委托：每次实体切换都会重画区块，按钮和容器是新的（默认隐藏）。
document.addEventListener("click", (event) => {
  const button = event.target.closest?.(".charge-chart-toggle");
  if (!button) return;
  const block = button.closest(".charge-chart-block");
  const container = block.querySelector(".charge-chart");
  const open = container.hidden;
  if (open && !container.dataset.rendered) {
    const record = state.stores.WeaponChargeComponentData?.get(block.dataset.entity);
    if (record) renderChargeChart(container, record, block.dataset.entity);
    container.dataset.rendered = "1";
  }
  container.hidden = !open;
  button.setAttribute("aria-expanded", String(open));
  button.textContent = open ? (zh() ? "隐藏充能曲线" : "Hide charge chart") : (zh() ? "显示充能曲线" : "Show charge chart");
});

// 供组件调用：返回按钮 + 隐藏的容器（点击按钮才计算、绘制）。
window.chargeChartBlockHtml = (hash) => `<div class="charge-chart-block" data-entity="${escapeHtml(hash)}">
  <button type="button" class="charge-chart-toggle" aria-expanded="false">${zh() ? "显示充能曲线" : "Show charge chart"}</button>
  <div class="charge-chart" hidden></div>
</div>`;
})();
