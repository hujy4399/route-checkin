package com.example.route_checkin;

import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

/** Counts events in [from 00:00, to+1 00:00), using the database's local dates. */
final class StatisticsService {
    private final JdbcTemplate jdbc;
    StatisticsService(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    Map<String, Object> statistics(LocalDate from, LocalDate to) {
        LocalDate end = to == null ? LocalDate.now() : to;
        LocalDate start = from == null ? end.minusDays(29) : from;
        if (start.isAfter(end) || ChronoUnit.DAYS.between(start, end) >= 366
                || start.getYear() < 1900 || end.getYear() > 9998)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请选择有效日期，开始不晚于结束，范围最多366天");
        Timestamp a = Timestamp.valueOf(start.atStartOfDay()), b = Timestamp.valueOf(end.plusDays(1).atStartOfDay());
        Map<String, Map<String, Long>> counts = new LinkedHashMap<>();
        counts.put("users", daily("app_user", "registered_at", a, b));
        counts.put("routes", daily("`route`", "created_at", a, b));
        counts.put("checkins", daily("route_checkin", "checked_in_at", a, b));
        counts.put("orders", daily("redemption_order", "redeemed_at", a, b));
        List<Map<String, Object>> days = new ArrayList<>();
        Map<String, Object> summary = new LinkedHashMap<>();
        counts.keySet().forEach(k -> summary.put(k, counts.get(k).values().stream().mapToLong(Long::longValue).sum()));
        for (LocalDate d = start; !d.isAfter(end); d = d.plusDays(1)) {
            Map<String, Object> row = new LinkedHashMap<>();
            String day = d.toString(); row.put("day", day);
            counts.forEach((key, series) -> row.put(key, series.getOrDefault(day, 0L)));
            days.add(row);
        }
        summary.put("redeemedPoints", jdbc.queryForObject("""
            SELECT COALESCE(SUM(quantity*unit_points_snapshot),0) FROM redemption_order
            WHERE redeemed_at>=? AND redeemed_at<? AND order_status<>'CANCELLED'
            """, Long.class, a, b));
        var pointPopularity = jdbc.queryForList("""
            SELECT p.point_id AS pointId,p.point_name AS name,COUNT(c.checkin_id) AS total
            FROM map_point p JOIN route_checkin c ON JSON_CONTAINS(c.point_ids_snapshot,JSON_ARRAY(p.point_id))
            WHERE c.checked_in_at>=? AND c.checked_in_at<?
            GROUP BY p.point_id,p.point_name ORDER BY total DESC,p.point_id LIMIT 10
            """, a, b);
        var routePopularity = jdbc.queryForList("""
            SELECT r.route_id AS routeId,r.title AS name,COUNT(c.checkin_id) AS total
            FROM `route` r JOIN route_checkin c ON c.route_id=r.route_id
            WHERE c.checked_in_at>=? AND c.checked_in_at<?
            GROUP BY r.route_id,r.title ORDER BY total DESC,r.route_id LIMIT 10
            """, a, b);
        var orderStates = jdbc.queryForList("""
            SELECT order_status AS name,COUNT(*) AS total FROM redemption_order
            WHERE redeemed_at>=? AND redeemed_at<? GROUP BY order_status ORDER BY order_status
            """, a, b);
        return Map.of("from", start.toString(), "to", end.toString(), "summary", summary,
            "daily", days, "points", pointPopularity, "routes", routePopularity, "orderStates", orderStates);
    }

    private Map<String, Long> daily(String table, String column, Timestamp from, Timestamp until) {
        // Table and column names come exclusively from the four fixed calls above.
        var rows = jdbc.queryForList("SELECT DATE(" + column + ") AS day,COUNT(*) AS total FROM " + table
            + " WHERE " + column + ">=? AND " + column + "<? GROUP BY DATE(" + column + ")", from, until);
        Map<String, Long> result = new HashMap<>();
        rows.forEach(r -> result.put(String.valueOf(r.get("day")), ((Number) r.get("total")).longValue()));
        return result;
    }
}
