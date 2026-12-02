# Blog 文档

服务端和构建工具支持 AMD64 Linux GNU/glibc，Web 使用 React、TypeScript 和 Vite。所有日期、时间输入、显示和日志日界统一使用 UTC。

## 安装与使用

| 文档 | 内容 |
| --- | --- |
| [首次运行](getting-started.md) | 获取程序、初始化实例、打开站点 |
| [内容管理](content-management.md) | 发布内容、管理评论和修改管理员账号 |
| [配置参考](configuration.md) | 配置字段、环境变量、实例目录与权限 |
| [生产部署](../deploy/linux-x86_64/README.md) | 安装包校验、systemd、HTTPS 和离线管理 |
| [运行与排障](operations.md) | 就绪检查、日志、备份、登录和提交问题 |
| [数据与请求约定](data-and-request-contracts.md) | 数据库结构、权限、幂等与请求容量 |

## 开发与依赖

| 文档 | 内容 |
| --- | --- |
| [架构](architecture.md) | 入口职责、Rust 业务层与支持范围 |
| [界面样式](web-styles.md) | 后台几何、连续圆角与公开页边界 |
| [开发说明](development.md) | 工具链、离线构建、开发服务、测试和打包 |
| [Rust 编码规范](../AGENTS.md) | 信任边界、领域类型、不变量与错误处理 |
| [Rust 编码指南](rust-coding-guidelines.md) | 类型设计、错误、持久化、并发、测试与项目适配 |
| [测试目录](../test/README.md) | 测试分层、私有单元测试接线和验证命令 |
| [浏览器测试](browser-testing.md) | Node/Playwright 环境、测试入口与覆盖范围 |
| [源码布局与校验](source-layout.md) | 离线解析、更新依赖、源码摘要和许可材料 |
| [依赖文档](dependencies/README.md) | 直接依赖、API 文档和浏览器测试工具 |
| [Cargo 工作区](cargo-workspace.md) | 构建入口、目标及依赖图查看方法 |
| [Rust 依赖来源](rust-dependency-sources.md) | Cargo 锁文件、上游许可证和来源记录 |

项目入口见[仓库首页](../README.md)，许可证见 [LICENSE](../LICENSE)。版本发布说明由 [GitHub Releases](https://github.com/isarmg/blog/releases) 提供。
