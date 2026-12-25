# 程赫配件查询

广州程赫油泵油嘴有限公司的微信小程序。登录后可按电装号、主机号、系列、类别、车型或发动机搜索，查看报价与图片。工作台支持按系列、类别和报价状态查看记录。统计单位为产品行，同一行的多个型号只计一次。

## 维护产品

- 手动录入时选择或填写系列与类别，电装号、主机号至少填一项。价格可以是金额、区间或报价说明，零元和未报价分别显示。
- 在工作台下载模板，通过微信文档右上角菜单保存或转发。请保留第一行表头，把编号列设为文本以保留前导零。填好后在微信聊天中选择 .xlsx 文件。所有工作表一起预览，确认后才写入。每次最多 5,000 行，原文件不超过 100 MB，精简后的压缩表格不超过 700 KB。
- 按系列、类别及两个编号合并，非空值更新已有资料。空白价格不会清除已有报价。重复编号有歧义、缺少型号或表头无效时，预览会列出跳过原因。若其他人已修改目录，需要重新预览。手机导入仅传表格数据，保留原有配图。
- 首次部署可使用下方脚本同时导入图片。历史丰田报价表的第三表 Sheet2 按新版名称显示为电装，合并价格沿用对应单元格的报价。脚本与在线导入共用解析器。

## 导入配件目录

在项目根目录运行，使用 Node.js 22.9+ 和 Python 3.10+。

```powershell
npm ci
python -m pip install -r scripts/requirements.txt
python scripts/import_catalog.py "D:\路径\丰田报价.xlsx"
npm test
```

导入脚本读取报价表包含电装号或主机号的行，并将图片导出为适合微信加载的 JPEG。跨多个产品行的图片在小程序里标记为「报价表同组参考图」。查询支持完整编号、部分编号、常见斜杠缩写以及带连字符或空格的写法，匹配结果按精确、开头匹配、部分匹配排序。

初始数据和图片保存在 `data/catalog.json` 及 `data/images/`，原表、报价及生成的私有目录均不入 Git。生产环境使用云托管注入的 `MYSQL_ADDRESS`、`MYSQL_USERNAME`、`MYSQL_PASSWORD`，首次启动需有建库建表权限。新增和更新的产品保存在 `chenghe_parts.catalog_changes`，通过版本号防止并发覆盖。日常更新请走小程序，无需重新发布。初始目录 ID 由表序号、行号组成，已有线上修改时不要重排底表。未配置 MySQL 的本地开发服务使用 `data/changes.json`。

## 部署微信云托管

1. 云托管的代码包和 GitHub 自动部署都使用根目录 Dockerfile，健康探测和容器端口统一为 80。容器用 node 用户运行，Node 可执行文件仅增加绑定低端口的能力。服务名须与 miniprogram/config.js 一致。本地直接启动 Node 时默认监听 8080。
2. 在云托管控制台配置以下环境变量。同一服务的实例应使用相同的值。
   - `LOGIN_USERNAME`：配件查询账号，支持字母、数字、下划线、连字符和点。
   - `LOGIN_PASSWORD_HASH`：用下方命令生成的密码哈希。
   - `SESSION_SECRET`：至少 32 字节的随机密钥。可用 `node -p "require('node:crypto').randomBytes(32).toString('hex')"` 生成。同一服务的实例应使用相同的密钥。
3. 首次升级先使用含初始目录的本地代码包。服务先写入全部图片，再保存底表到 chenghe_parts.catalog_assets。后续 GitHub 自动部署直接从 MySQL 读取底表和图片，并叠加线上编辑记录。缺失底表时容器会停止启动，避免空目录接管流量。后续上传的本地包不会替换已有底表。
4. 先更新云托管，再发布小程序。通过小程序所用环境和服务调用 `GET /healthz`，核对 `version` 与 `package.json` 一致、`loginMode` 为 `account`、`ready` 为 `true`。单独的 `ready: true` 只能说明目录已加载。
5. 向 `POST /api/login` 发送空 JSON 对象 `{}`，应收到 HTTP 400 和「请输入有效的账号和密码」。如果收到「缺少微信登录凭证」，仍有流量指向旧微信登录服务。请核对环境 ID、服务名、已部署的代码包和流量分配。验证账号登录与配件查询后再提交小程序审核。

在项目根目录使用 PowerShell 7.2 或更新版本生成密码哈希。将输出仅保存到云托管的 `LOGIN_PASSWORD_HASH` 或本地忽略的 `.env`。更换密码时可同时更换 `SESSION_SECRET`，使已有会话失效。

```powershell
Read-Host "登录密码" -MaskInput | node -e "const fs = require('node:fs'); const password = fs.readFileSync(0, 'utf8').replace(/\r?\n$/, ''); require('./lib/auth').hashPassword(password).then(console.log)"
```

```powershell
$version = (Get-Content -Raw package.json | ConvertFrom-Json).version
New-Item -ItemType Directory -Force outputs | Out-Null
tar -a -cf "outputs/chenghe-parts-cloud-$version.zip" Dockerfile .dockerignore package.json package-lock.json index.js lib miniprogram/utils/xlsx.js data/catalog.json data/images
```

## 导入微信开发者工具

1. 导入整个项目目录，将 `project.config.json` 的 `appid` 设置为公司小程序 AppID。
2. 将 `miniprogram/config.js` 的 `envId` 设置为云托管环境 ID，`service` 设置为云托管服务名。
3. 编译后输入配置的账号和密码，用电装号 `095000-5600` 或主机号 `1465A041` 查找配件并打开详情，再用真机预览核对登录、搜索和图片。

小程序通过 `wx.cloud.callContainer` 调用云托管。服务端校验账号和密码并限制连续失败的登录尝试，每个查询和图片接口都检查登录会话。此前的微信登录会话在升级后失效。

本地启动服务时，将 `.env.example` 复制为 `.env` 并填写环境变量，再执行 `npm start`。
