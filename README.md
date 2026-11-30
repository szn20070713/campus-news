# 西译快讯

把学校官网、教务处、学生处的**公开**新闻和通知，每天自动抓一次，生成一个能直接看的静态页面。

- 只读公开网页，不登录、不碰任何账号、不存任何个人信息
- 只放标题和链接，点进去是原文
- 一个 `index.html`，不需要数据库、不需要框架、不需要 `npm install`

## 跑一次

```bash
node campus-news/build.mjs
```

需要 Node 18 以上（用的是内置 `fetch`）。输出：

- `campus-news/index.html` —— 给人看的页面
- `campus-news/data.json` —— 抓到的原始条目，方便以后做别的

## 抓的是什么

| 来源 | 地址 | 内容 |
| --- | --- | --- |
| 西译新闻 | `www.xafy.edu.cn/xwzx/zhxw.htm` | 学校新闻 |
| 通知公告 | `www.xafy.edu.cn/xwzx/tzgg.htm` | 学校通知 |
| 教务处 | `jwc.xafy.edu.cn` | 教学通知、公示、周报 |
| 学生处 | `xgb.xafy.edu.cn` | 学工动态 |

要加来源，改 `build.mjs` 顶部的 `SOURCES`。如果新站的列表页不写日期，加 `dateFromArticle: true`，它会进文章页读「发布日期」。

## 每天自动更新

**有服务器（阿里云）**：加一条定时任务，让 nginx 指到这个目录，每天早八点跑一次。

```bash
# 1. 把 campus-news 目录放到 /var/www/news
# 2. 确保服务器有 node（node -v 看版本，18 以上）
# 3. 加定时任务
sudo crontab -e
# 写入这一行：每天 07:30 更新
30 7 * * * cd /var/www/news && /usr/bin/node build.mjs >> /var/log/news.log 2>&1
```

nginx 配置（端口故意用 8080，大陆节点 80 要备案）：

```nginx
server {
    listen 8080;
    root /var/www/news;
    index index.html;
    charset utf-8;
    location / { try_files $uri $uri/ /index.html; }
}
```

**没有服务器**：把 `campus-news/` 推到 GitHub，用 Actions 每天跑一次并发布到 Pages：

```yaml
name: news
on:
  schedule: [{ cron: "30 23 * * *" }]   # UTC，对应北京时间 07:30
  workflow_dispatch:
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: node campus-news/build.mjs
      - uses: actions/upload-pages-artifact@v3
        with: { path: campus-news }
      - uses: actions/deploy-pages@v4
```

## 要注意的

- **别抓需要登录的页面**。教务系统、一网通办那些都在登录后面，抓它们既不合规也不稳定。
- 学校网站改版会导致解析失效。真失效了，页面会变空，不会报错刷屏——看 `data.json` 是不是 0 条就知道。
- 抓取频率别太高，一天一次足够。频次高了容易被学校封 IP。
- 页面只是标题索引，版权归原作者，点进去才看全文。

## 现在的状态

56 条，四条来源都通。其中学生处的列表页不写日期，脚本会多开 13 个请求去文章页读「发布日期」，跑一次大约 10 秒。
