# Blog 生产部署

发行包适用于 AMD64 Linux GNU/glibc。主机需有 systemd、Bash、Python 3、`useradd` 和 `runuser`；无需安装 Rust、Node 或单独的数据库服务。

## 校验发行包

从同一条 [GitHub Release](https://github.com/isarmg/blog/releases) 下载 `blog-版本号-linux-x86_64.tar.gz` 和 `SHA256SUMS`。将两者放在仅 root 可写的独立目录；先确认校验文件来自可信的发布渠道，再执行包内程序。以下命令在该目录的 root Bash 中执行：

```bash
set -euo pipefail
sha256sum --check --strict SHA256SUMS
read -r _ archive < SHA256SUMS
tar -xzpf "$archive"
cd -P -- "${archive%.tar.gz}"
```

归档内 `share/package.json` 列出程序、文档等不可变文件的摘要、大小和权限；`share/package.sha256` 是该清单的摘要。安装器会复核包内文件，也接受候选构建。生产部署选用清单中 `kind` 为 `release` 的发行包。离线手册在 `share/README.md` 和 `share/docs/`。

## 首次安装

默认实例目录是 `/opt/isarmg/blog`。只创建它的**父目录**，不要提前创建实例目录或其中的配置。下面使用包内的生产示例。需要改端口时，先把示例复制到**解压目录外**，编辑副本，并把副本的绝对路径传给 `--config`。

先输入管理员密码（12–1024 个 UTF-8 字节，不含 ASCII 控制字符），再运行安装器。取消提示或留空不会创建实例。

```bash
(
  set +a +x
  unset blog_password
  blog_password=$(systemd-ask-password '初始管理员密码：') || exit 1
  [ -n "$blog_password" ] || exit 1
  [ -d /opt/isarmg ] || install -d -o root -g root -m 0755 /opt/isarmg || exit 1
  printf '%s\n' "$blog_password" | ./install.sh \
    --root /opt/isarmg/blog --config "$PWD/share/config/config.json.example" --username admin
)
```

安装器创建或验证非登录服务账号 `isarmg-blog`，初始化站点管理员、检查数据库，再写入 `blog.service` 并重新加载 systemd，但不启动或启用服务。安装成功后执行：

```bash
systemctl enable --now blog.service
curl -fsS --retry 10 --retry-connrefused --retry-delay 1 http://127.0.0.1:8081/readyz
```

使用自定义 `bind` 时相应修改探测地址。正常响应为 `{"ready":true}`。

## 接入 HTTPS

生产保持 `development=false`。浏览器通过 HTTPS 访问反向代理；代理终止 TLS，用明文 HTTP/1.1 把页面、静态资源、`/media/` 和 `/api/` 一起转给 `http://127.0.0.1:8081`（默认监听地址）。上游不要配置为 HTTPS 或 h2c。

代理只接收本站公开域名，将该域名和非默认端口作为上游 `Host`，保留浏览器的 `Origin` 和 `Sec-Fetch-Site`。例如从 `https://blog.example.org:8443/admin` 登录时，上游 `Host` 应是 `blog.example.org:8443`，不能改成 `127.0.0.1:8081`。仅传 `X-Forwarded-Host` 或 `X-Forwarded-Proto` 不能替代同源检查。用公开 HTTPS 地址打开首页和 `/admin`，实际登录一次。

## 安装边界与维护

- 安装器只用于首次部署。实例目录必须是包外的新绝对路径，各段只用英文字母、数字、点、下划线或短横线。父级路径不能经过符号链接，须由 root 管理，并允许服务账号逐级进入。已存在的 `blog.service` 或其 drop-in 目录不会被覆盖。失败后保留部分安装供检查，不要对原目录强行重装。
- 程序归 root 所有。配置为 `root:isarmg-blog`、权限 `0640`；配置目录权限 `0750`。`state/`、`media/`、`logs/`、`run/` 由服务账号所有，权限 `0700`。生产单元启用 `PrivateTmp` 和 `ProtectHome`，不接受 `/tmp`、`/var/tmp`、`/home`、`/root` 或 `/run/user` 下的实例目录。
- 安装器只接受默认的 `ROOT/state`、`ROOT/media` 布局。手工部署外置状态或媒体目录时，须在 JSON 中指定真实路径，同时为服务账号和 systemd 单元配置相应的写入权限，见[配置参考](../../docs/configuration.md)。
- 已安装实例由 `ROOT/maintenance.sh` 校验程序并以服务账号执行离线维护，不需要保留解压目录。停机检查、重置密码和备份步骤见[运行与排障](../../docs/operations.md)，数据库版本限制见[数据与请求约定](../../docs/data-and-request-contracts.md)。
