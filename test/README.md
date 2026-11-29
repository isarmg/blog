# 测试

测试源码集中在 `test/`。Rust 包通过模块路径和 Cargo 的集成测试入口连接相应测试。浏览器场景位于 `test/browser`，构建器和发布工具的验证位于 `test/tools` 和 `test/operations`。

```sh
python3 test/check-layout.py
python3 src/tools/check-vendor.py
npm --prefix src/web ci
npm --prefix src/web run build
cargo +1.100.0 test --locked --offline --workspace
npm --prefix src/web run test:unit
npm --prefix src/web run test:browser
```

浏览器环境和真实 HTTP 冒烟见[开发与验证](../docs/development.md)。
