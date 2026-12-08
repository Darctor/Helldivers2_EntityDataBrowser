# 生成 assets/images/manifest.js（网页只按这份清单加载图片：没图的实体不产生请求，也没有 404）。
#
# 目录与命名（匹配只看文件名里的「十进制哈希」，子文件夹名只是为了整理，随便起）：
#   entities/<实体英文名>/<哈希>.<扩展名>              实体总览模型图   例  entities/Bile Titan/11407942596984667869.png
#   hitboxes/<实体英文名>/<哈希>_<部位索引>.<扩展名>    部位详情图       例  hitboxes/Bile Titan/11407942596984667869_17.png
#                                                      部位索引 = 受击部位表「索引」列：default 为 0，其余按表里的 1、2、3……
#   icons/<实体英文名>/<哈希>_icon.<扩展名>             图标（战略配备等） 例  icons/Bile Titan/11407942596984667869_icon.png
# 哈希是十进制整数（页面把哈希切到 DEC、以及搜索栏下拉框里显示的就是这个数）。
# 扩展名支持 .png .webp .jpg .jpeg .avif。文件夹名里不要有 Windows 不允许的字符（/ \ : * ? " < > |），如 A/AC-8 写成 A-AC-8。
# 不合规的文件会打印警告并跳过。清单键统一为 0x + 16 位大写十六进制（页面内部用的规范哈希）。
#
# 用法: python assets/images/build_manifest.py   （仅标准库；tools/ 被 git 忽略所以放这里）
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
EXTENSIONS = {".png", ".webp", ".jpg", ".jpeg", ".avif"}
PATTERNS = {
    "entities": re.compile(r"^(?P<hash>\d{1,20})$"),
    "icons": re.compile(r"^(?P<hash>\d{1,20})_icon$"),
    "hitboxes": re.compile(r"^(?P<hash>\d{1,20})_(?P<index>\d+)$"),
}
EXPECTED = {
    "entities": "<十进制哈希>.<ext>",
    "icons": "<十进制哈希>_icon.<ext>",
    "hitboxes": "<十进制哈希>_<部位索引>.<ext>",
}
LEGACY = re.compile(r"0[xX][0-9a-fA-F]{16}|[0-9a-fA-F]{16}")
# Windows 不允许的文件夹名：含 \ / : * ? " < > |、以空格或点结尾、或是保留名（括号、空格、连字符等都可以）
BAD_NAME = re.compile(r'[\\/:*?"<>|]|[ .]$|^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$', re.IGNORECASE)


def scan(group):
    """返回 [(规范哈希键, 部位索引或 None, 相对 assets/images/ 的路径)]，按路径排序。"""
    folder = ROOT / group
    found = []
    if not folder.is_dir():
        return found
    for file in sorted(folder.rglob("*")):
        if file.is_dir() or file.name == ".gitkeep":
            continue
        relative = file.relative_to(ROOT).as_posix()
        for part in file.relative_to(folder).parts[:-1]:
            if BAD_NAME.search(part):
                print(f"  WARN {relative}: folder name '{part}' is not allowed on Windows")
        if file.suffix.lower() not in EXTENSIONS:
            print(f"  skip {relative}: unsupported extension")
            continue
        match = PATTERNS[group].match(file.stem)
        value = int(match.group("hash")) if match else None
        if match is None or value >= 2 ** 64:
            hint = "（旧的十六进制命名已不再支持，请改成十进制哈希）" if LEGACY.search(file.stem) else ""
            print(f"  WARN {relative}: need {EXPECTED[group]}, skipped{hint}")
            continue
        index = str(int(match.group("index"))) if group == "hitboxes" else None
        found.append((f"0x{value:016X}", index, relative))
    return found


def plain_map(group):
    entries = {}
    for key, _, relative in scan(group):
        if key in entries:
            print(f"  WARN {relative}: duplicate hash {key}, keeping {entries[key]}")
            continue
        entries[key] = relative
    return entries


def hitbox_map():
    entries = {}
    for key, index, relative in scan("hitboxes"):
        zones = entries.setdefault(key, {})
        if index in zones:
            print(f"  WARN {relative}: duplicate {key} zone {index}, keeping {zones[index]}")
            continue
        zones[index] = relative
    return entries


def main():
    entities = plain_map("entities")
    icons = plain_map("icons")
    hitboxes = hitbox_map()
    lines = [
        "// 图片清单：由 assets/images/build_manifest.py 生成，普通 <script> 加载（file:// 可用，无 fetch）。",
        "// 键 = 规范实体哈希（0x + 16 位大写十六进制），值 = 相对 assets/images/ 的路径；hitboxes 再按部位索引分（default = 0）。",
        "window.IMAGE_MANIFEST = {",
    ]
    for group, entries in (("entities", entities), ("icons", icons)):
        lines.append(f"  {group}: {{")
        for key in sorted(entries):
            lines.append(f"    {json.dumps(key)}: {json.dumps(entries[key], ensure_ascii=False)},")
        lines.append("  },")
    lines.append("  hitboxes: {")
    for key in sorted(hitboxes):
        lines.append(f"    {json.dumps(key)}: {{")
        for index in sorted(hitboxes[key], key=int):
            lines.append(f"      {json.dumps(index)}: {json.dumps(hitboxes[key][index], ensure_ascii=False)},")
        lines.append("    },")
    lines.append("  },")
    lines.append("};")
    out = ROOT / "manifest.js"
    out.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {out}")
    print(f"  entities: {len(entities)}  icons: {len(icons)}  hitbox zones: {sum(len(v) for v in hitboxes.values())} (entities: {len(hitboxes)})")


if __name__ == "__main__":
    main()
