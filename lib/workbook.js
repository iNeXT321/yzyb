const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
const { validate } = require("./products");
const { problem } = require("./store");
const { compactWorkbook, maxBytes } = require("../miniprogram/utils/xlsx");

function text(cell) {
  const value = cell.value;
  if (value == null) return "";
  if (cell.master !== cell) return text(cell.master);
  if (value.formula || value.sharedFormula) {
    if (value.result == null || value.result.error) throw problem("公式没有有效结果，请粘贴为值");
    return String(value.result).trim();
  }
  if (value.error) throw problem("存在 Excel 错误值");
  if (typeof value === "number" && /^0{2,}$/.test(cell.numFmt)) {
    return String(value).padStart(cell.numFmt.length, "0");
  }
  return cell.text.trim();
}

function columns(sheet) {
  const names = new Map();
  sheet.getRow(1).eachCell((cell, column) => {
    const name = text(cell).replace(/\s/g, "");
    if (name) names.set(name, column);
  });
  const find = (...labels) => labels.map(label => names.get(label)).find(Boolean);
  const denso = find("电装号", "产品型号", "型号", "卡特号");
  const oem = find("主机号", "OEM", "OEM号");
  if (!denso && !oem) return null;
  const image = find("外观图片");
  const legacy = denso === 2 && oem === 3 && image && !text(sheet.getCell("A1"));
  return {
    series: find("系列", "产品系列"), category: find("产品类别", "类别", "品名", "产品名称", "分类"),
    denso, oem, image, legacy, modelLabel: find("卡特号") ? "卡特号" : undefined,
    price: find("价格", "价格（元）", "价格(元)", "单价", "单价（元）", "报价"),
    vehicle: find("适用车型", "车型"), engine: find("适用发动机", "发动机"), unit: find("单位"),
  };
}

function readSheet(sheet, sheetIndex, output) {
  if (!sheet.actualRowCount) return;
  const fields = columns(sheet);
  if (!fields) {
    output.errors.push(sheet.name + " 第 1 行未识别到型号表头，已跳过整张表");
    return;
  }
  const before = output.rows.length;
  sheet.eachRow((row, number) => {
    if (number === 1 || !row.hasValues) return;
    const location = sheet.name + " 第 " + number + " 行";
    try {
      const get = column => column ? text(row.getCell(column)) : "";
      if (fields.legacy && get(1).replace(/\s/g, "") === "四线产品") return;
      const identifier = column => column && row.getCell(column).master.row === number ? get(column) : "";
      const denso = identifier(fields.denso), oem = identifier(fields.oem);
      if (!denso && !oem) {
        if (![fields.category, fields.series, fields.unit, fields.price, fields.vehicle, fields.engine].some(get)) return;
        throw problem("缺少产品型号和主机号");
      }
      let price = get(fields.price);
      if (fields.legacy && !fields.price) {
        const quotes = new Set();
        for (let column = fields.image; column <= Math.min(9, row.cellCount); column++) {
          const quote = get(column);
          if (/\d/.test(quote) && (column !== fields.image || /再制造|元|全新/.test(quote))) quotes.add(quote);
        }
        price = [...quotes].join("\n");
      }
      const category = get(fields.category) || (fields.legacy && !fields.modelLabel && get(1));
      const product = validate({
        series: get(fields.series) || (fields.modelLabel && sheet.name === "Sheet1" ? "卡特"
          : fields.legacy && sheet.name === "Sheet2" ? "电装" : sheet.name),
        category: !category || category === "喷油器z" ? (fields.legacy ? "喷油器" : "未分类") : category,
        denso, oem, price, unit: get(fields.unit), vehicle: get(fields.vehicle),
        engine: get(fields.engine), modelLabel: fields.modelLabel,
      });
      output.rows.push({ product, location, sheetIndex, number });
    } catch (error) {
      if (!error.expose) throw error;
      output.errors.push(location + " " + error.message);
    }
  });
  output.sheets.push({ name: sheet.name, count: output.rows.length - before });
}

async function parseWorkbook(buffer) {
  const ExcelJS = require("exceljs");
  const compact = compactWorkbook(buffer.length, (offset, length) => {
    const bytes = buffer.subarray(offset, offset + length);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(compact), {
    ignoreNodes: ["drawing", "picture", "hyperlinks", "tableParts", "dataValidations", "conditionalFormatting"],
  });
  const output = { rows: [], errors: [], sheets: [] };
  workbook.worksheets.forEach((sheet, index) => readSheet(sheet, index + 1, output));
  if (output.rows.length + output.errors.length > 5000) throw problem("一次最多导入 5000 行");
  if (!output.rows.length && !output.errors.length) throw problem("没有产品数据，请先填写模板");
  return output;
}

let parsing = 0;
function uploadedWorkbook(base64) {
  if (typeof base64 !== "string" || base64.length > Math.ceil(maxBytes / 3) * 4) throw problem("请上传有效的 Excel 表格");
  if (parsing >= 2) throw problem("正在处理其他文件，请稍后重试", 429);
  const worker = new Worker(__filename, {
    workerData: base64, resourceLimits: { maxOldGenerationSizeMb: 128 },
  });
  parsing++;
  return new Promise((resolve, reject) => {
    const fail = () => reject(problem("工作簿损坏或过大，请参考模板另存为 .xlsx"));
    const timer = setTimeout(() => { fail(); worker.terminate(); }, 10000);
    worker.once("message", data => data.error ? reject(problem(data.error)) : resolve(data));
    worker.once("error", fail);
    worker.once("exit", () => { clearTimeout(timer); parsing--; fail(); });
  });
}

if (!isMainThread) {
  parseWorkbook(Buffer.from(workerData, "base64")).then(
    data => parentPort.postMessage(data),
    error => parentPort.postMessage({ error: error.expose ? error.message : "无法解析文件，请检查工作表格式" })
  );
} else if (require.main === module) {
  parseWorkbook(require("node:fs").readFileSync(process.argv[2]))
    .then(data => process.stdout.write(JSON.stringify(data)));
}

module.exports = { parseWorkbook, uploadedWorkbook };
