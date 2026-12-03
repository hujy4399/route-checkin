package com.example.route_checkin;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.PreparedStatementCreator;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.security.crypto.password.PasswordEncoder;

class RouteExperienceTest {
    final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    final RouteMapper mapper = mock(RouteMapper.class);
    final AmapPoiService amap = mock(AmapPoiService.class);
    final ProjectService service = new ProjectService(jdbc, mapper, mock(PasswordEncoder.class), amap);

    @Test
    void allowsRouteWithoutOptionalFields() {
        TestPois.stub(amap);
        when(jdbc.queryForObject(anyString(), eq(Long.class), eq("author"))).thenReturn(7L);
        when(jdbc.queryForObject(anyString(), eq(Integer.class), anyLong())).thenReturn(1);
        doAnswer(invocation -> {
            KeyHolder key = invocation.getArgument(1);
            key.getKeyList().add(Map.of("route_id", 42L));
            return 1;
        }).when(jdbc).update(any(PreparedStatementCreator.class), any(KeyHolder.class));
        assertEquals(42L, service.createRoute("author", new ApiController.RouteRequest(
            "城市散步", null, null, null, null, null, null, null, List.of(1L, 2L), null)));
    }

    @Test
    void exposesCurrentUserInteractionWithoutChangingRewards() {
        when(jdbc.queryForObject(anyString(), eq(Long.class), eq("viewer"))).thenReturn(9L);
        when(jdbc.queryForList(anyString(), eq(12L))).thenReturn(
            List.of(Map.of("publisher_id", 7L, "route_status", "PUBLISHED")));
        when(jdbc.queryForObject(contains("route_like"), eq(Integer.class), eq(12L), eq(9L))).thenReturn(1);
        when(jdbc.queryForObject(contains("route_favorite"), eq(Integer.class), eq(12L), eq(9L))).thenReturn(0);
        when(jdbc.queryForObject(contains("route_checkin"), eq(Integer.class), eq(12L), eq(9L))).thenReturn(1);
        assertEquals(Map.of("liked", true, "favorited", false, "checkedIn", true, "ownRoute", false), service.interaction(12, "viewer"));
        verify(jdbc, never()).update(anyString(), any(Object[].class));
    }

    @Test
    void reviewContainsUnpublishedDescriptionPointsAndTags() {
        when(jdbc.queryForList(anyString(), eq(12L))).thenReturn(
            List.of(Map.of("routeId", 12L, "routeStatus", "PENDING", "description", "审核用介绍", "publisherUsername", "author")));
        when(mapper.points(12L)).thenReturn(List.of(Map.of("pointId", 2L, "latitude", 39.9)));
        when(mapper.keywords(12L)).thenReturn(List.of("散步"));
        var detail = service.reviewDetail(12);
        assertEquals("审核用介绍", detail.get("description"));
        assertEquals(List.of("散步"), detail.get("keywords"));
        assertEquals(1, ((List<?>) detail.get("points")).size());
        assertFalse(detail.containsKey("password_hash"));
    }
}
