"""Import the Toyota quote workbook into the server's local catalog."""

import argparse
import hashlib
import io
import json
import posixpath
import tempfile
import xml.etree.ElementTree as ET
from collections import defaultdict
from pathlib import Path
from zipfile import ZipFile

from openpyxl import load_workbook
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


def clean(value):
    return "" if value is None else str(value).strip()


def import_catalog(source, output):
    destination = output / "images"
    destination.mkdir(parents=True, exist_ok=True)
    workbook = load_workbook(source, read_only=True, data_only=True)
    products = []
    try:
        with ZipFile(source) as archive:
            drawings = dict(worksheet_drawings(archive))
            for sheet_index, sheet in enumerate(workbook, 1):
                rows = sheet.iter_rows(values_only=True, min_row=1, max_col=7)
                header = [clean(cell) for cell in next(rows)]
                if header[1:4] != ["电装号", "主机号", "单位"]:
                    raise ValueError(f"{sheet.title} 的表头不符合报价表格式")

                columns = {name: index for index, name in enumerate(header) if name}
                by_row = {}
                for row_number, row in enumerate(rows, 2):
                    denso, oem = clean(row[1]), clean(row[2])
                    if not denso and not oem:
                        continue
                    name = clean(row[0])
                    product = {
                        "id": f"{sheet_index}-{row_number}",
                        "series": sheet.title,
                        "category": "喷油器" if not name or name == "喷油器z" else name,
                        "denso": denso,
                        "oem": oem,
                        "unit": clean(row[3]),
                        "vehicle": clean(row[columns["适用车型"]]) if "适用车型" in columns else "",
                        "engine": clean(row[columns["适用发动机"]]) if "适用发动机" in columns else "",
                    }
                    by_row[row_number] = product

                photos = drawing_photos(archive, drawings[sheet.title], by_row, destination)
                for row_number, product in by_row.items():
                    product["photos"] = photos[row_number]
                    products.append(product)
                print(f"{sheet.title}: {len(by_row)} 条产品，{len(photos)} 条含图片")
    finally:
        workbook.close()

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
