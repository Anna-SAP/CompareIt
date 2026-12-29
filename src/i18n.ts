import type { NoticeCode } from './core/types'
import type { ParseErrorCode } from './parsers/common'

export type Lang = 'zh' | 'en'

const FORMATS: Record<string, [string, string]> = {
  pdf: ['PDF', 'PDF'], image: ['图片', 'image'], docx: ['Word', 'Word'], doc: ['Word 97–2003', 'Word 97–2003'],
  pptx: ['PowerPoint', 'PowerPoint'], ppt: ['PowerPoint 97–2003', 'PowerPoint 97–2003'], xlsx: ['Excel', 'Excel'],
  xls: ['Excel 97–2003', 'Excel 97–2003'], ods: ['OpenDocument 表格', 'OpenDocument sheet'], odt: ['OpenDocument 文档', 'OpenDocument text'],
  odp: ['OpenDocument 演示', 'OpenDocument slides'], epub: ['EPUB', 'EPUB'], rtf: ['RTF', 'RTF'], html: ['网页', 'HTML'], text: ['纯文本', 'plain text'],
}

const FORCE = { zh: 'PDF 一律按图片识别文字', en: 'Always read PDFs as images' }
type Args = Record<string, string | number>

const zh = {
  tagline: '两个版本，改了哪些词，一眼看出来。',
  versionA: '旧版', versionB: '新版',
  paste: '在这里粘贴文字，或把文件拖进来',
  choose: '选择文件', remove: '移除', swap: '交换两边', compare: '比较', stop: '停止', edit: '换内容',
  tryText: '文字示例', tryScan: '图片版 PDF 示例', tryLabel: '先看看效果：',
  needBoth: '两边都放进内容后就能比较。',
  dropTwo: '松开即可放入。一次放两个文件时，第一个是旧版，第二个是新版。',
  working: { reading: '正在读取', models: '正在下载文字识别模型（约 31 MB，只需一次）', ocr: '正在识别图片里的文字', diff: '正在比对' },
  same: '两个版本的文字完全相同',
  sameOpt: '按当前设置，两个版本没有区别',
  nothing: '两边都没有读到文字',
  noTextIn: (n: string) => `在「${n}」里没有读到文字`,
  changes: (n: number) => `${n} 处改动`,
  words: (n: number) => `${n} 个词`,
  added: '新增', removed: '删除',
  prev: '上一处', next: '下一处',
  split: '左右对照', inline: '合并显示', pages: '原件对照',
  syncScroll: '同步滚动',
  fold: '只看改动附近', unfold: (n: number) => `展开没有改动的 ${n} 段`,
  options: '比对设置',
  ignoreCase: '忽略大小写', ignorePunct: '忽略标点', ignoreWidth: '忽略全角半角和引号样式', compareSpace: '空格和换行也算改动',
  forceOcr: FORCE.zh,
  spaceOnly: (n: number) => `另有 ${n} 处只是空格或换行不同，没有计入。`, showThem: '计入并显示',
  list: '改动清单', doubtful: '可能是识别误差', only: { punct: '标点', space: '空白' },
  more: (n: number) => `再显示 ${n} 处`,
  empty: '（空）', original: '原图',
  notice: {
    ocr: () => '这份文件没有文字层，文字是从图片里识别出来的，个别字可能认错。每处改动旁都附了原图，可以核对。',
    ocrPartial: (a: Args) => `${a.total} 页里有 ${a.n} 页是图片，文字由识别得出，个别字可能认错。`,
    encoding: (a: Args) => `按 ${String(a.encoding).toUpperCase()} 编码读取。如果出现乱码，请换一种：`,
    revisions: () => '文件里有修订记录，按“接受全部修订”后的文字比对。',
    headers: (a: Args) => `每页重复的页眉、页脚和页码没有参与比对（${a.n} 行）。`,
    wrongExt: (a: Args) => `扩展名是 .${a.ext}，内容其实是${fmt('zh', String(a.format))}，已按实际内容读取。`,
    imagesIgnored: (a: Args) => `有 ${a.n} 页带大幅图片，图片里的文字没有参与比对。需要的话，在“比对设置”里打开“${FORCE.zh}”。`,
    scriptUnsupported: () => '不少字识别得没有把握，可能是模型不支持的文字。识别支持中文、日文、英文和多数使用拉丁字母的语言。',
    formulas: () => '表格里有公式，比对的是文件里保存的计算结果，不是公式本身。',
  } as Record<NoticeCode, (a: Args) => string>,
  error: {
    encrypted: '这个文件有密码保护，打不开。请先去掉密码再放进来。',
    damaged: '这个文件读不出来，可能已损坏或没有下载完整。',
    empty: '这个文件是空的（0 字节）。',
    unsupported: '还不支持这种文件。可以先另存为 PDF、Word 或纯文本。',
    binary: '这不是文字文件，也不是支持的文档格式。',
    iwork: '读不了 Pages、Numbers 和 Keynote 文件。请在原应用里导出为 PDF、Word、Excel 或 PowerPoint。',
    oldWord: '这是 Word 95 或更早的格式，读不了。请用 Word 或 LibreOffice 打开后另存为 .docx。',
    imageFormat: '浏览器打不开这种图片（例如 TIFF，或部分浏览器上的 HEIC）。请转成 PNG、JPG 或 PDF。',
    tooLarge: '文件太大了，上限是 200 MB（压缩格式解开后不超过 400 MB）。',
    timeout: '读了一分钟还没读完，已停止。文件可能异常复杂或已损坏。',
    ocrFailed: '文字识别没能完成。可能是模型没下载成功或内存不够，请刷新后再试。',
  } as Record<ParseErrorCode, string>,
  crash: '比对时出错了。请刷新页面再试。',
  formatsTitle: '支持哪些文件',
  formats: [
    ['文字最完整', 'Word（.docx .doc）、PowerPoint（.pptx .ppt）、Excel（.xlsx .xls .xlsb）、WPS（.wps .et .dps）、OpenDocument（.odt .ods .odp）、RTF、EPUB、网页、Markdown、CSV、JSON、XML、字幕、代码等各种纯文本。'],
    ['带文字层的 PDF', '直接读取文字，折行和分页不会算成改动。多栏、表格复杂的版面，段落划分可能和原文不同。'],
    ['扫描件、图片版 PDF、图片（PNG JPG WebP GIF BMP）', '自动识别文字，支持中文、日文、英文和多数使用拉丁字母的语言。两版画面相同的地方不会误报。竖排、手写和很模糊的字可能认错。'],
    ['读不了', 'Pages、Numbers、Keynote，有密码的文件，Word 95 及更早的 .doc，TIFF。'],
  ],
  scope: '只比较文字。图片、字体、颜色、版式的变化不会列出；Word 的批注和自动编号也不参与比对。',
  privacyTitle: '文件不会离开你的设备',
  privacy: '读取、识别和比对都在这个浏览器里完成，没有服务器接收你的内容。识别图片时，页面只会从本站下载识别模型，不会上传图片。',
  source: '源代码', licences: '第三方软件与模型的许可', theme: '切换深浅色', langSwitch: 'English',
  row: (n: number) => `第 ${n} 处`,
  showA: '看旧版', showB: '看新版',
  close: '关闭',
}

type Dict = typeof zh

const en: Dict = {
  tagline: 'Two versions. See at a glance which words changed.',
  versionA: 'Old version', versionB: 'New version',
  paste: 'Paste text here, or drop a file',
  choose: 'Choose a file', remove: 'Remove', swap: 'Swap sides', compare: 'Compare', stop: 'Stop', edit: 'Change input',
  tryText: 'Text example', tryScan: 'Image-only PDF example', tryLabel: 'See how it works:',
  needBoth: 'Add something on both sides to compare.',
  dropTwo: 'Let go to add. With two files, the first is the old version and the second the new one.',
  working: { reading: 'Reading', models: 'Downloading the text recognition models (about 31 MB, once)', ocr: 'Reading text from images', diff: 'Comparing' },
  same: 'The text of both versions is identical',
  sameOpt: 'No differences with the current settings',
  nothing: 'No text was found on either side',
  noTextIn: (n) => `No text was found in “${n}”`,
  changes: (n) => (n === 1 ? '1 change' : `${n} changes`),
  words: (n) => (n === 1 ? '1 word' : `${n} words`),
  added: 'Added', removed: 'Removed',
  prev: 'Previous change', next: 'Next change',
  split: 'Side by side', inline: 'Merged', pages: 'Original pages',
  syncScroll: 'Scroll together',
  fold: 'Only around changes', unfold: (n) => `Show ${n} unchanged ${n === 1 ? 'paragraph' : 'paragraphs'}`,
  options: 'Settings',
  ignoreCase: 'Ignore upper and lower case', ignorePunct: 'Ignore punctuation', ignoreWidth: 'Ignore full/half width and quote style', compareSpace: 'Count spaces and line breaks as changes',
  forceOcr: FORCE.en,
  spaceOnly: (n) => `${n} more ${n === 1 ? 'place differs' : 'places differ'} only in spaces or line breaks and ${n === 1 ? 'is' : 'are'} not counted.`, showThem: 'Count and show',
  list: 'Changes', doubtful: 'may be a reading error', only: { punct: 'punctuation', space: 'spacing' },
  more: (n) => `Show ${n} more`,
  empty: '(nothing)', original: 'Original',
  notice: {
    ocr: () => 'This file has no text layer. Its text was read from the image, so single characters may be wrong. Each change shows the original picture for checking.',
    ocrPartial: (a: Args) => `${a.n} of ${a.total} pages are images. Their text was recognized, so single characters may be wrong.`,
    encoding: (a: Args) => `Read as ${String(a.encoding).toUpperCase()}. If it looks garbled, pick another encoding:`,
    revisions: () => 'This file has tracked changes. It is compared as if all of them were accepted.',
    headers: (a: Args) => `Headers, footers and page numbers that repeat on every page were left out (${a.n} lines).`,
    wrongExt: (a: Args) => `The extension is .${a.ext}, but the content is ${fmt('en', String(a.format))}. It was read as what it is.`,
    imagesIgnored: (a: Args) => `${a.n} ${a.n === 1 ? 'page has' : 'pages have'} large pictures whose text was not compared. To include it, turn on “${FORCE.en}” in Settings.`,
    scriptUnsupported: () => 'Many characters were hard to read. The recognizer knows Chinese, Japanese, English and most languages in Latin script.',
    formulas: () => 'This sheet has formulas. Their saved results are compared, not the formulas.',
  },
  error: {
    encrypted: 'This file is password-protected. Remove the password and add it again.',
    damaged: 'This file cannot be read. It may be damaged or only partly downloaded.',
    empty: 'This file is empty (0 bytes).',
    unsupported: 'This kind of file is not supported yet. Try saving it as PDF, Word or plain text.',
    binary: 'This is neither text nor a supported document format.',
    iwork: 'Pages, Numbers and Keynote files cannot be read. Export to PDF, Word, Excel or PowerPoint first.',
    oldWord: 'This is a Word 95 or older file, which cannot be read. Open it in Word or LibreOffice and save it as .docx.',
    imageFormat: 'This browser cannot open that image format (TIFF, or HEIC in some browsers). Convert it to PNG, JPG or PDF.',
    tooLarge: 'The file is too large. The limit is 200 MB (400 MB once unpacked).',
    timeout: 'Reading took more than a minute and was stopped. The file may be damaged or unusually complex.',
    ocrFailed: 'Text recognition did not finish. The models may not have downloaded, or memory ran out. Reload and try again.',
  },
  crash: 'Something went wrong while comparing. Reload the page and try again.',
  formatsTitle: 'Supported files',
  formats: [
    ['Complete text', 'Word (.docx .doc), PowerPoint (.pptx .ppt), Excel (.xlsx .xls .xlsb), WPS (.wps .et .dps), OpenDocument (.odt .ods .odp), RTF, EPUB, HTML, Markdown, CSV, JSON, XML, subtitles, code and any other plain text.'],
    ['PDF with a text layer', 'Text is read directly; line wraps and page breaks are not reported. In complex columns and tables, paragraphs may be split differently from the original.'],
    ['Scans, image-only PDFs, pictures (PNG JPG WebP GIF BMP)', 'Text is recognized automatically in Chinese, Japanese, English and most languages in Latin script. Areas that look the same in both versions are never reported. Vertical text, handwriting and blurry print may be misread.'],
    ['Not supported', 'Pages, Numbers, Keynote, password-protected files, .doc from Word 95 or earlier, TIFF.'],
  ],
  scope: 'Only text is compared. Changes to pictures, fonts, colours and layout are not listed, nor are Word comments and automatic numbering.',
  privacyTitle: 'Your files stay on your device',
  privacy: 'Reading, recognition and comparison all happen in this browser; no server receives your content. For images, the page downloads its recognition models from this site and uploads nothing.',
  source: 'Source', licences: 'Third-party licences', theme: 'Switch light and dark', langSwitch: '中文',
  row: (n) => `Change ${n}`,
  showA: 'Old version', showB: 'New version',
  close: 'Close',
}

export function fmt(lang: Lang, format: string): string {
  return FORMATS[format]?.[lang === 'zh' ? 0 : 1] ?? format
}

export const dict = { zh, en }
export type T = Dict
