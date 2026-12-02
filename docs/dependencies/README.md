# 依赖参考

Rust 版本声明集中在[根 Cargo.toml](../../Cargo.toml)。各项目包声明自己需要的特性。锁定版本及来源记录见 [Cargo.lock](../../Cargo.lock)，同步命令见[源码布局与校验](../source-layout.md)。

| 用途 | 主要直接依赖 |
| --- | --- |
| HTTP、异步与日志 | Axum、Hyper、Tower、Tokio、Tracing |
| SQLite 与数据校验 | SQLx、libsqlite3-sys、Serde、Schemars |
| 密码与摘要 | Argon2、HMAC、SHA-2、getrandom |
| Web | React、Vite、TypeScript、Markdown-it、DOMPurify |

构建 Web 资源后可运行 `cargo +1.100.0 doc --locked --offline --workspace`。原生入口为 `target/doc/blog/index.html`。

Web 源码及依赖版本见 [src/web](../../src/web)。后台组件和管理界面直接使用仓库内的源码。Playwright、axe-core 和 cargo-audit 的入口见[测试与审计工具](testing-and-audit-tools.md)。
