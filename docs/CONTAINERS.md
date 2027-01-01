# 用容器运行与验收

适用于一位运营、一台可信主机。镜像内只有一个工作台服务：Nest 同源提供网页与 REST，SQLite 是本地文件，不需要另起数据库。MCP 客户端按需启动 stdio 进程，不监听网络端口。需要罗盘登录与在线定时采集时用[运营电脑的桌面入口](COMPASS.md)；容器没有图形浏览器，不连接宿主机的浏览器会话。两边不会自动交换数据库或登录态，可在容器网页导入已授权的导出文件。

## 启动、停止与升级

使用 Docker Engine 28 或更新版本，安装支持 `up --wait` 的 Compose。进入包含 `compose.yaml` 的目录：

```sh
docker compose up -d --build --wait
docker compose ps
docker compose logs --tail 50 workbench
```

打开 `http://127.0.0.1:4184`，在「免登录体验 / 文件导入」载入虚构商品。只接受这个 IP 和匹配端口的浏览器来源，不要换用 `localhost` 或容器 IP。端口占用时，在该目录的 `.env` 设置 `WORKBENCH_CONTAINER_PORT=4284`，重新启动并打开 `http://127.0.0.1:4284`。Compose 只向服务传递显式列出的设置，不挂载 `.env`；原生版的模型、飞书与月表配置不会自动进入容器。默认可跑规则报告、教学样例和人工指定步骤的 Skill，无需配置模型。

日常停止用 `docker compose down`。升级前备份，再在**同一 Compose 项目名**下运行 `docker compose up -d --build --wait`。`down` 不删除命名卷；**不要对业务实例使用 `down -v`**。更换项目名会选中另一个卷，看起来像“数据消失”；先核对项目名和卷，不要重新导入或删卷。不要让两个实例同时写一个 SQLite 卷。

## 哪些会保留下来

| 内容 | 在哪里 | 容器重建以后 |
| --- | --- | --- |
| 批次、七日商品观测、人工跟进、计划与回执 | 命名卷 `data` 中的 `/var/lib/selection-workbench/workbench.sqlite` | 复用原卷可读回；卷不是备份 |
| 定时文件收件箱 | 同卷的 `inbox/` | 保留；网页手动导入不要求挂载整个宿主目录 |
| 浏览器小盘与已保存报告 | 运营浏览器的工作台来源 | 不在卷里；换端口或浏览器不会自动迁移，请先下载报告 |
| 罗盘会话、外部月表、模型密钥 | 不随镜像交付 | 不从宿主机取用，也不由 SQLite 备份恢复 |

创建 SQLite 在线备份时先选一个**不存在的宿主文件名**，在同一个容器生命周期内依次执行：

```sh
docker compose exec -T workbench node scripts/backup.mjs /tmp/workbench-backup.sqlite
docker compose cp workbench:/tmp/workbench-backup.sqlite ./workbench-backup.sqlite
docker compose exec -T workbench rm /tmp/workbench-backup.sqlite
```

确认复制成功后再执行第三行，将备份存入有访问控制的位置。不要复制活跃 WAL 文件、把备份提交进仓库，或用它覆盖运行中的实例；恢复到新目录、核对批次和暂停旧计划的步骤见[恢复手册](CLOUD-RECOVERY.md)。

## 怎么证明不是“页面能打开就算通过”

有 Docker 和项目指定的 Node 时运行 `npm run test:container`，无需先安装宿主 npm 依赖。[验收脚本](../scripts/container-smoke.mjs)使用随机项目名、空卷和空闲回环端口，不读运营数据：

1. 构建镜像并等待健康，核对网页脚本可访问、进程非 root、根文件系统只读、端口只发布在宿主回环。
2. 受保护 API 拒绝缺少本机请求头、错误 Host 和跨来源请求；容器拒绝启动罗盘官方窗口。
3. 运行真实 SDK → MCP → REST 的三步虚构月表任务，核对结果仍为“等待人工确认”。
4. 将虚构商品 `810001` 的一条 GMV `100–200` 写入空库；删除容器但保留卷，创建不同 ID 的容器，核对同一卷、同一批次和完全相同的七日历史，不能把一次观测画成趋势。

结束只清理本次验收的项目和卷。[Linux CI 任务](../.github/workflows/verify.yml)在全量变更时执行同一命令；只有该提交的任务成功才算容器验收通过，不代表客户生产环境、真实店铺或模型效果已验收。
