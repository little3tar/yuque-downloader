const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');

// ========== 命令行参数 ==========
const args = process.argv.slice(2);
if (args.length < 1) {
  console.error('用法: node scrape_yuque.js <语雀知识库URL> [输出目录]');
  console.error('示例: node scrape_yuque.js https://www.yuque.com/xtdrone/manual_cn ./output');
  process.exit(1);
}

const KB_URL = args[0].replace(/\/$/, '');
const OUTPUT_DIR = path.resolve(args[1] || './yuque-output');

// 从 URL 解析 user 和 repo
const urlMatch = KB_URL.match(/yuque\.com\/([^/]+)\/([^/?#]+)/);
if (!urlMatch) {
  console.error('URL 格式错误，应为: https://www.yuque.com/<用户>/<知识库>');
  process.exit(1);
}
const [, KB_USER, KB_REPO] = urlMatch;
const KB_PATH = `/${KB_USER}/${KB_REPO}`;

// ========== Lake HTML → Markdown ==========
function lakeToMarkdown(html) {
  let md = html;

  md = md.replace(/<\/card>/gi, '');

  // 图片
  md = md.replace(/<card[^>]*name="image"[^>]*value="data:([^"]*)"[^>]*\/?>/gi, (_, encoded) => {
    try {
      const data = JSON.parse(decodeURIComponent(encoded));
      return `\n![${data.name || data.title || ''}](${data.src})\n`;
    } catch { return '\n![图片加载失败]\n'; }
  });

  // 代码块
  md = md.replace(/<card[^>]*name="(?:codeblock|code)"[^>]*value="data:([^"]*)"[^>]*\/?>/gi, (_, encoded) => {
    try {
      const data = JSON.parse(decodeURIComponent(encoded));
      const lang = data.language || data.mode || '';
      return `\n\`\`\`${lang}\n${data.code || data.value || ''}\n\`\`\`\n`;
    } catch { return '\n```\n(代码块解析失败)\n```\n'; }
  });

  // 文件附件
  md = md.replace(/<card[^>]*name="file"[^>]*value="data:([^"]*)"[^>]*\/?>/gi, (_, encoded) => {
    try {
      const data = JSON.parse(decodeURIComponent(encoded));
      return `\n> 📎 附件: [${data.name || '下载'}](${data.src || data.url || ''})\n`;
    } catch { return '\n> 📎 附件链接\n'; }
  });

  // 视频
  md = md.replace(/<card[^>]*name="video"[^>]*value="data:([^"]*)"[^>]*\/?>/gi, (_, encoded) => {
    try {
      const data = JSON.parse(decodeURIComponent(encoded));
      return `\n> 🎬 视频: [${data.name || '播放'}](${data.src || data.origin || data.url || ''})\n`;
    } catch { return '\n> 🎬 视频链接\n'; }
  });

  // 内联引用
  md = md.replace(/<card[^>]*name="yuqueinline"[^>]*value="data:([^"]*)"[^>]*\/?>/gi, (_, encoded) => {
    try {
      const data = JSON.parse(decodeURIComponent(encoded));
      return data.title && data.url ? `[${data.title}](${data.url})` : '';
    } catch { return ''; }
  });

  // 清除其余 card 标签
  md = md.replace(/<card[^>]*\/?>/gi, '');

  // 标题
  md = md.replace(/<h1[^>]*>(.*?)<\/h1>/gi, (_, c) => `\n# ${stripTags(c).trim()}\n`);
  md = md.replace(/<h2[^>]*>(.*?)<\/h2>/gi, (_, c) => `\n## ${stripTags(c).trim()}\n`);
  md = md.replace(/<h3[^>]*>(.*?)<\/h3>/gi, (_, c) => `\n### ${stripTags(c).trim()}\n`);
  md = md.replace(/<h4[^>]*>(.*?)<\/h4>/gi, (_, c) => `\n#### ${stripTags(c).trim()}\n`);

  // 段落
  md = md.replace(/<p[^>]*>(.*?)<\/p>/gi, (_, c) => `${stripTags(c)}\n\n`);

  // 无序列表
  md = md.replace(/<ul[^>]*>(.*?)<\/ul>/gi, (_, c) => {
    const items = [];
    c.replace(/<li[^>]*>(.*?)<\/li>/gi, (_, li) => {
      items.push(`- ${stripTags(li).trim()}`);
    });
    return '\n' + items.join('\n') + '\n';
  });

  // 有序列表
  md = md.replace(/<ol[^>]*>(.*?)<\/ol>/gi, (_, c) => {
    const items = [];
    let i = 1;
    c.replace(/<li[^>]*>(.*?)<\/li>/gi, (_, li) => {
      items.push(`${i}. ${stripTags(li).trim()}`);
      i++;
    });
    return '\n' + items.join('\n') + '\n';
  });

  // 行内元素
  md = md.replace(/<(strong|b)[^>]*>(.*?)<\/(strong|b)>/gi, '**$2**');
  md = md.replace(/<(em|i)[^>]*>(.*?)<\/(em|i)>/gi, '*$2*');
  md = md.replace(/<code[^>]*>(.*?)<\/code>/gi, '`$1`');
  md = md.replace(/<a[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/gi, '[$2]($1)');
  md = md.replace(/<img[^>]*src="([^"]*)"[^>]*\/?>/gi, '\n![]($1)\n');
  md = md.replace(/<br\s*\/?>/gi, '\n');

  // 移除剩余标签
  md = stripTagsFinal(md);
  md = md.replace(/\n{3,}/g, '\n\n').trim();
  return md;
}

function stripTags(html) {
  return html.replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'").replace(/&nbsp;/g, ' ');
}

function stripTagsFinal(html) {
  return html.replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'").replace(/&nbsp;/g, ' ');
}

async function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// ========== 主流程 ==========
(async () => {
  console.log(`语雀知识库下载器`);
  console.log(`URL: ${KB_URL}`);
  console.log(`输出: ${OUTPUT_DIR}\n`);

  console.log('启动浏览器...');
  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const page = await browser.newPage();
  const base = new URL(KB_URL).origin;

  // ====== Step 1: 访问首页，通过拦截 API 请求获取 book_id ======
  // book_id 只出现在页面发出的 API 请求 URL 中，不在 HTML 正文里
  console.log('正在访问知识库首页...');
  let actualBookId = null;
  page.on('response', (resp) => {
    if (actualBookId) return;
    const m = resp.url().match(/book_id=(\d+)/);
    if (m) actualBookId = m[1];
  });
  await page.goto(KB_URL, { waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(3000);

  if (!actualBookId) {
    console.error('无法发现 book_id。请确认该知识库是公开的。');
    await browser.close();
    process.exit(1);
  }

  console.log(`book_id: ${actualBookId}`);

  // ====== Step 2: 获取文档列表 ======
  console.log('正在获取文档列表...');
  const docsList = await page.evaluate(async (bid) => {
    const resp = await fetch(`/api/docs?book_id=${bid}`);
    return await resp.json();
  }, actualBookId);

  if (!docsList.data || !Array.isArray(docsList.data)) {
    console.error('获取文档列表失败:', JSON.stringify(docsList).substring(0, 200));
    await browser.close();
    process.exit(1);
  }

  const docs = docsList.data.filter(d => d.type === 'Doc');
  console.log(`找到 ${docs.length} 篇文档\n`);

  // ====== Step 3: 创建输出目录 ======
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const imgDir = path.join(OUTPUT_DIR, 'images');
  fs.mkdirSync(imgDir, { recursive: true });

  // ====== Step 4: 逐个下载 ======
  let success = 0, fail = 0;
  const indexEntries = [];

  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    const { slug, title } = doc;
    console.log(`[${i + 1}/${docs.length}] ${title}`);

    try {
      const docData = await page.evaluate(async (s, bid) => {
        const resp = await fetch(
          `/api/docs/${s}?include_contributors=true&include_like=true&include_hits=true&merge_dynamic_data=false&book_id=${bid}`
        );
        return await resp.json();
      }, slug, actualBookId);

      if (!docData.data || !docData.data.content) {
        console.log(`  跳过: 无内容`);
        fail++;
        continue;
      }

      const markdown = lakeToMarkdown(docData.data.content);
      const finalMd = `# ${title}\n\n> 原文链接: ${base}${KB_PATH}/${slug}\n\n---\n\n${markdown}`;

      const safeSlug = slug.replace(/[\\/:*?"<>|]/g, '_');
      const filepath = path.join(OUTPUT_DIR, `${safeSlug}.md`);
      fs.writeFileSync(filepath, finalMd, 'utf-8');

      // 下载图片
      const imgMatches = markdown.match(/!\[.*?\]\((https:\/\/[^)]+)\)/g) || [];
      for (const imgMatch of imgMatches) {
        const urlMatch = imgMatch.match(/\((https:\/\/[^)]+)\)/);
        if (urlMatch) {
          const imgUrl = urlMatch[1];
          const imgName = path.basename(new URL(imgUrl).pathname).substring(0, 100) || `${Date.now()}.png`;
          const imgPath = path.join(imgDir, imgName);
          try {
            const imgResp = await page.evaluate(async (url) => {
              const r = await fetch(url);
              if (!r.ok) return null;
              const blob = await r.blob();
              return new Promise((resolve) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.readAsDataURL(blob);
              });
            }, imgUrl);
            if (imgResp) {
              fs.writeFileSync(imgPath, Buffer.from(imgResp.split(',')[1], 'base64'));
            }
          } catch { /* 图片下载失败不阻塞 */ }
        }
      }

      indexEntries.push({ title, slug, filename: `${safeSlug}.md` });
      success++;
      console.log(`  ✓ ${safeSlug}.md`);

    } catch (err) {
      console.log(`  ✗ ${err.message}`);
      fail++;
    }

    if (i % 5 === 4) await sleep(1000);
  }

  // ====== Step 5: 生成索引 ======
  let indexMd = `# ${KB_USER}/${KB_REPO} 文档\n\n`;
  indexMd += `> 来源: ${KB_URL}\n`;
  indexMd += `> 导出时间: ${new Date().toISOString()}\n`;
  indexMd += `> 共 ${success} 篇文档\n\n## 目录\n\n`;
  for (const e of indexEntries) {
    indexMd += `- [${e.title}](${e.filename})\n`;
  }
  fs.writeFileSync(path.join(OUTPUT_DIR, 'README.md'), indexMd, 'utf-8');

  // ====== Step 6: 报告 ======
  const imgCount = fs.readdirSync(imgDir).length;
  console.log(`\n===== 完成 =====`);
  console.log(`成功: ${success} 篇`);
  console.log(`失败: ${fail} 篇`);
  console.log(`图片: ${imgCount} 张`);
  console.log(`输出: ${OUTPUT_DIR}`);

  await browser.close();
})();
