# 开发与验证

服务端使用 Rust 1.100.0、Linux AMD64 GNU/glibc 的 C 编译环境和 Python 3.11+。Web 使用 Node 26.7.0 和 npm。修改 Rust 代码遵循[编码规范](../AGENTS.md)。

## 构建

在仓库根运行下列命令。

```sh
rustup toolchain install 1.100.0 --profile minimal --component rustfmt,clippy
npm --prefix src/web ci
npm --prefix src/web run build
python3 src/tools/check-vendor.py
cargo +1.100.0 build --locked --offline
```

Vite 将 HTML、JS、CSS、字体和许可文件输出到 `src/web/dist`。服务端的[构建脚本](../src/server/build.rs)会校验并嵌入产物。依赖来源及更新命令见[源码布局与校验](source-layout.md)。

## 本机运行

使用上面构建的 debug 程序。本例创建全新的临时 ROOT，不覆盖已有配置；管理员密码为 12 至 1024 个 UTF-8 字节，不能含 ASCII 控制字符。配置只允许回环 HTTP，密码从标准输入读取：

```bash
BLOG_ROOT="$(mktemp -d /tmp/blog-dev.XXXXXXXX)"
printf '实例目录：%s\n' "$BLOG_ROOT"
install -d -m 0700 "$BLOG_ROOT/config"
printf '%s\n' '{"bind":"127.0.0.1:8081","development":true}' > "$BLOG_ROOT/config/config.json"
chmod 0600 "$BLOG_ROOT/config/config.json"
(
  set +a +x
  unset blog_password
  IFS= read -r -s -p "管理员密码: " blog_password || exit 1
  printf '\n'
  [ -n "$blog_password" ] || exit 1
  printf '%s\n' "$blog_password" | "${CARGO_TARGET_DIR:-target}/debug/blog-setup" --root "$BLOG_ROOT" initialize --username admin
) && "${CARGO_TARGET_DIR:-target}/debug/blog" --root "$BLOG_ROOT"
```

打开 `http://127.0.0.1:8081/` 和 `/admin`。下次用同一个 ROOT 启动即可，不要重复初始化。停止服务后才能用 `blog-setup --root ROOT check` 检查已有实例。配置字段见[配置参考](configuration.md)。

## 开发 Web

启动后端后，用 `npm --prefix src/web run dev` 启动 Vite。开发服务默认监听 `127.0.0.1:5173`，将 `/api` 和 `/media` 转发到 `http://127.0.0.1:8081`。按需在 [vite.config.mjs](../src/web/vite.config.mjs) 中调整转发目标。访问静态产物可用 `npm --prefix src/web run preview`。

Web 页面和请求校验位于 `src/web/src`。文章、站点配置和会话继续使用现有 Rust API，媒体写入由服务器校验并存入实例目录。

## 验证

```sh
python3 test/check-layout.py
python3 src/tools/check-docs.py
python3 src/tools/check-vendor.py
cargo +1.100.0 fmt --all -- --check
cargo +1.100.0 clippy --locked --offline --workspace --all-targets -- -D warnings
cargo +1.100.0 test --locked --offline --workspace
npm --prefix src/web run check
npm --prefix src/web run test:unit
npm --prefix src/web exec -- playwright install --only-shell chromium firefox
npm --prefix src/web run test:browser
bash test/operations/smoke.sh
```

页面测试使用锁定的 Playwright、Chromium 和 Firefox。运行环境与检查范围见[浏览器验证](browser-testing.md)。

滚动测量使用 Chromium 模拟 4 倍 CPU 降速，在 30 张卡片的首页和 240 节的文章中分别记录 72 帧。先构建当前 Web 产物，再在同一台机器上对照旧版产物。

```sh
node test/browser/scroll-performance.mjs /absolute/path/to/old/dist
```

## 构建发行包

[`blog-assets`](../src/tools/assets/README.md) 调用 Vite 构建并绑定服务端资产。候选构建记录 Git HEAD 与工作区源码摘要。正式打包使用 `src/operations/package-linux-x86_64.sh --output-dir ABSOLUTE`，要求版本注解 tag 指向干净的 HEAD。安装与校验见[部署说明](../deploy/linux-x86_64/README.md)。
