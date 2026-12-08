/**
 * 组件注册表：新增组件的唯一接入点。
 *
 * 步骤：
 * 1. 在 js/components/ 新建 <ComponentName>.js，提供 name/file/label/summarize/schema/i18n/render/buildNested。
 *    file 只写 JSON 文件名前缀，不要写目录或日期。
 * 2. 将模块加入下方 COMPONENT_MODULES，并在 index.html 中于 registry.js 之前加入对应 script
 * 3. 在 index.html 增加对应 data-component 区块（可选，sortComponentSections 会自动编号）
 * 4. 在下方 COMPONENT_GROUP_MAP 里登记分组（不登记会落到「其他」组）
 *
 * 页面上的显示顺序只由「分组」决定，和 COMPONENT_MODULES 的书写顺序无关：
 *   - 组与组之间：COMPONENT_GROUP_ORDER 的顺序；
 *   - 同一组内：COMPONENT_GROUP_MAP 里的书写顺序（想让谁靠前，就把它写在前面）；
 *   - 没登记的组件：落到「其他」组，按名字母序排在最后。
 * COMPONENT_MODULES 只是「有哪些组件」的清单（顺序只影响顶部摘要条取值的先后）。
 */
const COMPONENT_MODULES = [
  HealthComponentData,
  HitReactComponentData,
  StatusEffectReceiverComponentData,
  MountComponentData,
  ArcWeaponComponentData,
  BeamWeaponComponentData,
  BombardmentComponentData,
  DamageZoneShieldComponentData,
  DepositComponentData,
  EagleComponentData,
  EnemyPackageComponentData,
  ExplosiveComponentData,
  FactionComponentData,
  InventoryComponentData,
  LoadoutPackageComponentData,
  ProjectileWeaponComponentData,
  WeaponChargeComponentData,
  WeaponDataComponentData,
  WeaponHeatComponentData,
  WeaponMagazineComponentData,
  HellpodRackComponentData,
  MeleeWeaponComponentData,
  ShieldComponentData,
  SprayWeaponComponentData,
  ThrowableComponentData,
  TurretComponentData,
  WeaponReloadComponentData,
  WeaponRoundsComponentData,
  MinefieldComponentData,
  OrbitalAbilityComponentData,
  SensorDangerComponentData,
  SensorEarComponentData,
  SensorEyeComponentData,
];

COMPONENT_MODULES.forEach((module) => {
  registerComponentI18n(module.name, module.i18n);
});

const COMPONENT_REGISTRY = Object.fromEntries(COMPONENT_MODULES.map((module) => [module.name, {
  file: module.file,
  label: module.label,
  summarize: module.summarize,
  schema: module.schema,
  render: module.render,
  buildNested: module.buildNested,
  vitals: module.vitals,
}]));

setComponentLookup(COMPONENT_REGISTRY);

const TABLE_SCHEMAS = Object.fromEntries(COMPONENT_MODULES.map((module) => [module.name, module.schema]));

const DATA_FILES = Object.fromEntries(Object.entries(COMPONENT_REGISTRY).map(([componentName, definition]) => [componentName, definition.file]));

/**
 * 组件分组：实体页顶部的分组 Tab 按这张表归类。
 * 新增组件时在这里登记分组；没登记的组件会落到「其他」组，不会丢。
 * 组顺序即 Tab 顺序（数据链单独一组，由页面区块自带）。
 */
const COMPONENT_GROUP_ORDER = ["survival", "weapon", "strike", "mount", "sense", "other"];
const COMPONENT_GROUP_LABELS = {
  survival: { zh: "生存", en: "Survival" },
  weapon: { zh: "武器", en: "Weapons" },
  strike: { zh: "投送与爆炸", en: "Strikes" },
  mount: { zh: "挂载与装备", en: "Mounts" },
  sense: { zh: "感知·阵营·数据包", en: "Senses" },
  other: { zh: "其他", en: "Other" },
};
const COMPONENT_GROUP_MAP = {
  HealthComponentData: "survival",
  HitReactComponentData: "survival",
  StatusEffectReceiverComponentData: "survival",
  ShieldComponentData: "survival",
  DamageZoneShieldComponentData: "survival",
  WeaponDataComponentData: "weapon",
  WeaponRoundsComponentData: "weapon",
  WeaponMagazineComponentData: "weapon",
  WeaponReloadComponentData: "weapon",
  WeaponHeatComponentData: "weapon",
  WeaponChargeComponentData: "weapon",
  ProjectileWeaponComponentData: "weapon",
  ArcWeaponComponentData: "weapon",
  BeamWeaponComponentData: "weapon",
  SprayWeaponComponentData: "weapon",
  MeleeWeaponComponentData: "weapon",
  ThrowableComponentData: "weapon",
  EagleComponentData: "strike",
  OrbitalAbilityComponentData: "strike",
  BombardmentComponentData: "strike",
  MinefieldComponentData: "strike",
  ExplosiveComponentData: "strike",
  TurretComponentData: "strike",
  MountComponentData: "mount",
  InventoryComponentData: "mount",
  LoadoutPackageComponentData: "mount",
  HellpodRackComponentData: "mount",
  DepositComponentData: "mount",
  SensorDangerComponentData: "sense",
  SensorEarComponentData: "sense",
  SensorEyeComponentData: "sense",
  FactionComponentData: "sense",
  EnemyPackageComponentData: "sense",
};

function componentGroupOf(componentName) {
  return COMPONENT_GROUP_MAP[componentName] || "other";
}
