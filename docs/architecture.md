# 架构

Blog 的 HTTP 服务和构建工具使用 Rust，Web 使用 React、TypeScript 和 Vite。原生宿主和目标为 `x86_64-unknown-linux-gnu`（AMD64 Linux GNU/glibc）。

## 源码职责

产品与工具源码集中在 `src/`，测试实现与专用输入集中在 `test/`。根 [Cargo.toml](../Cargo.toml) 把服务、应用基础和工具列为 workspace 成员，默认成员是 `blog`、`blog-application` 和 `blog-setup`。

| 目录 | 职责 |
| --- | --- |
| `src/web` | React 页面、Vite 构建、样式与 npm 锁文件 |
| `src/server` | HTTP 路由、公开内容、管理员 API 与服务启动 |
| `src/application` | 配置、认证、会话、SQLite、私有状态、安装合同与资源响应 |
| `vendor` | Cargo.lock 锁定的 crates.io 发布源码 |
| `src/tools/setup` | 离线初始化、实例检查与管理员凭据恢复 |
| `src/tools` | 资源、初始化、打包和来源校验工具 |
| `src/operations` | 发行包构建与暂存入口 |
| `test` | Rust 单元与集成测试、浏览器场景、验证工具和测试数据 |

```mermaid
flowchart LR
  setup[初始化工具] -->|maintenance 特性| server[HTTP 服务与产品维护入口]
  server --> application[认证、存储与生命周期]
  application --> sqlite[SQLite 访问层和内置 C 实现]
  assets[资源构建器] --> vite[Vite 构建]
  react[React 页面与样式] --> vite
  vite -->|静态资源| server
```

Rust 单元测试通过条件模块声明连接到 `test/<组件>/unit/`，保持对原模块私有实现的访问；集成测试由 manifest 显式指定 `test/<组件>/integration/` 中的入口。浏览器场景位于 `test/browser/`，不随生产资源发布。测试入口和运行方法见[测试目录](../test/README.md)。

精确的包、入口与依赖关系见[依赖文档](dependencies/README.md)和[Cargo 构建入口](cargo-workspace.md)。

## 输入与错误边界

代码遵循根目录的 [Rust 编码规范](../AGENTS.md)。HTTP、文件、环境变量、浏览器存储和外部进程是信任边界；内部函数接收已解析的类型，依赖私有字段和调用约定。缺失的内部必需数据属于程序错误，使用明确的不变量断言。

| 边界 | 验证与内部保证 |
| --- | --- |
| 密码输入 | `admin_auth::Password::new` 验证策略，哈希作业接收 `Password`；熵源与哈希运算失败保留错误来源 |
| 实例 ROOT | `server_layout::Layout::new` 验证路径，私有根字段保证派生目录；打开文件时继续验证描述符、权限和身份 |
| HTTP 请求体 | `ContractJson` 在内容接口限制 JSON 格式、大小和读取时长；公开 POST 的容量由单独的中间件控制，持续到处理结束或取消 |
| 内容与媒体写入 | `ShortContent`、`IdempotencyKey`、`MediaUpload` 和 `MediaFilename` 在入口解析约束；写事务中复核会话是否有效，按操作检查分类归属、既有提交收据或媒体引用 |
| 配置文件与环境 | 解码保留具体失败来源，公开错误只携带安全分类和字段路径；缺省值与非法值分开处理 |
| 私有日志 | 打开时验证已有目录与文件并持有排他写锁；后续写入和轮转复用目录描述符、活动文件和字节计数，处理真实 I/O 失败 |
| 浏览器 HTTP 响应 | 合同与模型在解码时验证；栏目来源、错误码和请求 ID 用类型表达，未知合法远端错误码保留原值 |
| 浏览器待确认提交 | 读取存储时校验结构；存储清理失败会阻止覆盖原请求，恢复流程保持幂等 |
| 资源与构建输入 | 清单验证后成为 `VerifiedManifest`，内部读取使用已验证路径；构建模式由枚举限定，子进程保留输出、截止时间和清理限制 |

服务端、认证、文件和构建模块使用按职责划分的具体错误类型保留操作、路径和来源。HTTP 响应或可执行程序入口负责记录和脱敏，客户端接收稳定的错误合同。

## 服务端


HTTP 入口组合页面、静态资源、媒体和各组 API，并决定中间件顺序。`app/access.rs` 负责请求容量与鉴权，`app/health.rs` 提供健康检查，`app/response.rs` 定义响应与错误映射。[HTTP 入口](../src/server/src/app/mod.rs)

内容模块组合公开端与管理端路由。文章在 `content/articles/` 下按浏览搜索、公开读取与解锁、后台编辑及进展划分。分类、评论、站点设置和首页栏目各自拥有业务查询与校验。列表共用分页查询逻辑，在同一 SQLite 事务中读取总数与条目。[内容入口](../src/server/src/content/mod.rs) · [文章模块](../src/server/src/content/articles/mod.rs)

管理员内容入口将私有字段的 `AuthenticatedIdentity` 传入写操作。内容与账号管理共用 `session_authorized_on_connection`；取得 `BEGIN IMMEDIATE` 写锁后读取当前时钟，在同一事务中复核会话撤销、到期、账号启用状态与会话版本，再开始业务副作用。

认证基础库将账号、会话和审计记录的验证与存储接口分开。认证服务调度登录、密码工作和会话状态，Axum 适配层生成 HTTP 会话 Cookie 并写入响应。[认证服务](../src/application/src/admin_core/mod.rs) · [记录与验证](../src/application/src/admin_core/records.rs) · [存储接口](../src/application/src/admin_core/store.rs) · [Cookie 合同](../src/application/src/admin_axum/cookies.rs)

媒体入口协调上传和删除。`formats`、`references`、`storage` 与 `serve` 分别负责格式和限额、站内引用、文件发布和删除恢复，以及 HTTP 缓存和字节范围。删除在 SQLite 写事务中检查引用，随后暂存文件、提交数据库并清理。文件系统与 SQLite 通过暂存标记和启动恢复协调，已接纳的持久化操作由应用工作域接管。[媒体入口](../src/server/src/media/mod.rs)

SQLite 随 `libsqlite3-sys` 固定编译。SQLx 提供 Tokio 连接池、事务、预处理语句、类型编解码和 `FromRow`。配置、日志和运行快照位于实例 ROOT。运行程序接受显式配置的外置数据库与媒体目录，随包安装器和 systemd 单元使用 ROOT 内的布局。详见[配置参考](configuration.md)和[部署说明](../deploy/linux-x86_64/README.md)。

初始化工具通过服务端的 `maintenance` 特性调用产品维护入口，复用运行服务的 schema、配置与安装合同。`config_definition.rs` 拥有产品默认 ROOT、状态目录和数据库文件名；运行配置与导出的安装计划使用同一组定义。application 保留可复用的合同与校验能力，产品默认值由服务端决定。

Linux 服务通过发布版依赖访问文件系统、事件循环和系统熵源。浏览器随机数由 Web Crypto 提供。

## 浏览器


生产 HTML 预加载共用的 React 挂载入口。启动脚本根据路径加载公开页或管理后台并协调启动与重试。两端共用主题、字体和媒体展示样式，各自加载页面布局。公开路由与页面位于 `public/`，文章阅读在 `public/article/`。后台路由与管理页位于 `admin/`，文章编辑器和其他管理页按需加载。列表复用带取消与页码校验的分页逻辑。`shared/` 提供跨页面使用的媒体、语言和 Markdown 渲染逻辑。[启动脚本](../src/web/src/bootstrap.js) · [公开路由](../src/web/src/public/routes.ts) · [共用样式](../src/web/src/styles/shared.ts)

`api/client.ts` 负责 HTTP 请求和可显示错误，`api/contracts.ts` 与 `api/admin-contracts.ts` 定义并校验响应数据。站点媒体的可空字段用 `null` 表示未配置。

管理后台的登录、账号设置、导航和主题位于 `admin/shell/`，通用表单控件和反馈组件位于 `admin/ui/`。公开页面和后台共用 `styles/` 中的设计变量以及 `src/web/assets/fonts/` 中的字体。导航、主要面板、文章卡和照片共用尺寸观察器，按元素尺寸生成圆角轮廓。样式入口见[界面样式](web-styles.md)。


## 资源构建



资源构建器运行 Vite，把产物和收据暂存到同一文件系统，再持锁发布。原生构建使用同一产物生成资源清单并编入服务端。外部命令有固定输出预算、截止时间和进程组清理。开发时由 Vite 负责监听和代理。

构建脚本与运行时清单校验共享 `source_inputs.rs` 的路径、文件数量、单文件大小和读取稳定性规则。`layout.rs` 集中声明本产品的源码目录；前端输入固定为 `src/web`，根 `blog-assets.json` 选择静态资源输出与原生构建参数。基础实现、依赖资料、测试与许可输入仍纳入源码身份，构建输出按明确路径排除。

构建命令与资源目录见[开发说明](development.md)，基础库的当前用途与支持面见[依赖文档](dependencies/README.md)。

## 源码和发行身份

Rust 第三方包的版本和归档摘要由 `Cargo.lock` 记录，源码与校验清单位于 `vendor/`。Web 构建收据记录仓库内源码、锁文件和生成资源的摘要。离线构建与校验命令见[源码组织与校验](source-layout.md)。
