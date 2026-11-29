# 第三方 Rust 源码与许可证

[Cargo.lock](../Cargo.lock) 记录第三方 Rust 包的发布名称、版本、registry 和 SHA-256。[vendor/](../vendor) 保存 Cargo 下载的发布源码及其附带的许可证。发布包在 `share/licenses/vendor/` 按包名和版本包含这些许可证与版权声明。

Blog 自有包整合的原始代码和资源的来源记录位于 [compliance/](../compliance)。相关许可证也随安装包一同交付。查看实际目标依赖关系见[Cargo 构建入口](RUST_SOURCE_ARCHITECTURE.md)，依赖同步和核验见[源码布局与校验](source-layout.md)。
