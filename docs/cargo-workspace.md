# Cargo 工作区与构建入口

| 包 | 职责 |
| --- | --- |
| `blog`、`blog-application` | HTTP 服务、业务、SQLite 与静态资源 |
| `blog-setup` | 初始化、离线检查和账号维护 |
| `blog-assets` | 调用 Vite 并绑定原生发行包的资源与源码收据 |

Cargo 使用根 Cargo.lock。可用 `cargo +1.100.0 tree --locked --offline --target x86_64-unknown-linux-gnu` 查看原生依赖。React 与 Vite 使用独立的 npm 锁文件。

项目入口和职责见[架构说明](architecture.md)。
