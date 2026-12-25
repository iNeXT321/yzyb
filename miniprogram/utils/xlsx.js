const maxBytes = 700 * 1024;
const invalid = "无法读取工作簿，请另存为未加密的 .xlsx 文件";

function compactWorkbook(size, read) {
  if (size < 22 || size > 100 * 1024 * 1024) throw new Error("请选择 100 MB 以内的 .xlsx 文件");
  const tail = new DataView(read(Math.max(0, size - 65557), Math.min(size, 65557)));
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error(invalid);
  const count = tail.getUint16(end + 10, true);
  const length = tail.getUint32(end + 12, true);
  const start = tail.getUint32(end + 16, true);
  if (!count || count > 5000 || length > 1024 * 1024 || start + length > size) throw new Error(invalid);

  const directory = new DataView(read(start, length));
  const headers = [];
  const output = new Uint8Array(maxBytes);
  let cursor = 0, offset = 0, expanded = 0;
  function append(bytes) {
    if (offset + bytes.length > maxBytes) throw new Error("表格文字过多，请分成多个文件导入");
    output.set(bytes, offset);
    offset += bytes.length;
  }

  for (let index = 0; index < count; index++) {
    if (directory.getUint32(cursor, true) !== 0x02014b50) throw new Error(invalid);
    const nameLength = directory.getUint16(cursor + 28, true);
    if (nameLength > 1024) throw new Error(invalid);
    const name = String.fromCharCode(...new Uint8Array(directory.buffer, cursor + 46, nameLength));
    const entry = cursor;
    cursor += 46 + nameLength + directory.getUint16(entry + 30, true) + directory.getUint16(entry + 32, true);
    if (!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/sheet\d+\.xml|sharedStrings\.xml|styles\.xml)$/.test(name)) continue;

    const position = directory.getUint32(entry + 42, true);
    const local = new DataView(read(position, 30));
    if (local.getUint32(0, true) !== 0x04034b50 || local.getUint16(6, true) & 1) throw new Error(invalid);
    expanded += directory.getUint32(entry + 24, true);
    const bytes = 30 + local.getUint16(26, true) + local.getUint16(28, true) + directory.getUint32(entry + 20, true);
    if (expanded > 12 * 1024 * 1024 || bytes > maxBytes || headers.length > 36) {
      throw new Error("表格过大，请拆分工作表后导入");
    }
    directory.setUint32(entry + 42, offset, true);
    headers.push(new Uint8Array(directory.buffer, entry, cursor - entry));
    append(new Uint8Array(read(position, bytes)));
  }

  if (!headers.length) throw new Error(invalid);
  const directoryStart = offset;
  headers.forEach(append);
  const footer = new DataView(new ArrayBuffer(22));
  footer.setUint32(0, 0x06054b50, true);
  footer.setUint16(8, headers.length, true);
  footer.setUint16(10, headers.length, true);
  footer.setUint32(12, offset - directoryStart, true);
  footer.setUint32(16, directoryStart, true);
  append(new Uint8Array(footer.buffer));
  return output.slice(0, offset).buffer;
}

module.exports = { compactWorkbook, maxBytes };
