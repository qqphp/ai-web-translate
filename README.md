# AI 大模型沉浸式翻译

[简体中文](README.md) · [English](README.en.md)

一款适用于 Chrome 和 Microsoft Edge 的轻量级 Manifest V3 翻译扩展。使用你自己的 OpenAI 兼容 API，在不离开当前页面的情况下完成文本、划词和整页翻译。

![文本翻译与本机历史记录，使用示例数据](docs/assets/translator-zh.png)

## 功能特性

- **独立文本翻译**：打开插件后默认进入“翻译”页，支持源语言、目标语言、字符统计、复制、清空和重新翻译。
- **翻译历史**：成功翻译后在本地保留最近 30 条记录，包括原文、译文、源语言和目标语言。
- **划词翻译**：选中网页文字后，通过右键菜单直接查看译文。按 Esc 关闭浮层。
- **整页翻译**：提取页面中的可见正文，跳过代码、表单控件、可编辑区域、文本框、按钮和隐藏内容。
- **两种展示模式**：支持替换原文和保留原文的双语对照模式。
- **动态内容翻译**：持续监听懒加载或后续插入的页面文本，并追加翻译。
- **批量与并发**：首批最多 10 段，后续每批最多 25 段。每次整页请求的原文预算为 6,000 个 UTF-16 代码单元，超长段落会拆分、按序合并。初始并发 5，按响应情况在 2～8 之间调整。401 或 403 会停止分发后续批次。
- **思考模式**。文本、划词和网页翻译对已适配的 DeepSeek、百炼、硅基流动、智谱、OpenAI 和 OpenRouter 模型默认请求关闭思考。强制思考模型、未识别的模型和自定义中转站沿用服务端默认设置。扩展本身免费，服务商可能收费。
- **请求上限**：一次整页翻译与其自动追加、失败重试共享 200 次请求。面板显示累计用量。用尽后停止监听，可重新右键发起整页翻译。
- **多语言界面**：提供 17 种界面和目标语言，源语言支持自动检测。
- **本地优先**：没有产品后端、广告或遥测，模型配置和翻译历史仅保存在浏览器本地。

## 支持的语言

简体中文、繁体中文、英语、日语、韩语、法语、德语、西班牙语、葡萄牙语、俄语、阿拉伯语、意大利语、泰语、越南语、印尼语、印地语和土耳其语。

## 安装

### 从源码构建

请先安装 Node.js 和 npm，然后执行：

```powershell
npm install
npm run build
```

构建产物位于 `dist` 目录。

### 加载到浏览器

1. 打开 `chrome://extensions` 或 `edge://extensions`。
2. 启用“开发者模式”。
3. 点击“加载已解压的扩展程序”。
4. 选择项目生成的 `dist` 目录。

重新构建后，需要在扩展管理页面重新加载插件；已打开的网页也需要刷新。

## 使用方法

### 1. 配置模型

点击扩展图标，切换到“配置”页并填写：

- 配置名称
- OpenAI 兼容 API 的 Base URL，例如 `https://api.example.com/v1`
- API Key
- 填写 Base URL 和 API Key 后点击“获取模型”，选择必填模型
- 源语言和目标语言
- 翻译模式：替换原文或双语对照

Base URL 必须使用 HTTPS；仅 `localhost`、`127.0.0.1` 和 `[::1]` 允许 HTTP。“测试连接”只发送测试文本 Hello，不保存或切换档案。保存新档案后自动启用。查看其他档案不会切换服务，要切换时用“启用”或翻译页右上方的档案选择器。未保存的表单仅在当前扩展页内暂存，刷新或关闭会丢弃。

官方接口和中转站均可使用，但必须兼容 OpenAI 的 `GET /models` 和 `POST /chat/completions` 格式及 Bearer 鉴权。填写服务商提供的完整 API 前缀，例如 `https://api.openai.com/v1` 或 `https://example.com/openai/v1`；不要填写完整的 `/chat/completions` 请求地址。程序保留路径前缀，不会自动补充 `/v1`。

### 2. 翻译独立文本

打开扩展后默认显示“翻译”页。输入文本并选择语言后点击“翻译”。只有已配置并启用完整模型时，翻译按钮才可使用。

桌面端左右对照显示原文和译文。按 Ctrl + Enter 或 ⌘ + Enter 开始翻译。指定源语言后可以交换语言。编辑原文或更改语言会取消待处理的结果。

下方历史区最多保留最近 30 条成功记录。点选记录可直接查看全文，不请求模型。支持复制、重新翻译、删除单条和清空全部历史。

### 3. 翻译网页

- **划词翻译**：选中文字，右键选择“翻译选中文字”。
- **整页翻译**：在页面空白区域右键选择“翻译此页面”。
- **任务控制**：可收起浮层、取消任务、重试失败项或恢复原文。翻译完成后会继续监听当前页面。选择“停止监听”可保留译文，切换页面地址后停止自动追加。
- **部分翻译失败**。独立标点保留原样。批量译文有缺项时，扩展保留能按编号匹配的译文，只补发缺项。整批无法解析时，会尝试缩小批次。点击“重试失败项”后，如果批量输出仍异常，会逐段请求剩余译文。额外请求可能产生费用，仍计入每页 200 次的上限。

浏览器限制页面无法注入扩展脚本，例如 `chrome://`、`edge://`、其他扩展页面以及 Chrome 应用商店。

## 隐私说明

- 发起整页翻译后，当前页面新增和更新的可见正文也会发送到当前 API，直到停止监听或离开页面。手动输入和选中文字仅在发起对应翻译时发送。
- 项目没有中转服务器或产品后端。
- API Key、模型配置和翻译页最近 30 条成功记录存储在 `chrome.storage.local`，不会通过浏览器同步。
- 网页原文、网页译文和完整 API 请求体不会持久化。
- 不收集遥测、分析数据或使用统计。

更多信息请参阅 [PRIVACY.md](PRIVACY.md)。

## 开源许可证

本项目采用 [MIT 许可证](LICENSE)。版权所有 © 2026 开发阿雷（qqphp）。

## 开发

### 常用命令

```powershell
# 生成并校验国际化资源
npm run generate:i18n

# 运行单元测试
npm test

# 可选的真实浏览器回归，使用临时用户目录和本机模拟接口
python -m pip install playwright
python -m playwright install chromium
npm run test:browser
# 已安装 Microsoft Edge 时也可以运行
npm run test:browser -- --edge

# 监听测试
npm run test:watch

# 类型检查并生成生产构建
npm run build

# 使用真实 OpenAI 兼容 API 测量 1/10/25 段翻译延迟（密钥仅从环境变量读取）
$env:TRANSLATION_API_KEY="your-api-key"; npm run benchmark:translation

# 构建、校验并生成商店发布 ZIP
npm run package:release
```

`npm test` 和 `npm run build` 会自动执行国际化资源生成与校验。

发布包默认生成在 `release/llm-web-translator-<version>.zip`。脚本会核对 `package.json` 和 `public/manifest.json` 的版本号，确保 ZIP 根目录直接包含 `manifest.json`，并输出 SHA-256。相同版本的文件已存在时，可执行 `npm run package:release -- -Force` 覆盖。

### 项目结构

```text
src/
├─ background.ts                 # 后台任务、右键菜单、并发与重试
├─ content.ts                    # 页面文本提取、翻译展示和动态内容监听
├─ options.ts                    # 翻译、配置、历史记录和说明页面
└─ shared/
   ├─ api.ts                     # OpenAI 兼容 API 调用与结果清洗
   ├─ batching.ts                # 页面节点批处理与请求上限
   ├─ i18n.ts                    # 基础语言目录
   ├─ i18n-locales.ts            # 其他语言目录
   ├─ storage.ts                 # 浏览器本地配置存储
   └─ translation-history.ts     # 最近 30 条翻译历史
public/
├─ _locales/                     # 自动生成的浏览器原生国际化资源
└─ manifest.json                 # Manifest V3 配置
docs/assets/                     # README 界面截图及演示
scripts/                         # 国际化、图标、构建校验和发布打包脚本
```

## 国际化维护

国际化文案的唯一维护入口是：

- `src/shared/i18n.ts`：英语、简体中文、繁体中文和日语。
- `src/shared/i18n-locales.ts`：其余 13 种语言。
- `src/shared/ui-messages.ts`：17 种语言的操作反馈、错误和指南。

请勿直接修改 `src/generated/content-locales.ts` 或 `public/_locales`。运行 `npm run generate:i18n` 后，它们会根据统一语言目录自动生成。`public/_locales` 仍然用于扩展名称、描述、工具栏提示和右键菜单等浏览器原生文案。
