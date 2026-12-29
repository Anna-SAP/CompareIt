# CompareIt

放进两个版本的文字或文件，一眼看出改了哪些词。

**在线使用：https://anna-sap.github.io/CompareIt/**

读取、识别和比对都在你的浏览器里完成。页面的安全策略只允许它访问自己的站点，你的文件不会被上传。

## 能做什么

- **单词级比对。** 中文、日文、泰文没有空格，也按词切分。删除是红底加删除线，新增是绿底加下划线，不靠颜色也能分清。
- **三种看法。** 左右对照、合并显示，PDF 和图片还能直接在原件上标出改动；两份原件会停在同一段内容上一起滚动，取消勾选“同步滚动”就各滚各的。
- **快速定位。** 改动总数、改动清单、窗口右缘的位置条，按 `N` / `P` 跳到下一处 / 上一处。没有改动的段落默认收起。
- **少误报。** 折行、分页、重复的页眉页脚不算改动；只是空格或换行不同时单独提示。大小写、标点、全角半角可以选择忽略。
- 深色模式、手机宽度、中英文界面。

## 支持的文件

按文件内容判断格式，扩展名写错也能读。

| 类型 | 格式 | 说明 |
| --- | --- | --- |
| Word | .docx .docm .dotx .doc .dot | 正文、表格、脚注、文本框、页眉页脚。修订按“全部接受”处理。.doc 支持 Word 97 及以后 |
| PowerPoint | .pptx .ppsx .ppt .pps | 按放映顺序读取，包括备注。.ppt 的表格按单元格逐个列出 |
| Excel | .xlsx .xlsm .xlsb .xls | 比对单元格显示的内容，公式取已保存的结果 |
| WPS | .wps .et .dps | 与 Office 97–2003 同格式的文件 |
| OpenDocument | .odt .ods .odp | |
| PDF | 带文字层 | 直接读取文字 |
| PDF | 扫描件、图片版 | 自动识别文字，见下 |
| 图片 | .png .jpg .webp .gif .bmp | 自动识别文字。.avif .heic 取决于浏览器 |
| 其他 | .rtf .epub .html .md .txt .csv .json .xml .srt 和各种代码 | 自动判断 UTF-8、GB18030、Big5、Shift_JIS、EUC-KR、UTF-16 等编码，判断错了可以手动改 |

**读不了：** Pages / Numbers / Keynote，有密码的文件，Word 95 及更早的 .doc，TIFF。单个文件上限 200 MB。

**不比较：** 图片内容、字体、颜色、版式，Word 批注和自动编号。

### 图片里的文字

没有文字层的页面用 PP-OCRv6 识别，支持中文、日文、英文和多数使用拉丁字母的语言。第一次使用时从本站下载约 31 MB 模型。识别会出错，所以：

- 两个版本里画面相同的部分直接沿用同一个识别结果，不会因为两次识别不一致而误报；
- 文字相同但折行不同时，识别结果不一样的字会再比一次字形；
- 每处改动旁都附上原图，把握不大的标为“可能是识别误差”；
- 紧挨中日文的半角标点统一按全角处理，所以图片里标点的全角半角之差不会报告。

竖排、手写、明显倾斜或很模糊的文字容易认错。

## 本地运行

需要 Node.js 22 或更新版本。

```bash
npm install
npm run dev
```

第一次运行会从 PyPI 下载 RapidOCR 3.10.1 的安装包，核对 SHA-256 后取出识别模型。

```bash
npm test                          # 单元测试
npm run build                     # 类型检查并构建到 dist/
npx playwright install chromium
npm run e2e                       # 浏览器测试
```

## 部署

推送到 `main` 后，GitHub Actions 依次构建、测试、发布到 `gh-pages` 分支，再对线上页面跑一遍同样的浏览器测试。

## 代码结构

| 目录 | 内容 |
| --- | --- |
| `src/core` | 分词、Myers 比对、把结果整理成便于阅读的改动 |
| `src/parsers` | 各种文档格式 |
| `src/pdf` | PDF 文字层和页面绘制 |
| `src/ocr` | 图片文字识别、画面比对、版面还原 |
| `src/ui` | 界面 |
| `tests/fixtures` | 测试文件，内容都是编的。Office 文件由 `src/make-office-fixtures.py` 和 LibreOffice 生成，扫描件由 `scripts/make-samples.mjs` 生成 |

Excel 文件用 SheetJS 0.18.5 读取。这个版本有已公开的原型污染和正则拒绝服务问题（npm 上没有更新的版本），因此每个文件都在单独的一次性 Worker 里解析，禁止改动共享原型，并有一分钟的时限。

第三方软件和模型的许可见部署页面上的 [third-party.txt](https://anna-sap.github.io/CompareIt/third-party.txt)。

---

**English.** CompareIt shows which words changed between two versions of a text or document. It reads Word, PowerPoint, Excel, WPS, OpenDocument, PDF, EPUB, RTF, HTML, Markdown, plain text and images, including image-only PDFs through on-device text recognition. Everything runs in the browser. Switch the interface to English at the top right.
