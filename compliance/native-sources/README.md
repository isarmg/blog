# 原生应用基础的源码来源

当前的 `blog-application` 位于 [src/application](../../src/application)，提供管理员认证、SQLite 校验、运行生命周期和内嵌 Web 资源支持。原生应用基础支持 AMD64 Linux GNU/glibc，原作者与 Apache-2.0 许可随[源码许可证](../../src/application/LICENSE)保留。

首次整合使用 xcss 提交 `d9f6f2a900d85eac0bb8c53575ccd4ca09890514`。[来源清单](manifest.json)记录当时选用的文件、整合前后的 SHA-256、当时的本地路径和适配说明。[差异补丁](modifications.patch)记录首次整合的改动。此后的源码演进可查阅本仓库 Git 历史。
