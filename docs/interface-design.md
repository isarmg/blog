# 管理后台样式

管理后台使用 npm 锁定的 `@xcss/web` 组件与设计变量。登录、账号管理、导航和通用表单控件由发布包提供，Blog 的后台样式和业务布局集中在 `src/web/src/styles/admin.css`。

后台顶部使用单行导航，空间不足时沿水平方向滚动。新增和编辑文章时，导航选中“文章管理”。表格在自己的容器内滚动。表单按可用宽度显示一列或两列。Markdown 预览复用公开文章的安全渲染规则，并在编辑器内使用独立排版。

公开页面的顶部导航高度为桌面 38px、移动端 44px。导航表面、文章卡、主要面板和照片使用锁定的 `@xcss/web` 七阶 Bézier G3 轮廓。多个元素共用一个尺寸观察器，只在尺寸变化时更新 SVG 路径。照片按短边等比例计算角部尺寸，上限为 24px。强制色彩模式使用原生边界。

拉丁字形使用从锁定的 `@xcss/web` Maple 字体提取的 WOFF2 子集，中文使用系统字体。

字体子集由 FontTools 4.61.1 和 Brotli 1.1.0 生成。更新时，用 `pyftsubset` 分别处理发布包的 `MapleMonoFull-Regular.woff2` 和 `MapleMonoFull-Bold.woff2`，输出 WOFF2 并使用 `fonts.css` 中的 Unicode 范围。字体子集及原许可证随网站发布。

构建产物包含所用 Web 包和字体的许可证。交互、媒体和启动恢复测试见[浏览器验证](browser-testing.md)。
