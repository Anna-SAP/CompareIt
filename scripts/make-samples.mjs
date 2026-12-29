// Regenerates the image-only PDF examples in public/examples and the scan
// fixtures in tests/fixtures. All content is invented. Needs a Chromium
// (CHROMIUM=/path/to/chromium, or `npx playwright install chromium`).
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from '@playwright/test'

const text = (v) => ({
  title: '老槐树面馆的一年',
  parts: [
    ['h', '开门的日子'],
    ['p', '三月的第一个周六，面馆在巷口重新开门。老板把旧招牌擦了三遍，挂回原来的位置。第一天来了四十二位客人，汤在下午两点就卖完了。'],
    ['p', v === 'a' ? '菜单只有六样：清汤面、牛肉面、葱油拌面、小馄饨、卤蛋和一碟酸萝卜。' : '菜单只有八样：清汤面、牛肉面、葱油拌面、番茄鸡蛋面、小馄饨、煎饺、卤蛋和一碟酸萝卜。'],
    ['chart', [['3月', 42], ['4月', 58], ['5月', 61], ['6月', 37], ['7月', 25], ['8月', 29]]],
    ['h', '夏天的雨'],
    ['photo', 'linear-gradient(160deg,#7fa8b8 0 35%,#466b63 35% 62%,#2f4a3f 62%)'],
    ['c', '7 月 12 日，雨停之后的巷子'],
    ['p', '七月连着下了九天雨，巷子里积了水，客人少了一半。老板没有关门，每天照样熬汤，把多出来的面送给修路的工人。'],
    ['q', v === 'a' ? '「汤要慢慢熬，日子也是。」' : '「汤要慢慢熬，日子也是，急不来，也停不得。」', '—— 写在厨房的黑板上'],
    ['p', '八月底，隔壁的裁缝铺搬走了，留下两张长桌。现在它们摆在面馆门口，下棋的人比吃面的人还多。'],
    ['h', '学徒小满'],
    ['p', '九月来了一位学徒，名字叫小满。小满第一周只洗碗，第二周学切葱，第三周才碰到面团。老板说，手记住了，嘴就不用讲。'],
    ['photo', 'radial-gradient(circle at 30% 40%,#f2c57c 0 18%,transparent 19%),linear-gradient(#8a4b2f,#5b2f20)'],
    ['c', '小满做的第一碗面'],
    ...(v === 'a' ? [] : [['p', '十一月，小满在街坊的投票里拿到了“最稳的手”，奖品是一双新筷子。']]),
    ['h', '写在年底'],
    ['p', '这一年一共卖出一万一千碗面，打碎了七只碗，修了两次屋顶。明年的愿望很小：换一口新锅，再多留一盏夜里的灯。'],
  ],
})

const html = (v, width = 540) => `<!doctype html><meta charset="utf-8"><style>
body{margin:0;width:${width}px;background:#f7f4ec;color:#2b2a27;font:16px/1.75 "Noto Serif CJK SC","Noto Sans CJK SC","WenQuanYi Zen Hei",sans-serif}
main{padding:36px 30px 48px}h1{font-size:28px;text-align:center;margin:0 0 26px}h2{font-size:20px;border-left:5px solid #3a7d6c;padding-left:10px;margin:34px 0 10px}
p{margin:0 0 12px}.c{font-size:12px;color:#77736a;text-align:center}.photo{height:220px;border-radius:6px;margin:14px 0 6px}
.q{background:#fff;border:1px solid #ddd6c6;border-left:5px solid #3a7d6c;border-radius:6px;padding:12px 16px;margin:14px 0}.q small{color:#77736a;font-size:12px}
.r{display:grid;grid-template-columns:44px 1fr 34px;align-items:center;font-size:13px;gap:8px}.r i{display:block;height:10px;background:#3a7d6c;border-radius:5px}.chart{background:#fff;padding:12px;border-radius:6px;margin:14px 0}
</style><main><h1>${text(v).title}</h1>${text(v)
  .parts.map(([k, x, y]) =>
    k === 'h' ? `<h2>${x}</h2>` : k === 'p' ? `<p>${x}</p>` : k === 'c' ? `<p class="c">${x}</p>` : k === 'q' ? `<div class="q">${x}<br><small>${y}</small></div>`
      : k === 'photo' ? `<div class="photo" style="background:${x}"></div>`
        : `<div class="chart">${x.map(([m, n]) => `<div class="r"><span>${m}</span><i style="width:${n}%"></i><span>${n}</span></div>`).join('')}</div>`)
  .join('')}</main>`

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--no-sandbox'] })
const shoot = async (v, width, dpr, quality) => {
  const page = await browser.newPage({ viewport: { width, height: 800 }, deviceScaleFactor: dpr })
  await page.setContent(html(v, width))
  const h = await page.evaluate(() => document.body.offsetHeight)
  const jpg = await page.screenshot({ type: 'jpeg', quality, fullPage: true })
  await page.close()
  return { jpg, w: width * dpr, h: h * dpr }
}

/** One page holding one JPEG and nothing else. */
function pdf({ jpg, w, h }) {
  const pw = ((w * 72) / 150).toFixed(2)
  const ph = ((h * 72) / 150).toFixed(2)
  const draw = `q ${pw} 0 0 ${ph} 0 0 cm /I Do Q`
  const parts = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${pw} ${ph}]/Resources<</XObject<</I 4 0 R>>>>/Contents 5 0 R>>`,
    [`<</Type/XObject/Subtype/Image/Width ${w}/Height ${h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.length}>>`, jpg],
    [`<</Length ${draw.length}>>`, Buffer.from(draw)],
  ]
  const out = [Buffer.from('%PDF-1.4\n')]
  let size = out[0].length
  const at = []
  const add = (b) => (out.push(b), (size += b.length))
  parts.forEach((p, i) => {
    at.push(size)
    add(Buffer.from(`${i + 1} 0 obj\n${Array.isArray(p) ? p[0] : p}\n`))
    if (Array.isArray(p)) add(Buffer.from('stream\n')), add(p[1]), add(Buffer.from('\nendstream\n'))
    add(Buffer.from('endobj\n'))
  })
  const start = size
  add(Buffer.from(`xref\n0 ${parts.length + 1}\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${parts.length + 1}/Root 1 0 R>>\nstartxref\n${start}\n%%EOF\n`))
  return Buffer.concat(out)
}

mkdirSync('public/examples', { recursive: true })
mkdirSync('tests/fixtures', { recursive: true })
writeFileSync('public/examples/scan-a.pdf', pdf(await shoot('a', 540, 2, 85)))
writeFileSync('public/examples/scan-b.pdf', pdf(await shoot('b', 540, 2, 85)))
// Version B again, set in a narrower column and compressed harder: every line
// breaks elsewhere and no pixel row matches.
writeFileSync('tests/fixtures/scan-b-reflowed.pdf', pdf(await shoot('b', 470, 2, 70)))
writeFileSync('tests/fixtures/scan-a.jpg', (await shoot('a', 540, 2, 60)).jpg)
await browser.close()
