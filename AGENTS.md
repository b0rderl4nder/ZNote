# ZNote 项目规则

通用要求沿用全局 AGENTS.md。接手前查阅 [项目记忆](docs/PROJECT_MEMORY.md) 的相关章节。[规则归档](docs/PROJECT_RULES_ARCHIVE.md) 仅供追溯。

## 构建与清理

- 安卓用 `scripts/build-android-controlled.ps1`（Gradle 单 worker、堆上限 512 MiB）；轻量前端和扩展用 `scripts/run-resource-guarded.ps1 -Lightweight`（V8 堆上限 384 MiB）。两者均串行执行，启动和运行门槛为可用内存 1.5 GiB。游戏进程和窗口标题不参与判断。
- 整个项目共用一份回退版本。清理前核对路径、进程占用、版本和哈希，不跟随符号链接。按实际验收记录向 `scripts/prune-build-artifacts.ps1` 显式传入 `CurrentVersion` 和 `RollbackVersion`，先预览再清理。

## 界面与实际验收

- 默认用后台接口、日志或独立无界面浏览器。使用用户的浏览器、切换窗口、模拟鼠标键盘或重载其扩展须取得本次明确同意。
- 操作说明和快捷键用 `src/HelpHint.jsx`，字段、状态、错误和结果直接显示。帮助支持鼠标、键盘和触屏，触屏打开后保持可读，长文在小屏可滚动。
- 大图查看器保留翻图、缩放和平移，按当前库、筛选结果或笔记的配图顺序翻图。多选不改变图片组的折叠状态，组卡片选整组，单张通过组内窗口选择。仅明确移出或解散时改变分组。
- 采集、预览、排序、移动端和扩展改动，按实际使用路径核对当前实例。涉及交互时覆盖对应的桌面与触屏、关闭、边界和失败恢复。发布后核对运行实例已加载新构建，必要时提示刷新页面或重载扩展。

## 发布

- 常规修复递增补丁版本；明确试用才发 beta。用 `scripts/publish-release.mjs` 和匹配的构建清单，核对内置版本、递增的安装序号、原签名升级和运行验收，以及当前 main 最新提交的必需 CI。正式版设 Latest，beta 不占 Latest。
