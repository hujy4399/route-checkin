package com.example.route_checkin;

import java.sql.PreparedStatement;
import java.sql.Statement;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ProjectService {
    private final JdbcTemplate jdbc;
    private final RouteMapper routes;
    private final PasswordEncoder encoder;
    private final AmapPoiService amap;
    private RoutePreviewService previews;

    public ProjectService(JdbcTemplate jdbc, RouteMapper routes, PasswordEncoder encoder, AmapPoiService amap) {
        this.jdbc = jdbc;
        this.routes = routes;
        this.encoder = encoder;
        this.amap = amap;
    }

    @Autowired
    public void setRoutePreviewService(RoutePreviewService previews) { this.previews = previews; }

    private ResponseStatusException bad(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }

    private Map<String, Object> row(String sql, Object... args) {
        List<Map<String, Object>> rows = jdbc.queryForList(sql, args);
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "记录不存在");
        return rows.get(0);
    }

    private long number(Object value) {
        if (value instanceof Boolean b) return b ? 1 : 0;
        return ((Number) value).longValue();
    }

    private long insert(String sql, Object... args) {
        KeyHolder key = new GeneratedKeyHolder();
        jdbc.update(connection -> {
            PreparedStatement statement = connection.prepareStatement(sql, Statement.RETURN_GENERATED_KEYS);
            for (int i = 0; i < args.length; i++) statement.setObject(i + 1, args[i]);
            return statement;
        }, key);
        if (key.getKey() == null) throw new IllegalStateException("插入后未返回主键");
        return key.getKey().longValue();
    }

    public long userId(String username) {
        return jdbc.queryForObject("SELECT user_id FROM app_user WHERE username = ?", Long.class, username);
    }

    public Map<String, Object> me(String username) {
        long id = userId(username);
        Map<String, Object> result = new HashMap<>(row(
            "SELECT user_id AS userId, username, nickname, account_status AS accountStatus FROM app_user WHERE user_id = ?", id));
        result.put("roles", jdbc.queryForList(
            "SELECT r.role_code FROM user_role ur JOIN app_role r ON r.role_id = ur.role_id WHERE ur.user_id = ?",
            String.class, id));
        result.put("pointsBalance", balance(id));
        result.put("platformRewardsUnlimited", ((List<?>) result.get("roles")).contains("ADMIN"));
        return result;
    }

    @Transactional
    public long register(ApiController.RegisterRequest request) {
        if (request.username() == null || !request.username().matches("[A-Za-z0-9_]{3,50}")
                || request.password() == null || request.password().length() < 8
                || request.password().getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 72
                || request.nickname() == null || request.nickname().isBlank() || request.nickname().trim().length() > 50) {
            throw bad("用户名需为3到50位字母数字或下划线，密码至少8位且不能过长，昵称需为1到50字");
        }
        try {
            long id = insert(
                "INSERT INTO app_user(username,password_hash,nickname,account_status) VALUES(?,?,?,'PENDING')",
                request.username(), encoder.encode(request.password()), request.nickname().trim());
            jdbc.update("INSERT INTO user_role(user_id,role_id) SELECT ?,role_id FROM app_role WHERE role_code='USER'", id);
            return id;
        } catch (DuplicateKeyException ex) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "用户名已存在");
        }
    }

    @Transactional
    public void bootstrapAdmin(String username, String password) {
        if (username == null || password == null || username.isBlank() || password.isBlank()) return;
        Long count = jdbc.queryForObject(
            "SELECT COUNT(*) FROM user_role ur JOIN app_role r ON r.role_id=ur.role_id WHERE r.role_code='ADMIN'",
            Long.class);
        if (count != null && count > 0) return;
        List<Long> existing = jdbc.queryForList("SELECT user_id FROM app_user WHERE username=?", Long.class, username);
        long id = existing.isEmpty()
            ? insert("INSERT INTO app_user(username,password_hash,nickname,account_status) VALUES(?,?,?,'ACTIVE')",
                username, encoder.encode(password), "管理员")
            : existing.get(0);
        jdbc.update("UPDATE app_user SET password_hash=?,account_status='ACTIVE' WHERE user_id=?",
            encoder.encode(password), id);
        jdbc.update("INSERT IGNORE INTO user_role(user_id,role_id) SELECT ?,role_id FROM app_role WHERE role_code='ADMIN'", id);
    }

    public List<Map<String, Object>> listRoutes(String keyword, String q, int page, int size) {
        if (page < 0 || size < 1 || size > 100) throw bad("page需≥0，size需为1到100");
        if (q != null && q.length() > 100) throw bad("搜索词最多100字");
        return routes.listPublished(keyword, q, size, (long) page * size, "newest");
    }

    @Transactional(readOnly = true)
    public Map<String, Object> routePage(String keyword, String q, int page, int size, String sort) {
        if (page < 0 || size < 1 || size > 100) throw bad("page需≥0，size需为1到100");
        if (q != null && q.length() > 100) throw bad("搜索词最多100字");
        if (keyword != null && keyword.length() > 50) throw bad("标签最多50字");
        if (sort == null || !List.of("newest", "favorites", "checkins").contains(sort))
            throw bad("排序方式无效");
        long total = routes.countPublished(keyword, q);
        long pages = total / size + (total % size == 0 ? 0 : 1);
        int actualPage = total == 0 ? 0 : (int) Math.min(page, pages - 1);
        var content = routes.listPublished(keyword, q, size, (long) actualPage * size, sort);
        if (!content.isEmpty()) {
            content = content.stream().map(route -> {
                Map<String, Object> card = new HashMap<>(route);
                long routeId = ((Number) route.get("routeId")).longValue();
                card.put("keywords", routes.keywords(routeId));
                if (previews != null) {
                    long version = ((Number) route.get("version")).longValue();
                    String previewUrl = previews.urlIfReady(routeId, version);
                    if (previewUrl != null) card.put("previewUrl", previewUrl);
                }
                return card;
            }).toList();
        }
        return Map.of("content", content, "totalElements", total, "totalPages", pages,
            "page", actualPage, "size", size, "sort", sort);
    }

    public Map<String, Object> routeDetail(long id) {
        Map<String, Object> detail = routes.publishedDetail(id);
        if (detail == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "路线不存在");
        Map<String, Object> result = new HashMap<>(detail);
        result.put("points", routes.points(id));
        result.put("keywords", routes.keywords(id));
        result.put("keywordIds", jdbc.queryForList("SELECT keyword_id FROM route_keyword WHERE route_id=? ORDER BY keyword_id", Long.class, id));
        return result;
    }

    public Map<String, Object> interaction(long id, String username) {
        Map<String, Object> route = publishedRoute(id);
        long uid = userId(username);
        Map<String, Object> result = new HashMap<>();
        result.put("liked", jdbc.queryForObject("SELECT COUNT(*) FROM route_like WHERE route_id=? AND user_id=? AND is_active=1", Integer.class, id, uid) > 0);
        result.put("favorited", jdbc.queryForObject("SELECT COUNT(*) FROM route_favorite WHERE route_id=? AND user_id=? AND is_active=1", Integer.class, id, uid) > 0);
        result.put("checkedIn", jdbc.queryForObject("SELECT COUNT(*) FROM route_checkin WHERE route_id=? AND user_id=?", Integer.class, id, uid) > 0);
        result.put("ownRoute", number(route.get("publisher_id")) == uid);
        return result;
    }

    public Map<String, Object> reviewDetail(long id) {
        Map<String, Object> result = new HashMap<>(row("""
            SELECT r.route_id AS routeId,r.title,r.description,r.cover_url AS coverUrl,
                   r.publisher_id AS publisherId,u.username AS publisherUsername,u.nickname AS publisherNickname,
                   r.route_kind AS routeKind,r.route_status AS routeStatus,
                   r.available_from AS availableFrom,r.available_until AS availableUntil,
                   r.checkin_bonus_points AS checkinBonusPoints,
                   r.reward_total_slots AS rewardTotalSlots,r.reward_claimed_slots AS rewardClaimedSlots,
                   r.reward_deadline AS rewardDeadline,r.reward_escrow_points AS rewardEscrowPoints,
                   r.reward_refund_reason AS rewardRefundReason,r.version,r.created_at AS createdAt,
                   r.published_at AS publishedAt,r.reviewed_at AS reviewedAt,r.reviewed_by AS reviewedBy
            FROM `route` r JOIN app_user u ON u.user_id=r.publisher_id WHERE r.route_id=?
            """, id));
        result.put("points", routes.points(id));
        result.put("keywords", routes.keywords(id));
        result.put("keywordIds", jdbc.queryForList("SELECT keyword_id FROM route_keyword WHERE route_id=? ORDER BY keyword_id", Long.class, id));
        return result;
    }

    @Transactional
    public long ensureKeyword(String name) {
        if (name == null || name.isBlank() || name.trim().length() > 50) throw bad("标签长度需为1到50");
        String tag = name.trim();
        jdbc.update("INSERT INTO keyword(keyword_name) VALUES(?) ON DUPLICATE KEY UPDATE keyword_id=LAST_INSERT_ID(keyword_id)", tag);
        Map<String, Object> keyword = row("SELECT keyword_id,is_active FROM keyword WHERE keyword_name=?", tag);
        if (number(keyword.get("is_active")) != 1) throw bad("该标签已停用，请选择其他标签");
        return number(keyword.get("keyword_id"));
    }

    public Map<String, Object> mapConfig() { return amap.config(); }

    public List<Map<String, Object>> searchPois(String q, String city) {
        return amap.search(q, city).stream().filter(p -> !isBlocked("AMAP", String.valueOf(p.get("poiId")))).toList();
    }

    public Map<String, Object> poi(String poiId) {
        Map<String, Object> point = amap.resolve(poiId);
        if (isBlocked("AMAP", poiId)) throw bad("该地点暂不可选");
        return point;
    }

    public List<Map<String, Object>> usedPois(double west, double east, double south, double north) {
        if (!Double.isFinite(west) || !Double.isFinite(east)
                || !Double.isFinite(south) || !Double.isFinite(north)
                || west < -180 || east > 180 || south < -90 || north > 90
                || west >= east || south >= north || east - west > 10 || north - south > 10)
            throw bad("地图范围无效，请放大地图后重试");
        // Legacy coordinates are WGS84 and may differ from the GCJ-02 map viewport.
        // Expand the SQL window, then the browser clips converted markers to the viewport.
        return jdbc.queryForList("""
            SELECT rp.provider,rp.poi_id AS poiId,MAX(rp.point_name) AS pointName,
                   MAX(rp.longitude) AS longitude,MAX(rp.latitude) AS latitude,
                   MAX(rp.address_text) AS addressText,
                   MAX(rp.coordinate_system) AS coordinateSystem
            FROM route_point rp JOIN `route` r ON r.route_id=rp.route_id
            LEFT JOIN poi_moderation m ON m.provider=rp.provider AND m.poi_id=rp.poi_id
            WHERE r.route_status='PUBLISHED' AND COALESCE(m.is_blocked,0)=0
              AND rp.longitude BETWEEN ? AND ? AND rp.latitude BETWEEN ? AND ?
            GROUP BY rp.provider,rp.poi_id
            ORDER BY COUNT(DISTINCT rp.route_id) DESC,rp.provider,rp.poi_id
            LIMIT 500
            """, Math.max(-180, west - 0.02), Math.min(180, east + 0.02),
                 Math.max(-90, south - 0.02), Math.min(90, north + 0.02));
    }

    private boolean isBlocked(String provider, String poiId) {
        Integer blocked = jdbc.queryForObject("SELECT COUNT(*) FROM poi_moderation WHERE provider=? AND poi_id=? AND is_blocked=1",
            Integer.class, provider, poiId);
        return blocked != null && blocked > 0;
    }

    public List<Map<String, Object>> routesByPoi(String provider, String poiId) {
        if (provider == null || !provider.matches("AMAP|LEGACY") || poiId == null
                || !poiId.matches("[A-Za-z0-9-]{1,80}")) throw bad("点位 ID 无效");
        return jdbc.queryForList("""
            SELECT r.route_id AS routeId,r.title,
            """ + RouteMapper.DISPLAY_COVER + """
            ,
                   r.description,r.published_at AS publishedAt
            FROM route_point rp JOIN `route` r ON r.route_id=rp.route_id
            WHERE rp.provider=? AND rp.poi_id=? AND r.route_status='PUBLISHED'
            ORDER BY r.published_at DESC,r.route_id DESC
            """, provider, poiId);
    }

    public List<Map<String, Object>> adminKeywords() {
        return jdbc.queryForList("""
            SELECT k.keyword_id AS keywordId,k.keyword_name AS keywordName,k.is_active AS active,
                   (SELECT COUNT(*) FROM route_keyword rk WHERE rk.keyword_id=k.keyword_id) AS routeCount
            FROM keyword k ORDER BY k.is_active DESC,k.keyword_id DESC
            """);
    }

    public List<Map<String, Object>> adminMapPoints() {
        return jdbc.queryForList("""
            SELECT p.provider,p.poi_id AS poiId,MAX(p.point_name) AS pointName,
                   COUNT(DISTINCT p.route_id) AS routeCount,
                   CASE WHEN MAX(COALESCE(m.is_blocked,0))=1 THEN 'DISABLED' ELSE 'ACTIVE' END AS pointStatus
            FROM route_point p LEFT JOIN poi_moderation m
              ON m.provider=p.provider AND m.poi_id=p.poi_id
            GROUP BY p.provider,p.poi_id ORDER BY routeCount DESC,p.provider,p.poi_id LIMIT 100
            """);
    }


    @Transactional
    public void setKeywordActive(long id, Boolean active) {
        if (active == null) throw bad("请指定标签是否启用");
        row("SELECT keyword_id FROM keyword WHERE keyword_id=? FOR UPDATE", id);
        jdbc.update("UPDATE keyword SET is_active=? WHERE keyword_id=?", active ? 1 : 0, id);
    }

    @Transactional
    public void setMapPointActive(String provider, String poiId, Boolean active) {
        if (active == null || provider == null || !provider.matches("AMAP|LEGACY")
                || poiId == null || !poiId.matches("[A-Za-z0-9-]{1,80}")) throw bad("点位状态或 ID 无效");
        jdbc.update("""
            INSERT INTO poi_moderation(provider,poi_id,is_blocked) VALUES(?,?,?)
            ON DUPLICATE KEY UPDATE is_blocked=VALUES(is_blocked)
            """, provider, poiId, active ? 0 : 1);
    }


    public List<Map<String, Object>> keywords() {
        return jdbc.queryForList(
            "SELECT keyword_id AS keywordId,keyword_name AS keywordName FROM keyword WHERE is_active=1 ORDER BY keyword_id");
    }

    public Map<String, Object> myInteractions(String username) {
        long uid = userId(username);
        String columns = """
            SELECT r.route_id AS routeId,r.title,r.route_status AS routeStatus,
            """ + RouteMapper.DISPLAY_COVER + """
            ,
                   r.description,r.route_kind AS routeKind,r.reward_total_slots AS rewardTotalSlots,
                   r.reward_escrow_points AS rewardEscrowPoints,r.checkin_bonus_points AS checkinBonusPoints,
                   r.reward_deadline AS rewardDeadline,
                   (SELECT COUNT(*) FROM route_like l WHERE l.route_id=r.route_id AND l.is_active=1) AS likeCount,
                   (SELECT COUNT(*) FROM route_favorite f WHERE f.route_id=r.route_id AND f.is_active=1) AS favoriteCount,
                   (SELECT COUNT(*) FROM route_checkin c WHERE c.route_id=r.route_id) AS checkinCount,
            """;
        String joins = " JOIN `route` r ON r.route_id=i.route_id WHERE i.user_id=?";
        var favorites = jdbc.queryForList(columns + "i.updated_at AS interactedAt FROM route_favorite i" + joins
            + " AND i.is_active=1 ORDER BY i.updated_at DESC,i.favorite_id DESC", uid);
        var likes = jdbc.queryForList(columns + "i.updated_at AS interactedAt FROM route_like i" + joins
            + " AND i.is_active=1 ORDER BY i.updated_at DESC,i.like_id DESC", uid);
        var checkins = jdbc.queryForList(columns + "i.checked_in_at AS interactedAt,i.note FROM route_checkin i" + joins
            + " ORDER BY i.checked_in_at DESC,i.checkin_id DESC", uid);
        return Map.of("favorites", favorites, "likes", likes, "checkins", checkins);
    }

    public List<Map<String, Object>> myRoutes(String username) {
        return jdbc.queryForList("""
            SELECT r.route_id AS routeId,title,
            """ + RouteMapper.DISPLAY_COVER + """
            ,route_kind AS routeKind,route_status AS routeStatus,
                   checkin_bonus_points AS checkinBonusPoints,reward_total_slots AS rewardTotalSlots,
                   reward_claimed_slots AS rewardClaimedSlots,reward_deadline AS rewardDeadline,
                   reward_escrow_points AS rewardEscrowPoints,reward_refund_reason AS rewardRefundReason,
                   created_at AS createdAt FROM `route` r
            WHERE publisher_id=? ORDER BY created_at DESC,route_id DESC
            """, userId(username));
    }

    public List<Map<String, Object>> pendingRoutes() {
        return jdbc.queryForList("""
            SELECT r.route_id AS routeId,r.title,r.description,r.publisher_id AS publisherId,
                   u.nickname AS publisherNickname,r.version,r.created_at AS createdAt,
            """ + RouteMapper.DISPLAY_COVER + """
            FROM `route` r JOIN app_user u ON u.user_id=r.publisher_id
            WHERE r.route_status='PENDING' ORDER BY r.created_at,r.route_id
            """);
    }

    public List<Map<String, Object>> pendingUsers() {
        return jdbc.queryForList("""
            SELECT user_id AS userId,username,nickname,account_status AS accountStatus,registered_at AS registeredAt
            FROM app_user WHERE account_status='PENDING' ORDER BY registered_at
            """);
    }

    public List<Map<String, Object>> adminUsers() {
        return jdbc.queryForList("""
            SELECT u.user_id AS userId,u.username,u.nickname,u.account_status AS accountStatus,
                   u.registered_at AS registeredAt,u.reviewed_at AS reviewedAt,u.reviewed_by AS reviewedBy,
                   (SELECT GROUP_CONCAT(r.role_name SEPARATOR '、') FROM user_role ur
                    JOIN app_role r ON r.role_id=ur.role_id WHERE ur.user_id=u.user_id) AS roleNames
            FROM app_user u ORDER BY user_id DESC LIMIT 100
            """);
    }

    public List<Map<String, Object>> adminProducts() {
        return jdbc.queryForList("""
            SELECT product_id AS productId,product_name AS productName,image_url AS imageUrl,
                   points_price AS pointsPrice,stock_quantity AS stockQuantity,
                   product_status AS productStatus
            FROM reward_product ORDER BY product_id DESC LIMIT 100
            """);
    }

    public long pendingOrderCount() {
        return jdbc.queryForObject(
                "SELECT COUNT(*) FROM redemption_order WHERE order_status = 'PENDING_PICKUP'", Long.class);
    }

    public List<Map<String, Object>> adminOrders() {
        return jdbc.queryForList("""
            SELECT redemption_id AS redemptionId,order_status AS orderStatus,
                   quantity,unit_points_snapshot AS unitPointsSnapshot,
                   redeemed_at AS redeemedAt,user_id AS userId,nickname,
                   product_name AS productName
            FROM v_admin_redemptions
            ORDER BY (order_status = 'PENDING_PICKUP') DESC, redeemed_at DESC, redemption_id DESC
            LIMIT 100
            """);
    }


    @Transactional
    public long createKeyword(String name) {
        if (name == null || name.isBlank() || name.length() > 50) throw bad("标签长度需为1到50");
        try {
            return insert("INSERT INTO keyword(keyword_name) VALUES(?)", name);
        } catch (DuplicateKeyException ex) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "标签已存在");
        }
    }

    private boolean validImageUrl(String value) {
        return value == null || value.isBlank() || value.matches("/media/[a-f0-9-]+\\.png")
            || value.matches("https?://[^\\s]+");
    }

    @Transactional
    public long createRoute(String username, ApiController.RouteRequest request) {
        long publisher = userId(username);
        validateRoute(publisher, request);
        String kind = request.routeKind() == null ? "NORMAL" : request.routeKind();
        int bonus = rewardPoints(request);
        if (kind.equals("NORMAL") && bonus > 0)
            jdbc.queryForObject("SELECT user_id FROM app_user WHERE user_id=? FOR UPDATE",Long.class,publisher);
        long id = insert("""
            INSERT INTO `route`(title,description,cover_url,publisher_id,route_kind,route_status,
            recommended_minutes,available_from,available_until,checkin_bonus_points)
            VALUES(?,?,?,?,?,'PENDING',?,?,?,?)
            """, request.title().trim(), request.description() == null ? "" : request.description().trim(), request.coverUrl(), publisher, kind, 60,
            request.availableFrom() == null ? null : Timestamp.valueOf(request.availableFrom()),
            request.availableUntil() == null ? null : Timestamp.valueOf(request.availableUntil()), bonus);
        saveRouteRelations(id, request, Map.of());
        reserveBounty(id, publisher, request);
        if (previews != null) previews.scheduleAfterCommit(id);
        return id;
    }

    private long value(Map<String,Object> route, String key) {
        return route.get(key) instanceof Number n ? n.longValue() : 0L;
    }

    private long lockedBalance(long user) {
        return jdbc.queryForObject("SELECT COALESCE(SUM(change_points),0) FROM point_ledger WHERE user_id=? FOR UPDATE",Long.class,user);
    }

    private boolean sameBounty(Map<String,Object> current, ApiController.RouteRequest request) {
        String kind = request.routeKind() == null ? "NORMAL" : request.routeKind();
        return "NORMAL".equals(current.get("route_kind")) && "NORMAL".equals(kind)
            && value(current,"checkin_bonus_points") == rewardPoints(request)
            && value(current,"reward_total_slots") == (request.rewardTotalSlots() == null ? 0 : request.rewardTotalSlots())
            && java.util.Objects.equals(databaseTime(current.get("reward_deadline")), request.rewardDeadline());
    }

    private void bountyLedger(long user, int delta, String type, String key, long route, Long checkin, String reason) {
        jdbc.update("INSERT INTO point_ledger(user_id,change_points,event_type,event_key,route_id,checkin_id,remark) VALUES(?,?,?,?,?,?,?)",
            user,delta,type,key,route,checkin,reason);
    }

    private void reserveBounty(long id, long publisher, ApiController.RouteRequest request) {
        int points = rewardPoints(request);
        if (!"OFFICIAL_EVENT".equals(request.routeKind()) && points > 0) {
            int total = Math.multiplyExact(points, request.rewardTotalSlots());
            jdbc.queryForObject("SELECT user_id FROM app_user WHERE user_id=? FOR UPDATE",Long.class,publisher);
            if (lockedBalance(publisher) < total) throw bad("可用积分不足，悬赏需预扣 " + total + " 积分");
            long batch = jdbc.queryForObject("SELECT reward_batch FROM `route` WHERE route_id=?",Long.class,id) + 1;
            bountyLedger(publisher,-total,"BOUNTY_HOLD","BOUNTY_HOLD:"+id+":"+batch,id,null,"路线悬赏预扣："+request.rewardTotalSlots()+"份，每份"+points+"积分");
            jdbc.update("UPDATE `route` SET reward_total_slots=?,reward_claimed_slots=0,reward_deadline=?,reward_escrow_points=?,reward_batch=?,reward_refund_reason=NULL WHERE route_id=?",
                request.rewardTotalSlots(),Timestamp.valueOf(request.rewardDeadline()),total,batch,id);
        } else {
            jdbc.update("UPDATE `route` SET reward_total_slots=0,reward_claimed_slots=0,reward_deadline=NULL,reward_escrow_points=0,reward_refund_reason=NULL WHERE route_id=?",id);
        }
    }

    private boolean refundBountyLocked(Map<String,Object> route, String reason) {
        int held = (int) value(route,"reward_escrow_points");
        if (held <= 0) return false;
        long id = value(route,"route_id"), publisher = value(route,"publisher_id"), batch = value(route,"reward_batch");
        jdbc.queryForObject("SELECT user_id FROM app_user WHERE user_id=? FOR UPDATE",Long.class,publisher);
        bountyLedger(publisher,held,"BOUNTY_REFUND","BOUNTY_REFUND:"+id+":"+batch,id,null,"未领取悬赏退回："+reason);
        jdbc.update("UPDATE `route` SET reward_escrow_points=0,reward_refund_reason=? WHERE route_id=?",reason,id);
        route.put("reward_escrow_points",0); route.put("reward_refund_reason",reason);
        return true;
    }

    private boolean refundIfExpired(Map<String,Object> route, LocalDateTime now) {
        LocalDateTime deadline = databaseTime(route.get("reward_deadline"));
        return deadline != null && !now.isBefore(deadline) && refundBountyLocked(route,"EXPIRED");
    }

    @Transactional
    public boolean refundExpiredReward(long id) {
        return refundIfExpired(row("SELECT * FROM `route` WHERE route_id=? FOR UPDATE",id),LocalDateTime.now());
    }

    private int rewardPoints(ApiController.RouteRequest request) {
        return request.checkinBonusPoints() == null ? ("OFFICIAL_EVENT".equals(request.routeKind()) ? 100 : 0) : request.checkinBonusPoints();
    }

    private List<ApiController.RoutePoi> selectedPois(ApiController.RouteRequest request) {
        if (request.points() != null) return request.points();
        // Old numeric request objects are retained for Java callers. Their synthetic IDs
        // still need to resolve through the external provider, so arbitrary coordinates cannot be saved.
        if (request.pointIds() == null || request.pointIds().stream().anyMatch(java.util.Objects::isNull)) return null;
        Map<Long, ApiController.PointContent> contents = new HashMap<>();
        if (request.pointContents() != null) for (var c : request.pointContents()) {
            if (c != null && c.pointId() != null) contents.put(c.pointId(), c);
        }
        return request.pointIds().stream().map(id -> {
            var content = contents.get(id);
            return new ApiController.RoutePoi("AMAP", String.format("T%09d", id),
                content == null ? null : content.description(), content == null ? null : content.imageUrl());
        }).toList();
    }

    private void validateRoute(long publisher, ApiController.RouteRequest request) {
        validateRoute(publisher, request, false);
    }

    private void validateRoute(long publisher, ApiController.RouteRequest request, boolean preserveBounty) {
        if (request.title() == null || request.title().isBlank()
                || (request.description() != null && request.description().length() > 5000)
                || request.title().length() > 120
                || (request.coverUrl() != null && (request.coverUrl().length() > 500 || !validImageUrl(request.coverUrl())))
                || selectedPois(request) == null || selectedPois(request).size() < 2
                || selectedPois(request).size() > 100) throw bad("请填写标题、合法图片地址及2到100个不重复点位；介绍最多5000字");
        var pointKeys = new HashSet<String>();
        for (var point : selectedPois(request)) {
            if (point == null || point.provider() == null || point.poiId() == null
                    || !point.provider().matches("AMAP|LEGACY")
                    || !point.poiId().matches("[A-Za-z0-9-]{1,80}")
                    || !pointKeys.add(point.provider() + ":" + point.poiId())
                    || (point.description() != null && point.description().length() > 2000)
                    || (point.imageUrl() != null && (point.imageUrl().length() > 500 || !validImageUrl(point.imageUrl()))))
                throw bad("点位不能重复，介绍最多2000字，图片需为合法地址");
        }
        String kind = request.routeKind() == null ? "NORMAL" : request.routeKind();
        if (!kind.equals("NORMAL") && !kind.equals("OFFICIAL_EVENT")) throw bad("路线类型无效");
        int bonus = rewardPoints(request);
        if (bonus < 0 || bonus > 1000) throw bad("活动奖励需为0到1000积分");
        if (kind.equals("NORMAL") && bonus > 0) {
            if (request.rewardTotalSlots() == null || request.rewardTotalSlots() < 1 || request.rewardTotalSlots() > 10000
                    || request.rewardDeadline() == null || (!preserveBounty && !request.rewardDeadline().isAfter(LocalDateTime.now())))
                throw bad("悬赏需设置1到10000个名额及未来的奖励截止时间");
        } else if ((request.rewardTotalSlots() != null && request.rewardTotalSlots() != 0) || request.rewardDeadline() != null) {
            throw bad("只有开启悬赏的普通路线需要名额和奖励截止时间");
        }
        if (kind.equals("OFFICIAL_EVENT") && bonus < 1) throw bad("官方活动奖励需为1到1000积分");
        if (request.availableFrom() != null && request.availableUntil() != null
                && !request.availableUntil().isAfter(request.availableFrom())) throw bad("结束时间必须晚于开始时间");
        if (kind.equals("OFFICIAL_EVENT")) {
            if (request.availableFrom() == null || request.availableUntil() == null) throw bad("官方活动必须设置有效期");
            Integer official = jdbc.queryForObject(
                "SELECT COUNT(*) FROM user_role ur JOIN app_role r ON r.role_id=ur.role_id WHERE ur.user_id=? AND r.role_code IN ('OFFICIAL','ADMIN')",
                Integer.class, publisher);
            if (official == null || official == 0) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "需要管理员或官方人员角色");
        }
        List<Long> keywords = request.keywordIds() == null ? List.of() : request.keywordIds();
        if (keywords.size() > 20 || keywords.stream().anyMatch(java.util.Objects::isNull)
                || new HashSet<>(keywords).size() != keywords.size()) throw bad("标签不能重复且最多20个");
        for (Long keywordId : keywords) {
            Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM keyword WHERE keyword_id=? AND is_active=1", Integer.class, keywordId);
            if (count == null || count == 0) throw bad("标签不存在或已停用: " + keywordId);
        }
    }

    private void saveRouteRelations(long id, ApiController.RouteRequest request, Map<String, Map<String, Object>> prior) {
        var points = selectedPois(request);
        for (int i = 0; i < points.size(); i++) {
            var point = points.get(i);
            if (isBlocked(point.provider(), point.poiId())) throw bad("该点位已被管理员停用");
            var snapshot = prior.get(point.provider() + ":" + point.poiId());
            if (snapshot == null) {
                if ("AMAP".equals(point.provider())) snapshot = amap.resolve(point.poiId());
                else {
                    var published = jdbc.queryForList("""
                        SELECT rp.point_name AS pointName,rp.longitude,rp.latitude,
                               rp.address_text AS addressText,rp.coordinate_system AS coordinateSystem
                        FROM route_point rp JOIN `route` r ON r.route_id=rp.route_id
                        WHERE rp.provider='LEGACY' AND rp.poi_id=? AND r.route_status='PUBLISHED'
                        ORDER BY r.published_at DESC,rp.route_id DESC LIMIT 1
                        """, point.poiId());
                    if (published.isEmpty()) throw bad("历史点位不存在或不再公开");
                    snapshot = published.get(0);
                }
            }
            jdbc.update("""
                INSERT INTO route_point(route_id,sequence_no,provider,poi_id,point_name,longitude,
                    latitude,address_text,coordinate_system,description,image_url)
                VALUES(?,?,?,?,?,?,?,?,?,?,?)
                """, id, i + 1, point.provider(), point.poiId(), snapshot.get("pointName"),
                snapshot.get("longitude"), snapshot.get("latitude"), snapshot.get("addressText"),
                snapshot.get("coordinateSystem"), point.description(), point.imageUrl());
        }
        if (request.keywordIds() != null) for (Long keywordId : request.keywordIds())
            jdbc.update("INSERT INTO route_keyword(route_id,keyword_id) VALUES(?,?)", id, keywordId);
    }

    public Map<String, Object> ownRouteDetail(long id, String username) {
        long owner = number(row("SELECT publisher_id FROM `route` WHERE route_id=?", id).get("publisher_id"));
        if (owner != userId(username)) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "只能查看自己的未公开路线");
        return reviewDetail(id);
    }

    @Transactional
    public void updateRoute(long id, String username, ApiController.RouteRequest request) {
        long publisher = userId(username);
        Map<String, Object> current = row("SELECT * FROM `route` WHERE route_id=? FOR UPDATE", id);
        if (number(current.get("publisher_id")) != publisher)
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "只能编辑自己的路线");
        if (request.expectedVersion() == null || number(current.get("version")) != request.expectedVersion())
            throw new ResponseStatusException(HttpStatus.CONFLICT, "路线已被修改，请重新打开编辑页面");
        boolean preserveBounty = sameBounty(current, request)
            && (current.get("reward_refund_reason") == null || "EXPIRED".equals(current.get("reward_refund_reason")));
        validateRoute(publisher, request, preserveBounty);
        if (preserveBounty) refundIfExpired(current, LocalDateTime.now());
        else refundBountyLocked(current, "EDITED");
        jdbc.update("""
            UPDATE `route` SET title=?,description=?,cover_url=?,route_kind=?,
              available_from=?,available_until=?,checkin_bonus_points=?,route_status='PENDING',
              published_at=NULL,reviewed_at=NULL,reviewed_by=NULL,version=version+1 WHERE route_id=?
            """, request.title().trim(), request.description() == null ? "" : request.description().trim(), request.coverUrl(),
            request.routeKind() == null ? "NORMAL" : request.routeKind(),
            request.availableFrom() == null ? null : Timestamp.valueOf(request.availableFrom()),
            request.availableUntil() == null ? null : Timestamp.valueOf(request.availableUntil()),
            rewardPoints(request), id);
        Map<String, Map<String, Object>> prior = new HashMap<>();
        for (var p : routes.points(id)) prior.put(p.get("provider") + ":" + p.get("poiId"), p);
        jdbc.update("DELETE FROM route_point WHERE route_id=?", id);
        jdbc.update("DELETE FROM route_keyword WHERE route_id=?", id);
        saveRouteRelations(id, request, prior);
        if (!preserveBounty) reserveBounty(id, publisher, request);
        if (previews != null) previews.scheduleAfterCommit(id);
    }

    @Transactional
    public void reviewRoute(long routeId, String admin, boolean approve) {
        reviewRoute(routeId, admin, approve, null);
    }

    @Transactional
    public void reviewRoute(long routeId, String admin, boolean approve, Long version) {
        var current = row("SELECT * FROM `route` WHERE route_id=? FOR UPDATE", routeId);
        String status = (String) current.get("route_status");
        if (version != null && number(current.get("version")) != version)
            throw new ResponseStatusException(HttpStatus.CONFLICT, "路线内容已更新，请重新查看后审核");
        if (!"PENDING".equals(status)) throw new ResponseStatusException(HttpStatus.CONFLICT, "仅待审核路线可审核");
        int points = jdbc.queryForObject("SELECT COUNT(*) FROM route_point WHERE route_id=?", Integer.class, routeId);
        if (approve && points < 2) throw bad("路线至少需要两个点位");
        if (approve) refundIfExpired(current, LocalDateTime.now());
        else refundBountyLocked(current, "REJECTED");
        jdbc.update("""
            UPDATE `route` SET route_status=?, reviewed_by=?, reviewed_at=NOW(),
                published_at=CASE WHEN ?='PUBLISHED' THEN NOW() ELSE NULL END WHERE route_id=?
            """, approve ? "PUBLISHED" : "REJECTED", userId(admin),
            approve ? "PUBLISHED" : "REJECTED", routeId);
        if (approve && previews != null) previews.scheduleAfterCommit(routeId);
    }

    @Transactional
    public void reviewUser(long targetId, String admin, boolean approve) {
        int n = jdbc.update("""
            UPDATE app_user SET account_status=?,reviewed_by=?,reviewed_at=NOW()
            WHERE user_id=? AND account_status='PENDING'
            """, approve ? "ACTIVE" : "DISABLED", userId(admin), targetId);
        if (n == 0) throw new ResponseStatusException(HttpStatus.CONFLICT, "仅待审核用户可审核");
    }

    @Transactional
    public void grantRole(long targetId, String role, String admin) {
        if (!List.of("USER", "OFFICIAL", "ADMIN").contains(role)) throw bad("角色无效");
        if (!jdbc.queryForList("SELECT user_id FROM app_user WHERE user_id=?", Long.class, targetId).isEmpty()) {
            jdbc.update("""
                INSERT IGNORE INTO user_role(user_id,role_id,assigned_by)
                SELECT ?,role_id,? FROM app_role WHERE role_code=?
                """, targetId, userId(admin), role);
        } else throw new ResponseStatusException(HttpStatus.NOT_FOUND, "用户不存在");
    }

    private Map<String, Object> publishedRoute(long id) {
        Map<String, Object> route = row(
            "SELECT * FROM `route` WHERE route_id=? FOR UPDATE",
            id);
        if (!"PUBLISHED".equals(route.get("route_status")))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "路线尚未发布");
        return route;
    }

    private void ledger(long userId, int delta, String type, String key, String rule,
                        Long likeId, Long favoriteId, Long checkinId, Long orderId, String remark) {
        if (delta == 0) return;
        jdbc.update("""
            INSERT INTO point_ledger(user_id,change_points,event_type,event_key,rule_code,
                like_id,favorite_id,checkin_id,redemption_id,remark)
            VALUES(?,?,?,?,?,?,?,?,?,?)
            """, userId, delta, type, key, rule, likeId, favoriteId, checkinId, orderId, remark);
    }

    @Transactional
    public void setInteraction(long routeId, String username, boolean like, boolean active) {
        long userId = userId(username);
        publishedRoute(routeId);
        String table = like ? "route_like" : "route_favorite";
        String firstColumn = like ? "first_liked_at" : "first_favorited_at";
        if (!active) {
            jdbc.update("UPDATE " + table + " SET is_active=0,updated_at=NOW() WHERE user_id=? AND route_id=?",
                userId, routeId);
            return;
        }
        int added = jdbc.update("INSERT IGNORE INTO " + table
            + "(user_id,route_id,is_active," + firstColumn + ",updated_at) VALUES(?,?,1,NOW(),NOW())",
            userId, routeId);
        if (added == 0) {
            jdbc.update("UPDATE " + table + " SET is_active=1,updated_at=NOW() WHERE user_id=? AND route_id=?",
                userId, routeId);

        }
    }

    public long balance(long userId) {
        Long total = jdbc.queryForObject(
            "SELECT COALESCE(SUM(change_points),0) FROM point_ledger WHERE user_id=?", Long.class, userId);
        return total == null ? 0 : total;
    }

    private LocalDateTime databaseTime(Object value) {
        if (value == null) return null;
        if (value instanceof LocalDateTime time) return time;
        if (value instanceof Timestamp time) return time.toLocalDateTime();
        throw new IllegalStateException("Unsupported database date type");
    }

    @Transactional
    public long checkin(long routeId, String username, String note) {
        if (note != null && note.length() > 300) throw bad("心得最多300字");
        long userId = userId(username);
        Map<String, Object> route = publishedRoute(routeId);
        LocalDateTime now = LocalDateTime.now();
        LocalDateTime from = databaseTime(route.get("available_from"));
        LocalDateTime until = databaseTime(route.get("available_until"));
        if ((from != null && now.isBefore(from))
                || (until != null && !now.isBefore(until)))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "路线当前不可打卡");
        refundIfExpired(route, now);
        long publisher = number(route.get("publisher_id"));
        LocalDateTime bountyDeadline = databaseTime(route.get("reward_deadline"));
        if (publisher != userId && ("OFFICIAL_EVENT".equals(route.get("route_kind"))
                || (bountyDeadline != null && now.isBefore(bountyDeadline) && value(route,"reward_escrow_points") > 0)))
            jdbc.queryForObject("SELECT user_id FROM app_user WHERE user_id=? FOR UPDATE",Long.class,userId);
        long checkinId;
        try {
            checkinId = insert("INSERT INTO route_checkin(user_id,route_id,note) VALUES(?,?,?)",
                userId, routeId, note);
        } catch (DuplicateKeyException ex) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "这条路线已经打卡");
        }
        jdbc.update("""
            INSERT INTO checkin_poi(checkin_id,provider,poi_id,point_name)
            SELECT ?,provider,poi_id,point_name FROM route_point WHERE route_id=?
            """, checkinId, routeId);
        if ("OFFICIAL_EVENT".equals(route.get("route_kind")) && publisher != userId) {
            int points = ((Number) route.get("checkin_bonus_points")).intValue();
            if (points > 0) {
                jdbc.queryForObject("SELECT user_id FROM app_user WHERE user_id=? FOR UPDATE", Long.class, userId);
                ledger(userId, points, "BONUS_CREDIT", "OFFICIAL_CHECKIN:" + checkinId,
                    null, null, null, checkinId, null, "官方活动平台奖励");
            }
        } else if ("NORMAL".equals(route.get("route_kind")) && publisher != userId) {
            int points = ((Number) route.get("checkin_bonus_points")).intValue();
            LocalDateTime deadline = databaseTime(route.get("reward_deadline"));
            if (points > 0 && deadline != null && now.isBefore(deadline)
                    && value(route, "reward_escrow_points") >= points) {
                jdbc.queryForObject("SELECT user_id FROM app_user WHERE user_id=? FOR UPDATE", Long.class, userId);
                int paid = jdbc.update("UPDATE `route` SET reward_escrow_points=reward_escrow_points-?,reward_claimed_slots=reward_claimed_slots+1 WHERE route_id=? AND reward_escrow_points>=?", points, routeId, points);
                if (paid == 1) bountyLedger(userId, points, "BONUS_CREDIT", "BOUNTY_CHECKIN:" + checkinId, routeId, checkinId, "领取路线限量悬赏");
            }
        }
        return checkinId;
    }

    public long checkinReward(long id, String username) {
        return jdbc.queryForObject("SELECT COALESCE(SUM(change_points),0) FROM point_ledger WHERE checkin_id=? AND user_id=? AND event_type='BONUS_CREDIT'",
            Long.class, id, userId(username));
    }

    public List<Map<String, Object>> products() {
        return jdbc.queryForList("""
            SELECT product_id AS productId,product_name AS productName,image_url AS imageUrl,description,
                   points_price AS pointsPrice,stock_quantity AS stockQuantity
            FROM reward_product WHERE product_status='ON_SALE'
            ORDER BY points_price,product_id
            """);
    }

    public List<Map<String, Object>> myOrders(String username) {
        return jdbc.queryForList("""
            SELECT o.redemption_id AS redemptionId,p.product_name AS productName,p.image_url AS imageUrl,
                   o.quantity,o.unit_points_snapshot AS unitPoints,o.order_status AS orderStatus,
                   o.pickup_code AS pickupCode,o.redeemed_at AS redeemedAt
            FROM redemption_order o JOIN reward_product p ON p.product_id=o.product_id
            WHERE o.user_id=? ORDER BY o.redeemed_at DESC,o.redemption_id DESC
            """, userId(username));
    }

    @Transactional
    public void closeRoute(long id, String username) {
        Map<String, Object> route = row(
            "SELECT * FROM `route` WHERE route_id=? FOR UPDATE", id);
        if (number(route.get("publisher_id")) != userId(username))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "只能关闭自己发布的路线");
        if (!"PUBLISHED".equals(route.get("route_status")))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "仅已发布路线可关闭");
        refundBountyLocked(route, "CLOSED");
        jdbc.update("CALL sp_close_published_route(?,?)", id, userId(username));
    }

    @Transactional
    public void offSaleProduct(long id) {
        int n = jdbc.update("UPDATE reward_product SET product_status='OFF_SALE' WHERE product_id=?", id);
        if (n == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "商品不存在");
    }

    @Transactional
    public void restockProduct(long id, int quantity) {
        if (quantity < 1 || quantity > 100000) throw bad("补货数量需为1到100000");
        int n = jdbc.update("UPDATE reward_product SET stock_quantity=stock_quantity+? WHERE product_id=?",
            quantity, id);
        if (n == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "商品不存在");
    }

    @Transactional
    public long createProduct(ApiController.ProductRequest request) {
        if (request.name() == null || request.name().isBlank()
                || request.pointsPrice() == null || request.pointsPrice() <= 0
                || request.stock() == null || request.stock() < 0) throw bad("商品名称、正数价格和非负库存必填");
        if(request.imageUrl()!=null && (request.imageUrl().length()>500 || !validImageUrl(request.imageUrl()))) throw bad("图片地址不合法");
        return insert("""
            INSERT INTO reward_product(product_name,description,points_price,stock_quantity,image_url,product_status)
            VALUES(?,?,?,?,?,'ON_SALE')
            """, request.name(), request.description(), request.pointsPrice(), request.stock(), request.imageUrl());
    }

    @Transactional
    public long redeem(long productId, String username, int quantity) {
        if (quantity < 1 || quantity > 100) throw bad("数量需为1到100");
        long userId = userId(username);
        jdbc.queryForObject("SELECT user_id FROM app_user WHERE user_id=? FOR UPDATE", Long.class, userId);
        Map<String, Object> product = row(
            "SELECT points_price,stock_quantity,product_status FROM reward_product WHERE product_id=? FOR UPDATE",
            productId);
        if (!"ON_SALE".equals(product.get("product_status"))) throw bad("商品已下架");
        long total = number(product.get("points_price")) * quantity;
        if (total > Integer.MAX_VALUE) throw bad("本次兑换积分超出允许范围");
        if (number(product.get("stock_quantity")) < quantity || lockedBalance(userId) < total)
            throw new ResponseStatusException(HttpStatus.CONFLICT, "库存或积分不足");
        jdbc.update("UPDATE reward_product SET stock_quantity=stock_quantity-? WHERE product_id=?",
            quantity, productId);
        long orderId = insert("""
            INSERT INTO redemption_order(user_id,product_id,quantity,unit_points_snapshot,
                order_status,pickup_code) VALUES(?,?,?,?,'PENDING_PICKUP',?)
            """, userId, productId, quantity, product.get("points_price"),
            UUID.randomUUID().toString().replace("-", "").substring(0, 12));
        ledger(userId, Math.toIntExact(-total), "REDEEM_DEBIT", "REDEEM:" + orderId,
            null, null, null, null, orderId, null);
        return orderId;
    }

    @Transactional
    public void cancelOrder(long orderId, String username) {
        long userId = userId(username);
        jdbc.queryForObject("SELECT user_id FROM app_user WHERE user_id=? FOR UPDATE", Long.class, userId);
        Map<String, Object> order = row("""
            SELECT user_id,product_id,quantity,unit_points_snapshot,order_status
            FROM redemption_order WHERE redemption_id=? FOR UPDATE
            """, orderId);
        if (number(order.get("user_id")) != userId)
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "不能取消其他人的订单");
        if (!"PENDING_PICKUP".equals(order.get("order_status")))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "订单不能取消");
        jdbc.update("UPDATE redemption_order SET order_status='CANCELLED' WHERE redemption_id=?", orderId);
        jdbc.update("UPDATE reward_product SET stock_quantity=stock_quantity+? WHERE product_id=?",
            order.get("quantity"), order.get("product_id"));
        int refund = Math.toIntExact(number(order.get("quantity")) * number(order.get("unit_points_snapshot")));
        ledger(userId, refund, "REDEEM_REFUND", "REFUND:" + orderId,
            null, null, null, null, orderId, null);
    }

    @Transactional
    public void fulfillOrder(long orderId) {
        int changed = jdbc.update("""
            UPDATE redemption_order SET order_status='FULFILLED',fulfilled_at=NOW()
            WHERE redemption_id=? AND order_status='PENDING_PICKUP'
            """, orderId);
        if (changed == 0) throw new ResponseStatusException(HttpStatus.CONFLICT, "订单不存在或不可领取");
    }

    @Transactional
    public void grantPoints(long targetId, int points, String reason) {
        if (points < 1 || points > 100000 || reason == null || reason.isBlank())
            throw bad("积分需为1到100000，并填写原因");
        row("SELECT user_id FROM app_user WHERE user_id=?", targetId);
        ledger(targetId, points, "ADMIN_ADJUST", "ADMIN:" + UUID.randomUUID(),
            null, null, null, null, null, reason);
    }

    public Map<String, Object> statistics(LocalDate from, LocalDate to) {
        return new StatisticsService(jdbc).statistics(from, to);
    }

    public List<Map<String, Object>> rankings(String kind) {
        return switch (kind) {
            case "routes" -> jdbc.queryForList("""
                SELECT r.route_id AS routeId,r.title,COUNT(f.favorite_id) AS score
                FROM `route` r LEFT JOIN route_favorite f
                  ON f.route_id=r.route_id AND f.is_active=1
                WHERE r.route_status='PUBLISHED'
                GROUP BY r.route_id,r.title ORDER BY score DESC,r.route_id LIMIT 20
                """);
            case "users" -> jdbc.queryForList("""
                SELECT u.user_id AS userId,u.nickname,
                       COALESCE(SUM(l.change_points),0) AS score
                FROM app_user u LEFT JOIN point_ledger l ON l.user_id=u.user_id
                WHERE u.account_status='ACTIVE'
                  AND EXISTS (SELECT 1 FROM user_role ur JOIN app_role r ON r.role_id=ur.role_id
                              WHERE ur.user_id=u.user_id AND r.role_code='USER')
                GROUP BY u.user_id,u.nickname ORDER BY score DESC,u.user_id LIMIT 20
                """);
            case "points" -> jdbc.queryForList("""
                SELECT places.provider,places.poi_id AS poiId,places.point_name AS pointName,
                       COALESCE(popularity.score,0) AS score
                FROM (
                  SELECT provider,poi_id,MAX(point_name) AS point_name FROM (
                    SELECT provider,poi_id,point_name FROM route_point
                    UNION ALL
                    SELECT provider,poi_id,point_name FROM checkin_poi
                  ) known_places GROUP BY provider,poi_id
                ) places
                LEFT JOIN (
                  SELECT provider,poi_id,COUNT(*) AS score FROM checkin_poi GROUP BY provider,poi_id
                ) popularity ON popularity.provider=places.provider AND popularity.poi_id=places.poi_id
                LEFT JOIN poi_moderation moderation
                  ON moderation.provider=places.provider AND moderation.poi_id=places.poi_id
                WHERE COALESCE(moderation.is_blocked,0)=0
                ORDER BY score DESC,places.provider,places.poi_id LIMIT 20
                """);
            default -> throw bad("排行类型需为 routes、users 或 points");
        };
    }
}
