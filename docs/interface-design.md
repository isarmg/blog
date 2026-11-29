# 管理后台样式

管理后台使用 npm 锁定的 `@xcss/web` 组件与设计变量。登录、账号管理、导航和通用表单控件由发布包提供，Blog 的后台样式和业务布局集中在 `src/web/src/styles/admin.css`。

后台在顶部展示单层导航。新增和编辑文章时，导航选中“文章管理”。窄屏时菜单自然换行，表格在自己的容器内滚动。表单按可用宽度显示一列或两列。Markdown 预览复用公开文章的安全渲染规则，并在编辑器内使用独立排版。

公开页面使用 `src/web/src/styles/public-original.css` 和 `src/web/src/styles/public-layout.css`。公开布局与后台组件共享发布包的连续圆角实现。Maple 字体从同一个发布包读取，下载期间使用系统回退字体。

构建产物包含所用 Web 包和字体的许可证。交互、媒体和启动恢复测试见[浏览器验证](browser-testing.md)。
