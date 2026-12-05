# yake

ya ke's public projects, collected in one repository.

这是 ya ke 的公开项目，集中放在这一个仓库里。

## English

### fabric-lab

A small WebGL cloth playground: pull, rebound, tear, and switch scenes. Open `public/index.html` in a modern browser.

### uake-novel-plugin

A SillyTavern server plugin plus a small user extension that adds a “写小说 / Novel” writing window (continue, rewrite, notes, instructions, and multi-file upload). It is not a standalone app; it is installed into a SillyTavern instance.

### uake-tunnel-retry

A Cloudflare Worker used in front of a SillyTavern (or similar) origin behind Cloudflare Tunnel. It retries transient tunnel and upstream failures (`502/503/504/530`) and shows a Chinese reconnecting page, caches cacheable static assets, and exposes an authenticated OpenAI-compatible relay under `/relay/v1/*`.

### Other repositories

These repositories are already public and are not copied into this repo:

- https://github.com/yakewv/grok-commit
- https://github.com/yakewv/grok-cf-worker
- https://github.com/yakewv/grok-review-action

The personal site https://uake.top will be added later.

## 中文

### fabric-lab

布料实验室。一个小型 WebGL 布料演示，可以拉扯、回弹、撕裂并切换场景。用现代浏览器打开 `public/index.html` 即可。

### uake-novel-plugin

SillyTavern 服务端插件，外加一个小型用户扩展，提供「写小说 / Novel」写作窗口（续写、改写、笔记、指令、多文件上传）。它不是独立应用，需要安装到 SillyTavern 实例里。

### uake-tunnel-retry

放在 Cloudflare Tunnel 之后、SillyTavern（或同类源站）之前的 Cloudflare Worker。它会重试短暂的隧道或上游失败（`502/503/504/530`），并显示中文重连页面；缓存可缓存的静态资源；在 `/relay/v1/*` 提供需要鉴权的 OpenAI 兼容中继。

### 其他仓库

下面这些仓库已经公开，不会复制进本仓库：

- https://github.com/yakewv/grok-commit
- https://github.com/yakewv/grok-cf-worker
- https://github.com/yakewv/grok-review-action

个人站点 https://uake.top 以后再加入。

## License

MIT. See [LICENSE](./LICENSE). Each project directory keeps its own README and LICENSE.
