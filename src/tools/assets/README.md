# Blog 构建器

`blog-assets` 调用 Vite 生成 React 静态资源，并用其构建绑定资源摘要的 Rust 服务。先使用 `npm --prefix src/web ci` 准备锁定的 Web 依赖。在仓库根运行下列命令。

```sh
cargo +1.100.0 run --locked --offline -p blog-assets -- build --product-root . --offline
cargo +1.100.0 run --locked --offline -p blog-assets -- server --product-root .   --config blog-assets.json --mode development --offline
```

资源默认发布到 `src/web/dist`，可通过 `--dist` 或 `BLOG_WEB_DIST` 更改。构建器将 Vite 产物写到临时目录，确认源码摘要后再发布。可将 `BLOG_FRONTEND_METADATA_FILE` 指定为已有父目录下的独立绝对路径，获取输入和输出 SHA-256 收据。

`server` 支持 `development`、`candidate` 和 `release`。`--web-only` 只构建 Web，`--rust-only` 使用当前 Web 产物构建服务。候选和发行模式记录 Git 版本，并通过 `verify` 核验资源和二进制。开发热更新和预览由 Vite 提供，参阅[开发说明](../../../docs/development.md)。

原生构建入口协调输入、编译、核验和发布。`source.rs` 记录实际源码和 Git 版本，`compiler.rs` 从 Cargo 输出中选取构建的可执行文件，`receipt.rs` 核对资源清单与二进制内嵌的身份。`artifact.rs` 负责受限读取和收据发布。[原生构建入口](src/server_build/mod.rs)
