# Blog

使用 Rust 构建的博客与内容服务，提供文章、随笔、分类标签、搜索、媒体、匿名评论和管理后台。服务端与构建工具支持 AMD64 Linux GNU/glibc（`x86_64-unknown-linux-gnu`），Web 使用 React、TypeScript 和 Vite。

## 安装与使用

从 [GitHub Releases](https://github.com/isarmg/blog/releases) 下载 Linux AMD64 安装包及 `SHA256SUMS`，核对后按[部署说明](deploy/linux-x86_64/README.md)安装。初始化和离线检查使用安装包中的 `blog-setup`，服务运行入口为 `blog --root ROOT`。

- [首次运行](docs/getting-started.md)
- [发布内容与管理账号](docs/content-management.md)
- [配置参考](docs/configuration.md)
- [运行与排障](docs/operations.md)

站点头像、公开页统一背景、栏目封面和百宝箱视频在后台配置。图片和视频可上传至实例媒体目录，前端包不包含默认照片或视频。

配置、SQLite 数据库、媒体、日志和临时快照由明确的实例目录 `ROOT` 管理。生产使用 HTTPS、Secure Cookie 和同源检查；本机开发可使用回环 HTTP。管理员密码使用 Argon2id，会话、CSRF、内容权限及匿名提交幂等由服务端验证。日期、时间和日志日界统一使用 UTC。

## 从源码构建

准备 Rust 1.100.0、Node 26.7.0、Linux C 编译工具以及 Python 3.11 或更新版本。在仓库根目录运行下列命令。

```sh
npm --prefix src/web ci
npm --prefix src/web run build
python3 src/tools/check-vendor.py
cargo +1.100.0 build --locked --offline
```

Vite 将 Web 产物写入 `src/web/dist`，Rust 服务在编译时嵌入它们。开发时用 `npm --prefix src/web run dev` 启动 Vite，默认将 `/api` 和 `/media` 转发到 `127.0.0.1:8081`。

Cargo 从 `vendor/` 离线读取 Cargo.lock 锁定的 crates.io 源码。SQLite 通过 `libsqlite3-sys` 随源码编译。Web 第三方依赖由 `src/web/package-lock.json` 锁定。后台组件、浏览器请求代码和共用字体都在 [src/web](src/web) 中直接维护。

服务端位于 `src/server`，应用基础位于 `src/application`，Web 位于 `src/web`，测试位于 `test`。构建工具、开发实例和验证命令见[开发说明](docs/development.md)。项目资料见[文档目录](docs/README.md)。

修改代码遵循根目录的 [Rust 编码规范](AGENTS.md)。

项目使用 [MIT 许可证](LICENSE)。第三方 Rust 依赖的来源记录在 [Cargo.lock](Cargo.lock)，上游许可位于 [vendor/](vendor)。
