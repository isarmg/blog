# 浏览器验证

准备 Node 26.7.0。在仓库根运行下列命令。

```sh
npm --prefix src/web ci
npm --prefix src/web run build
(cd src/web && npx playwright install --only-shell chromium firefox)
npm --prefix src/web run test:unit
npm --prefix src/web run test:browser
```

页面测试启动 Vite 预览，通过 Playwright 拦截 API 响应。预览默认使用 `src/web/dist`，可设置 `BLOG_WEB_DIST` 指向独立构建目录。测试等待 `html[data-blog-runtime="react"]`，验证页面、表单、语言、异步状态和媒体。共享 HTTP fixture 位于 [browser-fixtures.mjs](../test/browser/browser-fixtures.mjs)。

真实后端冒烟使用静态资源编入 Rust 服务的 debug 程序。构建和运行命令见[开发与验证](development.md#验证)。
