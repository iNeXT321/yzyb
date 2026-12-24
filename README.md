# 程赫配件查询

广州程赫油泵油嘴有限公司的微信小程序。使用配置好的账号和密码登录后，可按电装号或主机号查询配件，查看适用车型、发动机和外观图片。项目包含原生小程序和微信云托管 Express 服务。

## 导入配件目录

在项目根目录运行，使用 Node.js 22.9+ 和 Python 3.10+。

```powershell
npm ci
python -m pip install -r scripts/requirements.txt
python scripts/import_catalog.py "D:\路径\丰田报价.xlsx"
npm test
```

导入脚本读取报价表包含电装号或主机号的行，并将图片导出为适合微信加载的 JPEG。跨多个产品行的图片在小程序里标记为「报价表同组参考图」。查询支持完整编号、部分编号、常见斜杠缩写以及带连字符或空格的写法，匹配结果按精确、开头匹配、部分匹配排序。

`data/catalog.json` 和 `data/images/` 是部署所需的本地文件。报价表的价格列、原始文件和生成的目录均不入库。更新目录后，重新发布云托管容器以加载数据。

## 部署微信云托管

1. 使用公司自己的微信小程序，在微信公众平台开通并关联云托管环境。服务名须与 `miniprogram/config.js` 一致，容器端口设为 `8080`，使用根目录的 `Dockerfile`。
2. 在云托管控制台配置以下环境变量。同一服务的实例应使用相同的值。
   - `LOGIN_USERNAME`：配件查询账号，支持字母、数字、下划线、连字符和点。
   - `LOGIN_PASSWORD_HASH`：用下方命令生成的密码哈希。
   - `SESSION_SECRET`：至少 32 字节的随机密钥。可用 `node -p "require('node:crypto').randomBytes(32).toString('hex')"` 生成。同一服务的实例应使用相同的密钥。
3. 使用本地代码包发布。在包含已导入目录的项目根目录执行下面的命令，然后上传到云托管。仅使用 GitHub 源码构建，容器会处于目录未导入的状态。
4. 先更新云托管，再发布小程序。通过小程序所用环境和服务调用 `GET /healthz`，核对 `version` 与 `package.json` 一致、`loginMode` 为 `account`、`ready` 为 `true`。单独的 `ready: true` 只能说明目录已加载。
5. 向 `POST /api/login` 发送空 JSON 对象 `{}`，应收到 HTTP 400 和「请输入有效的账号和密码」。如果收到「缺少微信登录凭证」，仍有流量指向旧微信登录服务。请核对环境 ID、服务名、已部署的代码包和流量分配。验证账号登录与配件查询后再提交小程序审核。

在项目根目录使用 PowerShell 7.2 或更新版本生成密码哈希。将输出仅保存到云托管的 `LOGIN_PASSWORD_HASH` 或本地忽略的 `.env`。更换密码时可同时更换 `SESSION_SECRET`，使已有会话失效。

```powershell
Read-Host "登录密码" -MaskInput | node -e "const fs = require('node:fs'); const password = fs.readFileSync(0, 'utf8').replace(/\r?\n$/, ''); require('./lib/auth').hashPassword(password).then(console.log)"
```

```powershell
$version = (Get-Content -Raw package.json | ConvertFrom-Json).version
New-Item -ItemType Directory -Force outputs | Out-Null
tar -a -cf "outputs/chenghe-parts-cloud-$version.zip" Dockerfile .dockerignore package.json package-lock.json index.js lib/auth.js lib/catalog.js data/catalog.json data/images
```

## 导入微信开发者工具

1. 导入整个项目目录，将 `project.config.json` 的 `appid` 设置为公司小程序 AppID。
2. 将 `miniprogram/config.js` 的 `envId` 设置为云托管环境 ID，`service` 设置为云托管服务名。
3. 编译后输入配置的账号和密码，用电装号 `095000-5600` 或主机号 `1465A041` 查找配件并打开详情，再用真机预览核对登录、搜索和图片。

小程序通过 `wx.cloud.callContainer` 调用云托管。服务端校验账号和密码并限制连续失败的登录尝试，每个查询和图片接口都检查登录会话。此前的微信登录会话在升级后失效。

本地启动服务时，将 `.env.example` 复制为 `.env` 并填写环境变量，再执行 `npm start`。
