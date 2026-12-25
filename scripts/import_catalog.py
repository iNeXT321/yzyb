"""Import the Toyota quote workbook into the server's local catalog."""

import argparse
import hashlib
import io
import json
import posixpath
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from collections import defaultdict
from pathlib import Path
from zipfile import ZipFile

from PIL import Image, ImageOps

REL_NS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"


def relationships(archive, part):
    folder, filename = posixpath.split(part)
    rels_path = posixpath.join(folder, "_rels", filename + ".rels")
    if rels_path not in archive.namelist():
        return {}
    rels = ET.fromstring(archive.read(rels_path))
    return {
        rel.attrib["Id"]: (
            target.lstrip("/") if target.startswith("/") else
            posixpath.normpath(posixpath.join(folder, target))
        )
        for rel in rels
        if rel.get("TargetMode") != "External" and (target := rel.get("Target"))
    }


def worksheet_drawings(archive):
    workbook_part = "xl/workbook.xml"
    rels = relationships(archive, workbook_part)
    workbook = ET.fromstring(archive.read(workbook_part))
    for sheet in workbook.findall(".//{*}sheet"):
        part = rels[sheet.attrib[REL_NS + "id"]]
        sheet_xml = ET.fromstring(archive.read(part))
        sheet_rels = relationships(archive, part)
        yield sheet.attrib["name"], [
            sheet_rels[drawing.attrib[REL_NS + "id"]]
            for drawing in sheet_xml.findall("{*}drawing")
        ]


def embed_photo(archive, media_path, destination):
    raw = archive.read(media_path)
    filename = hashlib.sha256(raw).hexdigest()[:16] + ".jpg"
    target = destination / filename
    if not target.exists():
        with Image.open(io.BytesIO(raw)) as source:
            image = ImageOps.exif_transpose(source)
            image.thumbnail((720, 720), Image.Resampling.LANCZOS)
            image = image.convert("RGBA")
            background = Image.new("RGB", image.size, "white")
            background.paste(image, mask=image.getchannel("A"))
            background.save(target, quality=82, optimize=True)
    return filename


def drawing_photos(archive, drawings, products_by_row, destination):
    photos = defaultdict(list)
    for drawing in drawings:
        rels = relationships(archive, drawing)
        for anchor in ET.fromstring(archive.read(drawing)):
            start = anchor.find("{*}from")
            blip = anchor.find("./{*}pic/{*}blipFill/{*}blip")
            if start is None or blip is None:
                continue

            first_row = int(start.findtext("{*}row")) + 1
            end = anchor.find("{*}to")
            last_row = first_row
            if end is not None:
                last_row = int(end.findtext("{*}row")) + 1
                if int(end.findtext("{*}rowOff", "0")) == 0:
                    last_row -= 1

            rows = [
                row for row in products_by_row
                if first_row <= row <= max(first_row, last_row)
            ]
            if not rows:
                continue

            filename = embed_photo(archive, rels[blip.attrib[REL_NS + "embed"]], destination)
            entry = {"file": filename, "shared": len(rows) > 1}
            for row in rows:
                if not any(photo["file"] == filename for photo in photos[row]):
                    photos[row].append(entry)
    return photos


def import_catalog(source, output):
    destination = output / "images"
    destination.mkdir(parents=True, exist_ok=True)
    parser = Path(__file__).resolve().parents[1] / "lib" / "workbook.js"
    parsed = json.loads(subprocess.check_output(["node", str(parser), str(source)]))
    if parsed["errors"]:
        raise ValueError("\n".join(parsed["errors"][:10]))
    sheets = defaultdict(dict)
    for entry in parsed["rows"]:
        index, number = entry["sheetIndex"], entry["number"]
        sheets[index][number] = {"id": f"{index}-{number}", **entry["product"]}
    products = []
    with ZipFile(source) as archive:
        for index, (name, drawings) in enumerate(worksheet_drawings(archive), 1):
            by_row = sheets[index]
            photos = drawing_photos(archive, drawings, by_row, destination)
            priced = sum(bool(row["price"]) for row in by_row.values())
            print(f"{name}: {len(by_row)} 条产品，{priced} 条含价格，{len(photos)} 条含图片")
            for row_number, product in by_row.items():
                product["photos"] = photos[row_number]
                products.append(product)

    if not products:
        raise ValueError("未找到包含型号的产品记录")
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=output, delete=False) as out:
        json.dump(products, out, ensure_ascii=False, indent=2)
        out.write("\n")
    Path(out.name).replace(output / "catalog.json")
    print(f"已导入 {len(products)} 条产品至 {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook", type=Path)
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "data")
    args = parser.parse_args()
    import_catalog(args.workbook, args.output)
