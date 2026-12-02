# 源码布局与校验

根 [Cargo.toml](../Cargo.toml) 定义一个 workspace。项目包位于 `src/`，测试实现和专用输入位于 `test/`。第三方 Rust 包使用 [Cargo.lock](../Cargo.lock) 中的 crates.io 版本及归档摘要。Cargo 根据 [.cargo/config.toml](../.cargo/config.toml) 从 [vendor/](../vendor) 读取这些发布源码，默认离线。SQLite C 源码随 `libsqlite3-sys` 发布，通过 SQLx 的 `sqlite-bundled` 特性编译。

项目包各自声明所需的特性，共用 workspace 的依赖版本。Rust 构建目标为 AMD64 Linux GNU/glibc。React Web 使用 Vite 输出静态资源。部署目标、入口和测试说明见[开发与验证](development.md)。

## 校验当前源码

在仓库根运行下列命令。

```sh
python3 src/tools/check-vendor.py
cargo +1.100.0 metadata --locked --offline --format-version 1 --no-deps
```

校验器将每个 vendor 目录的归档摘要与 Cargo.lock 核对，并校验 Cargo 生成的 `.cargo-checksum.json` 中的文件清单和 SHA-256。发布和候选包流程以 `cargo audit --file Cargo.lock --deny yanked` 审计锁文件中的包身份。

资源和候选包的源码收据绑定工作区配置、锁文件、实际源码、测试输入和许可材料。前端收据为 React 源码、样式、本地字体、npm 锁文件及各输出文件记录摘要。字体许可证与字体文件位于同一目录，发布打包时核对嵌入资源中的许可证摘要。

## 更新依赖

修改 Cargo.toml 中所需的版本或特性，再进入仓库的父目录使用 crates.io 更新锁文件。以下命令以仓库目录名 `blog` 为例。用 `cargo update -p 包名` 可只更新指定依赖及其需要的传递依赖。

```sh
cargo +1.100.0 update --manifest-path blog/Cargo.toml
cargo +1.100.0 vendor --locked --versioned-dirs --manifest-path blog/Cargo.toml blog/vendor
python3 blog/src/tools/check-vendor.py
```

提交版本声明、Cargo.lock 和 vendor/ 的变化。Web 依赖通过 npm 更新 `src/web/package.json` 和 `src/web/package-lock.json`。发布许可证的来源见[第三方源码](rust-dependency-sources.md)。
