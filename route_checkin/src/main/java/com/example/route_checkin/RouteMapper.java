package com.example.route_checkin;

import java.util.List;
import java.util.Map;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Options;

@Mapper
public interface RouteMapper {
    @Select("""
        <script>
        SELECT r.route_id AS routeId, r.version, r.title, r.description, r.cover_url AS coverUrl, r.route_kind AS routeKind, r.recommended_minutes AS recommendedMinutes,
               r.published_at AS publishedAt, u.nickname AS publisherNickname,
               r.checkin_bonus_points AS checkinBonusPoints,r.reward_total_slots AS rewardTotalSlots,
               r.reward_claimed_slots AS rewardClaimedSlots,r.reward_deadline AS rewardDeadline,
               r.reward_escrow_points AS rewardEscrowPoints,r.reward_refund_reason AS rewardRefundReason,
               (SELECT COUNT(*) FROM route_like l WHERE l.route_id=r.route_id AND l.is_active=1) AS likeCount,
               (SELECT COUNT(*) FROM route_checkin c WHERE c.route_id=r.route_id) AS checkinCount,
               (SELECT COUNT(*) FROM route_favorite f
                WHERE f.route_id = r.route_id AND f.is_active = 1) AS favoriteCount
        FROM `route` r JOIN app_user u ON u.user_id = r.publisher_id
        WHERE r.route_status = 'PUBLISHED'
        <if test="keyword != null and keyword != ''">
          AND EXISTS (SELECT 1 FROM route_keyword rk JOIN keyword k
                      ON k.keyword_id = rk.keyword_id
                      WHERE rk.route_id = r.route_id AND k.keyword_name = #{keyword})
        </if>
        <if test="q != null and q != ''">
          AND (r.title LIKE CONCAT('%', #{q}, '%')
               OR r.description LIKE CONCAT('%', #{q}, '%'))
        </if>
        <choose>
          <when test="sort == 'favorites'">ORDER BY favoriteCount DESC, r.published_at DESC, r.route_id DESC</when>
          <when test="sort == 'checkins'">ORDER BY checkinCount DESC, r.published_at DESC, r.route_id DESC</when>
          <when test="sort == 'duration'">ORDER BY r.recommended_minutes ASC, r.published_at DESC, r.route_id DESC</when>
          <otherwise>ORDER BY r.published_at DESC, r.route_id DESC</otherwise>
        </choose>
        LIMIT #{limit} OFFSET #{offset}
        </script>
        """)
    @Options(flushCache = Options.FlushCachePolicy.TRUE)
    List<Map<String, Object>> listPublished(@Param("keyword") String keyword,
                                             @Param("q") String q,
                                             @Param("limit") int limit,
                                             @Param("offset") long offset,
                                             @Param("sort") String sort);

    @Select("""
        <script>
        SELECT COUNT(*) FROM `route` r
        WHERE r.route_status = 'PUBLISHED'
        <if test="keyword != null and keyword != ''">
          AND EXISTS (SELECT 1 FROM route_keyword rk JOIN keyword k
                      ON k.keyword_id = rk.keyword_id
                      WHERE rk.route_id = r.route_id AND k.keyword_name = #{keyword})
        </if>
        <if test="q != null and q != ''">
          AND (r.title LIKE CONCAT('%', #{q}, '%')
               OR r.description LIKE CONCAT('%', #{q}, '%'))
        </if>
        </script>
        """)
    @Options(flushCache = Options.FlushCachePolicy.TRUE)
    long countPublished(@Param("keyword") String keyword, @Param("q") String q);

    @Select("""
        SELECT route_id AS routeId, title, description, cover_url AS coverUrl,
               checkin_bonus_points AS checkinBonusPoints,
               reward_total_slots AS rewardTotalSlots,reward_claimed_slots AS rewardClaimedSlots,
               reward_deadline AS rewardDeadline,reward_escrow_points AS rewardEscrowPoints,
               reward_refund_reason AS rewardRefundReason,
               publisher_id AS publisherId, route_kind AS routeKind,
               recommended_minutes AS recommendedMinutes,
               available_from AS availableFrom, available_until AS availableUntil,
               published_at AS publishedAt,
               (SELECT nickname FROM app_user u WHERE u.user_id=`route`.publisher_id) AS publisherNickname,
               (SELECT COUNT(*) FROM route_like l WHERE l.route_id=`route`.route_id AND l.is_active=1) AS likeCount,
               (SELECT COUNT(*) FROM route_favorite f WHERE f.route_id=`route`.route_id AND f.is_active=1) AS favoriteCount,
               (SELECT COUNT(*) FROM route_checkin c WHERE c.route_id=`route`.route_id) AS checkinCount
        FROM `route` WHERE route_id = #{id} AND route_status = 'PUBLISHED'
        """)
    @Options(flushCache = Options.FlushCachePolicy.TRUE)
    Map<String, Object> publishedDetail(@Param("id") long id);

    @Select("""
        SELECT rp.sequence_no AS sequenceNo, rp.provider, rp.poi_id AS poiId,
               rp.point_name AS pointName, rp.longitude, rp.latitude,
               rp.address_text AS addressText, rp.coordinate_system AS coordinateSystem,
               rp.description AS pointDescription, rp.image_url AS imageUrl,
               rp.stay_minutes AS stayMinutes, rp.note
        FROM route_point rp
        WHERE rp.route_id = #{id} ORDER BY rp.sequence_no
        """)
    @Options(flushCache = Options.FlushCachePolicy.TRUE)
    List<Map<String, Object>> points(@Param("id") long id);

    @Select("""
        SELECT k.keyword_name FROM route_keyword rk JOIN keyword k
        ON k.keyword_id = rk.keyword_id WHERE rk.route_id = #{id}
        ORDER BY k.keyword_name
        """)
    @Options(flushCache = Options.FlushCachePolicy.TRUE)
    List<String> keywords(@Param("id") long id);
}
