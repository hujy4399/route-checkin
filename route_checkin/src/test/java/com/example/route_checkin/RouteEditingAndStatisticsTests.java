package com.example.route_checkin;

import static org.junit.jupiter.api.Assertions.*;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest(properties="app.rewards.scheduling-enabled=false")
@Transactional
class RouteEditingAndStatisticsTests {
    @Autowired ProjectService service;
    @Autowired JdbcTemplate jdbc;
    @MockitoBean AmapPoiService amap;
    @BeforeEach void stubPois() { TestPois.stub(amap); }

    String user() {
        String name = "edit_" + UUID.randomUUID().toString().replace("-", "").substring(0,16);
        jdbc.update("INSERT INTO app_user(username,password_hash,nickname,account_status) VALUES(?,'test-only',?,'ACTIVE')", name, name);
        return name;
    }
    long point(String user, String name) {
        return TestPois.newPoint();
    }
    ApiController.RouteRequest request(String title, List<Long> points, List<ApiController.PointContent> contents, Long version) {
        return new ApiController.RouteRequest(title,"介绍",null,"NORMAL",60,null,null,0,points,List.of(),contents,version);
    }
    @SuppressWarnings("unchecked")
    @Test
    void editIsOwnerOnlyResetsReviewAndPreservesPastPointStatistics() {
        String author = user(), other = user();
        long p1=point(author,"老起点"), p2=point(author,"终点"), p3=point(author,"新起点");
        long id=service.createRoute(author,request("原路线",List.of(p1,p2),List.of(new ApiController.PointContent(p1,"湖畔拍照","https://example.com/lake.png")),null));
        service.reviewRoute(id,author,true,0L);
        service.checkin(id,other,null);
        var initial=service.routeDetail(id);
        var first=((List<Map<String,Object>>) initial.get("points")).get(0);
        assertEquals("湖畔拍照",first.get("pointDescription"));
        assertEquals("https://example.com/lake.png",first.get("imageUrl"));
        assertEquals(403,serviceError(() -> service.ownRouteDetail(id,other)));
        assertEquals(403,serviceError(() -> service.updateRoute(id,other,request("盗改",List.of(p1,p2),null,0L))));
        service.updateRoute(id,author,request("已修改",List.of(p3,p2),List.of(new ApiController.PointContent(p3,"新点位介绍",null)),0L));
        var edited=service.ownRouteDetail(id,author);
        assertEquals("PENDING",edited.get("routeStatus")); assertNull(edited.get("reviewedAt")); assertNull(edited.get("publishedAt"));
        assertEquals(1L,((Number)edited.get("version")).longValue());
        assertEquals(404,serviceError(() -> service.routeDetail(id)));
        assertEquals(409,serviceError(() -> service.updateRoute(id,author,request("过期修改",List.of(p1,p2),null,0L))));
        assertEquals(409,serviceError(() -> service.reviewRoute(id,author,true,0L)));
        service.reviewRoute(id,author,true,1L);
        assertEquals("已修改",service.routeDetail(id).get("title"));
        assertEquals(true,service.interaction(id,other).get("checkedIn"));
        var popularity=service.rankings("points");
        assertEquals(1,((Number)popularity.stream().filter(p -> String.format("T%09d",p1).equals(p.get("poiId"))).findFirst().orElseThrow().get("score")).intValue());
        assertEquals(0,((Number)popularity.stream().filter(p -> String.format("T%09d",p3).equals(p.get("poiId"))).findFirst().orElseThrow().get("score")).intValue());
        // A second route reusing the same map point has independent text and image.
        long reused=service.createRoute(author,request("另一条",List.of(p3,p2),null,null));
        var reusedFirst=((List<Map<String,Object>>)service.reviewDetail(reused).get("points")).get(0);
        assertNull(reusedFirst.get("pointDescription"));
    }

    @SuppressWarnings("unchecked")
    @Test
    void statisticsIncludeWholeEndDateFillZerosAndRespectOrderStatus() {
        String author=user();
        jdbc.update("UPDATE app_user SET registered_at='2024-01-02 23:59:59' WHERE username=?",author);
        long a=point(author,"A"),b=point(author,"B");
        long id=service.createRoute(author,request("日期测试",List.of(a,b),null,null));
        service.reviewRoute(id,author,true);
        service.checkin(id,author,null);
        jdbc.update("UPDATE `route` SET created_at='2024-01-01 00:00:00' WHERE route_id=?",id);
        jdbc.update("UPDATE route_checkin SET checked_in_at='2024-01-02 23:59:59' WHERE route_id=?",id);
        jdbc.update("INSERT INTO reward_product(product_name,points_price,stock_quantity,product_status) VALUES('统计测试',10,5,'ON_SALE')");
        long product=jdbc.queryForObject("SELECT MAX(product_id) FROM reward_product",Long.class);
        jdbc.update("INSERT INTO redemption_order(user_id,product_id,quantity,unit_points_snapshot,order_status,pickup_code,redeemed_at) VALUES(?,?,2,10,'CANCELLED',?,'2024-01-02 12:00:00')",service.userId(author),product,UUID.randomUUID().toString().substring(0,20));
        jdbc.update("INSERT INTO redemption_order(user_id,product_id,quantity,unit_points_snapshot,order_status,pickup_code,redeemed_at) VALUES(?,?,1,10,'PENDING_PICKUP',?,'2024-01-02 23:59:59')",service.userId(author),product,UUID.randomUUID().toString().substring(0,20));
        var data=service.statistics(LocalDate.of(2024,1,1),LocalDate.of(2024,1,3));
        var summary=(Map<String,Object>)data.get("summary");
        assertEquals(1L,((Number)summary.get("users")).longValue());
        assertEquals(1L,((Number)summary.get("routes")).longValue());
        assertEquals(1L,((Number)summary.get("checkins")).longValue());
        assertEquals(2L,((Number)summary.get("orders")).longValue());
        assertEquals(10L,((Number)summary.get("redeemedPoints")).longValue());
        var days=(List<Map<String,Object>>)data.get("daily");
        assertEquals(3,days.size()); assertEquals(0L,days.get(2).get("checkins"));
        var before=service.statistics(LocalDate.of(2024,1,1),LocalDate.of(2024,1,1));
        assertEquals(0L,((Map<String,Object>)before.get("summary")).get("checkins"));
        assertEquals(400,serviceError(() -> service.statistics(LocalDate.of(2024,2,1),LocalDate.of(2024,1,1))));
        assertEquals(400,serviceError(() -> service.statistics(LocalDate.of(2020,1,1),LocalDate.of(2024,1,1))));
    }
    int serviceError(org.junit.jupiter.api.function.Executable code) {
        return assertThrows(ResponseStatusException.class,code).getStatusCode().value();
    }
}
