package com.example.route_checkin;

import static org.junit.jupiter.api.Assertions.*;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

@SpringBootTest(properties="app.rewards.scheduling-enabled=false")
@Transactional
class RouteFlowIntegrationTests {
    @Autowired ProjectService service;
    @Autowired JdbcTemplate jdbc;
    @MockitoBean AmapPoiService amap;
    @BeforeEach void stubPois() { TestPois.stub(amap); }

    String user() {
        String name = "flow_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
        jdbc.update("INSERT INTO app_user(username,password_hash,nickname,account_status) VALUES(?,'test-only',?,'ACTIVE')", name, name);
        return name;
    }

    @Test
    void optionalRouteReviewAndInteractionsWorkAgainstMysql() {
        String author = user(), viewer = user();
        var chosen = List.of(new ApiController.RoutePoi("AMAP", "B000AAA001", "入口集合", null),
            new ApiController.RoutePoi("AMAP", "B000AAA002", null, null));
        long route = service.createRoute(author, new ApiController.RouteRequest("可选字段测试", null, null,
            "NORMAL", null, null, null, null, null, null, null, null, null, null, chosen));
        assertEquals("", service.reviewDetail(route).get("description"));
        assertEquals(60, ((Number) service.reviewDetail(route).get("recommendedMinutes")).intValue());
        assertThrows(org.springframework.web.server.ResponseStatusException.class, () -> service.routeDetail(route));
        service.reviewRoute(route, author, true);
        assertEquals(2, ((List<?>) service.routeDetail(route).get("points")).size());
        assertEquals(1, service.routesByPoi("AMAP", "B000AAA001").size());
        service.setInteraction(route, viewer, true, true);
        service.setInteraction(route, viewer, false, true);
        long awarded = service.balance(service.userId(author));
        service.setInteraction(route, viewer, true, false);
        assertEquals(false, service.interaction(route, viewer).get("liked"));
        service.setInteraction(route, viewer, true, true);
        assertEquals(awarded, service.balance(service.userId(author)));
        service.checkin(route, viewer, null);
        assertEquals(true, service.interaction(route, viewer).get("checkedIn"));
        assertEquals(1, ((Number) service.routeDetail(route).get("likeCount")).intValue());
        assertEquals(1, ((Number) service.routeDetail(route).get("favoriteCount")).intValue());
        assertEquals(1, ((Number) service.routeDetail(route).get("checkinCount")).intValue());
        assertThrows(org.springframework.web.server.ResponseStatusException.class, () -> service.checkin(route, viewer, null));
    }

    @Test
    void authorCanInteractWithOwnRouteWithoutRewardingThemself() {
        String author = user();
        long first = TestPois.newPoint(), last = TestPois.newPoint();
        long route = service.createRoute(author, new ApiController.RouteRequest("自有路线", null, null, "NORMAL", null, null, null, null, List.of(first, last), null));
        service.reviewRoute(route, author, true);
        service.setInteraction(route, author, true, true);
        service.setInteraction(route, author, false, true);
        service.checkin(route, author, null);
        var state = service.interaction(route, author);
        assertEquals(true, state.get("ownRoute"));
        assertEquals(true, state.get("liked"));
        assertEquals(true, state.get("favorited"));
        assertEquals(true, state.get("checkedIn"));
        assertEquals(0, service.balance(service.userId(author)));
        service.setInteraction(route, author, true, false);
        service.setInteraction(route, author, false, false);
        assertEquals(false, service.interaction(route, author).get("liked"));
        assertEquals(false, service.interaction(route, author).get("favorited"));
        service.setInteraction(route, author, true, true);
        assertEquals(0, service.balance(service.userId(author)));
    }

    @Test
    void customTagsAreReusableAndImagesRejectUnsafeUrls() {
        String author = user();
        String tag = "测试标签_" + UUID.randomUUID().toString().substring(0, 8);
        long tagId = service.ensureKeyword(tag);
        assertEquals(tagId, service.ensureKeyword(" " + tag + " "));
        assertThrows(org.springframework.web.server.ResponseStatusException.class, () -> service.createRoute(author,
            new ApiController.RouteRequest("不安全图片", "", "javascript:alert(1)", "NORMAL", 60, null, null, 0, List.of(1L, 2L), List.of(tagId))));
    }
}
