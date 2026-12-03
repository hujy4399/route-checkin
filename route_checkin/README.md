# 城市路线打卡后端

Java 17、Spring Boot 4.0、MyBatis、MySQL 8.0、Flyway。数据库设计见上级目录的《路线打卡.md》。

## 启动

1. 启动本机 MySQL，创建 UTF-8 数据库：`CREATE DATABASE route_checkin CHARACTER SET utf8mb4;`。
2. 在 PowerShell 中进入项目目录，设置环境变量。首次启动需提供管理员初始化凭据：

   ```powershell
   $env:DB_PASSWORD="你的 MySQL 密码"
   $env:APP_ADMIN_USERNAME="admin"
   $env:APP_ADMIN_PASSWORD="自定的强密码"
   .\mvnw.cmd spring-boot:run
   ```

   启动时 Flyway 顺序执行 V1～V9；V3 加入角色和积分规则。已有管理员后，之后启动不再需要 `APP_ADMIN_USERNAME` 和 `APP_ADMIN_PASSWORD`。不要把密码写入仓库、截图或分享终端历史。

3. 打开 `http://localhost:8080/` 使用前端；`GET http://localhost:8080/hello` 可检查服务。网页登录改为Cookie会话，刷新后自动恢复。API工具先获取CSRF令牌，再调用登录接口并保留Cookie；写请求需携带CSRF请求头。首次管理员由上一步环境变量创建。普通用户注册后状态为 `PENDING`，管理员审核通过才能认证。

## 路线列表排序和分页

首页支持最新发布、收藏最多、打卡最多和时长最短。支持首页、末页、指定页跳转，以及每页9、18或36条。更改排序、搜索条件或每页条数会回到第一页；筛选总数和总页数与数据条件一致。

`GET /api/route-page?sort=newest&page=0&size=9&q=公园&keyword=散步`返回`content,totalElements,totalPages,page,size,sort`。支持的排序值是`newest,favorites,checkins,duration`；接口页码从0开始，界面从1开始。页码超过最后一页会回到最后有效页，空结果显示0/0页。原`GET /api/routes`数组接口保留兼容现有列表查询。

## 本轮新增

- 管理员进入“统计分析”选择日期，查看新增用户、路线、打卡、兑换趋势，以及热门点位、路线、订单状态，并导出同日期范围的Word报表。
- “我的足迹”中的“编辑并重新审核”会回填原路线。修改提交后状态退回待审核，重新通过前不公开，历史互动和奖励流水保留。
- 发布和编辑时，每个已选点位可展开填写可选图片、描述。地图标记支持悬停、键盘聚焦和点击查看，详情和审核也会展示。
- V6–V9 在保留15张业务表的基础上，追加路线编辑版本、点位图文、打卡点位快照、预付悬赏字段和预设标签数据；已执行的V1–V5脚本保持不变。

## 前端使用

本轮前端与地图优化说明、逐项验收步骤见 [功能优化与验收.md](docs/功能优化与验收.md)。修改 Java 代码后需重启服务；浏览器用 Ctrl+F5 刷新。

前端位于 `src/main/resources/static/`，由同一个 Spring Boot 服务提供，无须安装 Node 或配置跨域。页面覆盖路线搜索、详情、点赞收藏与打卡、地图点位、路线发布、积分商城、三个榜单、个人路线与订单，以及管理员审核和商城管理。前端提交的数据直接调用下述 `/api` 接口，空数据时显示空状态。

先以管理员账号登录，添加标签与商品，审核注册用户。用户添加至少两个地图点后可发布路线；审核通过才出现在首页。地图选点使用本地 Leaflet 脚本和 OpenStreetMap 在线底图，无法联网时可直接填写经纬度。登录密码不存入浏览器存储；会话默认8小时无操作后过期，退出或重启服务器后需重新登录；本地开发请使用 `localhost`，正式部署应启用 HTTPS。

## 接口

所有路径以 `/api` 开头。分页 `page` 从 0 开始，`size` 最大 100。写接口使用 JSON（图片为multipart），认证使用HttpOnly会话Cookie；先调用`GET /auth/csrf`，写请求附返回的`headerName: token`。登录成功和退出后重新获取CSRF令牌。正式部署使用HTTPS。

| 模块 | 方法与路径 | 说明 |
| --- | --- | --- |
| 用户 | `POST /auth/register` | 注册；请求 `username,password,nickname` |
| 用户 | `GET /auth/csrf` | 获取写请求所需的CSRF令牌与请求头名称 |
| 用户 | `POST /auth/login`、`POST /auth/logout` | 登录建立会话；退出销毁会话，写请求需带CSRF令牌 |
| 用户 | `GET /auth/me` | 验证登录并查看角色、积分余额 |
| 互动 | `GET /routes/{id}/interaction` | 当前用户的点赞、收藏、打卡及自有路线状态，需登录 |
| 标签 | `POST /admin/keywords` | 仅管理员维护标签，用户发布和编辑时从列表选择 |
| 图片 | `POST /media` | 登录后以 multipart `file` 上传PNG/JPEG，最大5MB，返回图片URL |
| 编辑 | `GET /my/routes/{id}`、`PUT /routes/{id}` | 仅本人；更新需带读取时的 `expectedVersion`，保存后退回待审核 |
| 统计 | `GET /admin/statistics?from=2026-12-01&to=2026-12-02` | 含结束日，最多366天，默认近30天，仅管理员 |
| 统计 | `GET /admin/reports/statistics.docx?from=2026-12-01&to=2026-12-02` | 导出同范围汇总、趋势图和数据表 |
| 审核 | `GET /admin/routes/{id}` | 管理员查看包含未发布路线的完整资料、点位和标签 |
| 目录 | `GET /map-points`、`GET /keywords` | 可选点位和标签 |
| 点位 | `POST /map-points` | 登录用户添加地图点 |
| 路线 | `GET /routes?keyword=散步&q=公园&page=0&size=20` | 已发布路线列表，按标签和文本筛选 |
| 路线 | `GET /routes/{id}` | 详情、点位和标签 |
| 路线 | `POST /routes` | 发布待审核路线 |
| 路线 | `GET /my/routes`、`POST /routes/{id}/close` | 我的路线、关闭路线 |
| 互动 | `POST/DELETE /routes/{id}/like` | 点赞／取消 |
| 互动 | `POST/DELETE /routes/{id}/favorite` | 收藏／取消 |
| 互动 | `POST /routes/{id}/checkins` | 每人每路线一次打卡 |
| 商城 | `GET /products` | 在售商品 |
| 商城 | `POST /products/{id}/redemptions` | 请求 `{"quantity":1}`，积分兑换 |
| 商城 | `GET /my/redemptions`、`POST /redemptions/{id}/cancel` | 我的订单、取消待领取订单 |
| 排行 | `GET /rankings/routes`、`/users`、`/points` | 收藏、余额、点位热度榜 |
| 管理 | `GET /admin/users/pending`、`POST /admin/users/{id}/review?approve=true` | 审核用户 |
| 管理 | `GET /admin/users`、`GET /admin/products`、`GET /admin/redemptions` | 管理页面列表（最多显示最近 100 条） |
| 管理 | `POST /admin/users/{id}/roles` | 请求 `{"role":"OFFICIAL"}` |
| 管理 | `POST /admin/users/{id}/points` | 请求 `{"points":100,"reason":"活动预算"}` |
| 管理 | `GET /admin/routes/pending`、`POST /admin/routes/{id}/review?approve=true` | 审核路线 |
| 管理 | `POST /admin/keywords` | 请求 `{"name":"散步"}` |
| 管理 | `POST /admin/products` | 创建商品 |
| 管理 | `POST /admin/products/{id}/restock`、`/off-sale` | 补货、下架 |
| 管理 | `POST /admin/redemptions/{id}/fulfill` | 确认领取 |
| 报表 | `GET /admin/reports/rankings.docx` | 下载三个排行榜的 Word 报表 |

路线发布示例：

```json
{
  "title": "城市公园散步",
  "description": "从南门步行至湖边",
  "routeKind": "NORMAL",
  "recommendedMinutes": 60,
  "checkinBonusPoints": 0,
  "pointIds": [1, 2, 3],
  "keywordIds": [1]
}
```

官方限时活动将 `routeKind` 设为 `OFFICIAL_EVENT`，并增加 `availableFrom`、`availableUntil`，例如 `2026-12-01T09:00:00`。发布者须有 `OFFICIAL` 或 `ADMIN` 角色；活动奖励每人1到1000分，未提供时默认100分。普通路线可以不设奖励；开启自费悬赏时需同时提交份数和奖励截止时间，并有足够积分预扣。

## 实现路径与课程要求

- `ApiController` 接受请求，`ProjectService` 验证规则并开启事务，`RouteMapper` 用 MyBatis 执行路线查询。写业务使用 `JdbcTemplate` 的参数化 SQL，避免拼接用户输入。
- V1/V2 创建 15 张表。V3 加入角色和固定积分规则。V4 包含余额函数 `fn_user_points`、关闭路线存储过程 `sp_close_published_route`、点赞更新时间触发器 `tr_route_like_updated`。V5 提供公开路线统计视图和后台兑换视图；接口访问权限由 Spring Security 的角色规则控制。报表接口用 Apache POI 导出 Word 文件。
- 点赞、收藏不自动发积分；普通路线可使用预付限量悬赏。官方活动在有效期内给非发布者的首次打卡发放设定积分，由平台直接记正向流水，不扣发布者余额；管理员发奖不受个人余额限制。打卡唯一约束保证每人每路线一次。积分余额由流水求和。兑换在同一事务内检查余额及库存、创建订单、扣库存并写积分流水；取消时退款并恢复库存。
- MySQL 中已执行的 Flyway 脚本不应原地修改；后续结构调整继续新增更高版本迁移文件。

## 手工演示顺序

管理员创建标签；用户注册；管理员审核用户；用户添加至少两个点位并发布路线；管理员审核路线；另一用户点赞、收藏、打卡；管理员创建商品并给官方账号配置积分；用户兑换商品；查看三个排行榜和积分余额；管理员确认领取。

执行 `.\mvnw.cmd test` 需要 MySQL 运行且当前终端设有 `DB_PASSWORD`，因为默认的上下文测试会启动应用并执行 Flyway。数据库连接和迁移应先于接口演示验证。

路线创建和编辑支持额外字段：`pointContents: [{"pointId":1,"description":"点位说明","imageUrl":"https://example.com/point.jpg"}]`，均可选。图文属于路线与点位的联系，不会修改共享点位的基本资料。编辑时还需提交`expectedVersion`；管理员审核可带`version`，防止查看旧内容后误审核。

## V7积分与登录调整

V7停用旧的点赞、收藏、打卡发布者奖励规则，将普通路线的奖励配置归零，历史积分流水保留。新官方活动每人每路线只能领取一次；自己发布的活动打卡只记足迹，不发积分。管理员账户的真实余额仍是流水之和，“无限积分”指平台发奖能力，不是给个人余额写入无穷大。管理员可直接发布官方活动，无需额外授予官方角色，路线仍走审核。

登录使用服务器内存会话，刷新保留登录，主动退出、会话超时或服务器重启会失效。账号停用和角色调整会在后续请求中生效。前端不把密码写入localStorage或sessionStorage；会话恢复、CSRF处理及上传、报表请求均走同一会话机制。

## V8 普通路线限量悬赏

发布者可勾选“限量积分悬赏”，填写每份1到1000积分、1到10000份及未来的奖励截止时间。提交时一次性预扣`每份积分 × 份数`，等待审核期间也计为已预扣。只有审核发布后、截止时间前的前若干名其他用户可以领取；名额用完或到期仍能打卡，只是不发悬赏。发布者自己打卡不占名额、不拿自己的悬赏。

例如每份20分、5份，先扣100；3人领取共60，到期剩余40自动退回。服务启动5秒后开始检查，此后每60秒扫描最多100条到期悬赏。停机期间到期的悬赏在下次启动后补处理，退款失败会留待下次重试。到期后新打卡也会触发到期退款检查。

审核拒绝、关闭路线退回全部未领余额。只编辑路线介绍、图片或点位，保留原悬赏的领取进度，不重扣；更改金额、份数或截止时间则在一个事务内退旧余额并按新设置扣款，不足时整体回滚。重新提交此前被拒绝或关闭的悬赏需重新预扣。过去已完成打卡的用户仍不能重复打卡领取新一轮悬赏。

创建与编辑接口增加`rewardTotalSlots`和`rewardDeadline`。普通路线不悬赏时`checkinBonusPoints=0`，这两个字段留空；官方活动仍由平台发奖，名额和悬赏截止时间留空，使用原来的活动开始、结束时间。

新增配置：`app.rewards.scheduling-enabled`默认true，`app.rewards.refund-delay-ms`默认60000。V8仍保持15张业务表，新增路线资金与名额字段，积分流水增加路线外键、`BOUNTY_HOLD`预扣和`BOUNTY_REFUND`退款事件。通过路线行锁、用户余额锁、当前余额读取和唯一事件键保证不超领、不超支、不重复退款。

V9 提供一组旅游常用标签。界面统一使用“标签”，普通用户仅能选择；旧 `POST /keywords` 兼容入口也仅管理员可调用。路线复用功能已移除，新建路线从空白开始。已有标签及路线关联保留。
