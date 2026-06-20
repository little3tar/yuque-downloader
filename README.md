# yuque-downloader

语雀知识库批量下载工具 —— 将语雀公开文档拉取为本地 Markdown 文件。

## 安装

```bash
npm install puppeteer
```

## 使用

```bash
node scripts/scrape_yuque.js <语雀知识库URL> [输出目录]
```

示例：

```bash
node scripts/scrape_yuque.js https://www.yuque.com/xtdrone/manual_cn ./xtdrone-docs
```

## 功能

- 无需登录，支持任意公开知识库
- 保留文档标题、列表、链接、代码块、图片
- 自动下载图片到本地 `images/` 目录
- 生成 `README.md` 索引文件
- Lake Editor 格式完整转换为 Markdown

## 限制

- 仅支持**公开**知识库
- 依赖 Puppeteer（自动捆绑 Chromium，约 300MB）
- 未处理语雀反爬限流（每 5 篇暂停 1 秒）

## 许可

MIT
