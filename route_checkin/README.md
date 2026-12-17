# 城市路线打卡

用户可以在地图上选点发布路线，经审核后供其他用户浏览、收藏和打卡。系统支持官方活动、普通路线悬赏、积分兑换和管理后台。

## 功能概览

- 用户注册后由管理员审核。登录后可按关键词和标签检索路线，查看地图和沿途点位，并点赞、收藏、打卡。
- 发布者从高德地图选择点位，填写路线介绍和配图。路线审核通过后公开。系统支持普通路线、限量积分悬赏和官方限时活动。
- 积分商城支持兑换、取消和确认发放。个人中心可查看自己的路线、打卡、积分余额和兑换记录。
- 城市榜单展示热门路线、用户积分和地点热度。管理员可维护用户、标签、点位、商品和订单，使用图片库及批量导入，查询审计日志和导出统计报表。

## 本地启动

需要 Java 17 和 MySQL 8。先启动 MySQL，并在本机创建数据库。

```sql
CREATE DATABASE IF NOT EXISTS route_checkin CHARACTER SET utf8mb4;
```

在包含 `pom.xml` 的目录打开 PowerShell。项目默认使用 MySQL 的 `root` 账号。已有管理员的数据库可以省去下面两项管理员初始化配置。

```powershell
$env:DB_PASSWORD = '本机 MySQL 密码'
$env:APP_ADMIN_USERNAME = 'admin'
$env:APP_ADMIN_PASSWORD = '自定的管理员密码'

# 使用地图选点、地点查询或路线预览时配置
$env:AMAP_JS_KEY = 'Web 端 JS API Key'
$env:AMAP_JS_SECURITY_CODE = '对应的 securityJsCode'
$env:AMAP_WEB_KEY = 'Web 服务 Key'

.\mvnw.cmd spring-boot:run
```

访问 [本地首页](http://localhost:8080/)。前端由 Spring Boot 直接提供。首次启动时 Flyway 执行 V1 到 V12 的迁移。升级已有数据库前先备份。密码和高德密钥放在本地环境变量里，上传图片与路线预览存放在 `uploads/`，换电脑时需要另外准备演示数据。

## 演示流程

1. 用管理员账号登录，添加标签和有库存的兑换商品。注册普通账号，切回管理员通过审核。
2. 用通过审核的账号选择至少两个不同点位并提交路线。管理员审核发布后，从首页搜索路线，查看详情和点位。缩放浏览器，检查卡片是否随列表宽度重新排布。每页保持 10 条，缩放时保留当前页。
3. 用另一个普通账号收藏并打卡。可用官方活动或限量悬赏验证奖励，也可由管理员发放演示用积分。进入商城兑换商品，个人中心会显示订单和领取码。
4. 用管理员进入「商品与订单」，核对待发放红标和订单。确认发放后检查数量和订单状态。最后可打开城市榜单和统计报表查看刚产生的记录。

## 代码和文档

- 页面、样式和交互在 `src/main/resources/static/`。
- 后端接口和业务处理在 `src/main/java/com/example/route_checkin/`。
- 数据库迁移在 `src/main/resources/db/migration/`。已执行的脚本保留原样，后续结构调整用新迁移。
- 数据库设计见 [路线打卡.md](../路线打卡.md)。历次页面调整见 [修改说明](docs/2026-12-14修改说明.md)，批量导入见 [图片库与批量导入](docs/图片库与批量导入.md)。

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
| 地图 | `GET /map/config`、`GET /pois/used?west=...&east=...&south=...&north=...`、`GET /pois/search?q=...`、`GET /pois/{poiId}` | 地图配置、视野内已发布路线点位、主动地点搜索、地图地标详情校验 |
| 地点路线 | `GET /pois/{poiId}/routes?provider=AMAP` | 已发布的途经路线 |
| 标签 | `GET /keywords` | 可选标签 |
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
| 管理 | `GET /admin/users`、`GET /admin/products`、`GET /admin/redemptions` | 管理列表，兑换订单优先显示待发放记录 |
| 管理 | `POST /admin/users/{id}/roles` | 请求 `{"role":"OFFICIAL"}` |
| 管理 | `POST /admin/users/{id}/points` | 请求 `{"points":100,"reason":"活动预算"}` |
| 管理 | `GET /admin/routes/pending`、`POST /admin/routes/{id}/review?approve=true` | 审核路线 |
| 管理 | `POST /admin/keywords` | 请求 `{"name":"散步"}` |
| 管理 | `POST /admin/products` | 创建商品 |
| 管理 | `POST /admin/products/{id}/restock`、`/off-sale` | 补货、下架 |
| 管理 | `POST /admin/redemptions/{id}/fulfill` | 确认发放 |
| 管理 | `GET /admin/redemptions/pending-count` | 查询全部待发放订单数量 |
| 报表 | `GET /admin/reports/rankings.docx` | 下载三个排行榜的 Word 报表 |

路线发布示例：

```json
{
  "title": "城市公园散步",
  "description": "从南门步行至湖边",
  "routeKind": "NORMAL",
  "checkinBonusPoints": 0,
  "points": [
    {"provider":"AMAP","poiId":"B000000001","description":"入口处集合","imageUrl":null},
    {"provider":"AMAP","poiId":"B000000002","description":null,"imageUrl":null}
  ],
  "keywordIds": [1]
}
```

官方限时活动将 `routeKind` 设为 `OFFICIAL_EVENT`，并增加 `availableFrom`、`availableUntil`，例如 `2026-12-01T09:00:00`。发布者须有 `OFFICIAL` 或 `ADMIN` 角色；活动奖励每人1到1000分，未提供时默认100分。普通路线可以不设奖励；开启自费悬赏时需同时提交份数和奖励截止时间，并有足够积分预扣。
