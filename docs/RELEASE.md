# 发布、回退与后续迭代

**交付方式：** 从仓库首页阅读、克隆 `main`，或在 GitHub 的 **Code → Download ZIP** 下载源码。要固定版本，请先打开目标提交，并按该提交对应的[工作流运行记录](https://github.com/stargras/selection-workbench/actions/workflows/verify.yml)核查结果。

本仓库从已验收的源码快照开始，不镜像原开发仓的提交、PR、登录资料、运营数据或客户附件。历史修复的输入、判断与运行记录见[维护实录](CASEBOOK.md)；当前实现的行为可以在本仓库复验。不要将快照开始之前的案例误认为发生在本仓库的 PR。

发布门槛：所有者核对权属（含类目快照、沿用 UI）、密钥及隐私；干净安装，运行 `npm run verify`；Mac/Windows 各验一次浏览器流程；若宣传真实 AI 或真实业务采集，另附其独立验收。新仓库先私有评审，再决定是否公开。不要把未经验证的 Actions 配置写成绿色徽章。

只打包源码：从仓库根运行 `python3 scripts/package.py ../selection-workbench-source.zip`。必须是新的输出路径。脚本输出同名 `.sha256` 并检查 ZIP，使用白名单排除运行数据及构建产物。Mac 可用 `shasum -a 256 文件名`；Windows 用 `Get-FileHash 文件名 -Algorithm SHA256`。

升级与回退：先备份 SQLite 并下载需要保留的报告。在新目录试运行，验收后再切换；保留上一个可用版本和备份，不覆盖历史标签。

优先级：① 用有权查看榜单的账号完成[官网现场验收](COMPASS.md)，模型和飞书仍需各自的独立验收；② 收集获准使用的去标识运营反馈；③ 如需定时写云表，先独立设计授权与留存；④ 多用户需先设计身份和存储隔离。
