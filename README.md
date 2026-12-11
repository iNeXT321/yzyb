# 程赫配件查询

广州程赫油泵油嘴有限公司的微信小程序。在微信登录后，可按电装号或主机号查询配件，查看适用车型、发动机和外观图片。项目包含原生小程序和微信云托管 Express 服务。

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

1. 使用公司自己的微信小程序，在微信公众平台开通并关联云托管环境。将服务命名为 `chenghe-parts`，容器端口设为 `80`，使用根目录的 `Dockerfile`。
2. 在云托管控制台配置以下环境变量。AppID 必须与导入微信开发者工具的 AppID 一致。
   - `WECHAT_APP_ID`：小程序 AppID。
   - `WECHAT_APP_SECRET`：小程序 AppSecret。
   - `SESSION_SECRET`：至少 32 字节的随机密钥。可用 `node -p "require('node:crypto').randomBytes(32).toString('hex')"` 生成。同一服务的实例应使用相同的密钥。
3. 使用本地代码包发布。在包含已导入目录的项目根目录执行下面的命令，然后上传到云托管。仅使用 GitHub 源码构建，容器会处于目录未导入的状态。
4. 在云托管查看 `/healthz`。返回 `ready: true` 表示已加载配件目录。

```powershell
Compress-Archive -Path Dockerfile,.dockerignore,package.json,package-lock.json,index.js,lib,data -DestinationPath ..\chenghe-parts-cloud.zip -Force
```

## 导入微信开发者工具

1. 导入整个项目目录，将 `project.config.json` 的 `appid` 设置为公司小程序 AppID。
2. 将 `miniprogram/config.js` 的 `envId` 设置为云托管环境 ID，`service` 设置为云托管服务名。
3. 编译后点击「微信一键登录」，用电装号 `095000-5600` 或主机号 `1465A041` 查找配件并打开详情，再用真机预览核对登录、搜索和图片。

小程序通过 `wx.cloud.callContainer` 调用云托管，登录使用 `wx.login` 和微信的凭证校验接口。每个查询和图片接口都检查登录会话。当前登录方式允许能打开小程序的微信用户登录。

本地启动服务时，将 `.env.example` 复制为 `.env` 并填写环境变量，再执行 `npm start`。
