package com.example.route_checkin;

import static org.junit.jupiter.api.Assertions.*;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

@SpringBootTest(properties="app.rewards.scheduling-enabled=false")
@Transactional
class RoutePaginationTests {
    @Autowired ProjectService service;
    @Autowired JdbcTemplate jdbc;
    @MockitoBean AmapPoiService amap;
    @BeforeEach void stubPois() { TestPois.stub(amap); }
    @SuppressWarnings("unchecked")
    List<Map<String,Object>> content(Map<String,Object> page) { return (List<Map<String,Object>>)page.get("content"); }

    @Test
    void sortsFiltersCountsAndClampsPagesWithStableTies() {
        String name="page_"+UUID.randomUUID().toString().replace("-","").substring(0,12);
        jdbc.update("INSERT INTO app_user(username,password_hash,nickname,account_status) VALUES(?,'test',?,'ACTIVE')",name,name);
        long uid=service.userId(name);
        long tag=service.ensureKeyword(name);
        List<Long> ids=new ArrayList<>();
        for(int i=0;i<12;i++) {
            jdbc.update("INSERT INTO `route`(title,description,publisher_id,route_kind,route_status,recommended_minutes,published_at) VALUES(?, '',?,'NORMAL',?, ?,?)",
                name+"_"+i,uid,i==11?"PENDING":"PUBLISHED",120-i,Timestamp.valueOf(LocalDateTime.of(2024,1,1,0,0).plusDays(i)));
            long id=jdbc.queryForObject("SELECT MAX(route_id) FROM `route`",Long.class); ids.add(id);
            if(i%2==0)jdbc.update("INSERT INTO route_keyword(route_id,keyword_id) VALUES(?,?)",id,tag);
        }
        jdbc.update("INSERT INTO route_favorite(user_id,route_id,is_active) VALUES(?,?,1)",uid,ids.get(0));
        jdbc.update("INSERT INTO route_checkin(user_id,route_id) VALUES(?,?)",uid,ids.get(1));
        var first=service.routePage(null,name,0,9,"newest");
        assertEquals(11L,first.get("totalElements")); assertEquals(2L,first.get("totalPages"));
        assertEquals(ids.get(10),((Number)content(first).get(0).get("routeId")).longValue());
        var last=service.routePage(null,name,100,9,"newest");
        assertEquals(1,last.get("page")); assertEquals(2,content(last).size());
        assertEquals(ids.get(0),((Number)content(service.routePage(null,name,0,9,"favorites")).get(0).get("routeId")).longValue());
        assertEquals(ids.get(1),((Number)content(service.routePage(null,name,0,9,"checkins")).get(0).get("routeId")).longValue());
        assertThrows(org.springframework.web.server.ResponseStatusException.class,
            () -> service.routePage(null,name,0,9,"duration"));
        assertEquals(6L,service.routePage(name,name,0,9,"newest").get("totalElements"));
        var empty=service.routePage(null,name+"absent",100,9,"newest");
        assertEquals(0L,empty.get("totalPages")); assertEquals(0,empty.get("page")); assertTrue(content(empty).isEmpty());
        jdbc.update("UPDATE `route` SET published_at='2024-01-01 00:00:00' WHERE publisher_id=?",uid);
        assertThrows(org.springframework.web.server.ResponseStatusException.class,
            () -> service.routePage(null,name,0,9,"duration"));
        assertThrows(ResponseStatusException.class,()->service.routePage(null,name,-1,9,"newest"));
        assertThrows(ResponseStatusException.class,()->service.routePage(null,name,0,0,"newest"));
        assertThrows(ResponseStatusException.class,()->service.routePage(null,name,0,9,"title; DROP TABLE route"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void personalRecordsArePrivateAndExcludeCancelledInteractions() {
        String name="records_"+UUID.randomUUID().toString().replace("-", "").substring(0,12);
        jdbc.update("INSERT INTO app_user(username,password_hash,nickname,account_status) VALUES(?,'test',?,'ACTIVE')",name,name);
        long uid=service.userId(name);
        jdbc.update("INSERT INTO app_user(username,password_hash,nickname,account_status) VALUES(?,'test','other','ACTIVE')",name+"other");
        long other=service.userId(name+"other");
        jdbc.update("INSERT INTO `route`(title,description,publisher_id,route_kind,route_status,recommended_minutes) VALUES(?,'',?,'NORMAL','CLOSED',60)",name,uid);
        long id=jdbc.queryForObject("SELECT route_id FROM `route` WHERE title=?",Long.class,name);
        jdbc.update("INSERT INTO route_favorite(user_id,route_id) VALUES(?,?)",uid,id);
        jdbc.update("INSERT INTO route_like(user_id,route_id) VALUES(?,?)",uid,id);
        jdbc.update("INSERT INTO route_checkin(user_id,route_id,note) VALUES(?,?,'my memory')",uid,id);
        var records=service.myInteractions(name);
        assertEquals(1,((List<?>)records.get("favorites")).size());
        assertEquals(1,((List<?>)records.get("likes")).size());
        var checkins=(List<Map<String,Object>>)records.get("checkins");
        assertEquals("my memory",checkins.get(0).get("note"));
        assertEquals("CLOSED",checkins.get(0).get("routeStatus"));
        assertTrue(service.myInteractions(name+"other").values().stream().allMatch(v->((List<?>)v).isEmpty()));
        jdbc.update("UPDATE route_favorite SET is_active=0 WHERE user_id=?",uid);
        jdbc.update("UPDATE route_like SET is_active=0 WHERE user_id=?",uid);
        records=service.myInteractions(name);
        assertTrue(((List<?>)records.get("favorites")).isEmpty());
        assertTrue(((List<?>)records.get("likes")).isEmpty());
        assertEquals(1,((List<?>)records.get("checkins")).size());
    }

    @Test
    void labelsCanBeDisabledWhilePoiRouteDiscoveryRemainsAvailable() {
        String name="catalog_"+UUID.randomUUID().toString().replace("-", "").substring(0,12);
        jdbc.update("INSERT INTO app_user(username,password_hash,nickname,account_status) VALUES(?,'test',?,'ACTIVE')",name,name);
        long first=TestPois.newPoint(), last=TestPois.newPoint();
        long label=service.ensureKeyword(name);
        var request=new ApiController.RouteRequest(name,null,null,"NORMAL",null,null,null,null,List.of(first,last),List.of(label));
        long id=service.createRoute(name,request);
        jdbc.update("UPDATE `route` SET route_status='PUBLISHED' WHERE route_id=?",id);
        String firstPoi=String.format("T%09d",first);
        service.setKeywordActive(label,false);service.setMapPointActive("AMAP",firstPoi,false);
        assertTrue(service.keywords().stream().noneMatch(k->((Number)k.get("keywordId")).longValue()==label));
        assertEquals(1,service.routesByPoi("AMAP",firstPoi).size());
        assertTrue(service.adminMapPoints().stream().anyMatch(p->firstPoi.equals(p.get("poiId")) && "DISABLED".equals(p.get("pointStatus"))));
        assertEquals(2,((List<?>)service.routeDetail(id).get("points")).size());
        assertTrue(((List<?>)service.routeDetail(id).get("keywords")).contains(name));
        assertTrue(service.adminKeywords().stream().anyMatch(k->((Number)k.get("keywordId")).longValue()==label && ((Number)k.get("routeCount")).intValue()==1));
        assertThrows(ResponseStatusException.class,()->service.createRoute(name,request));
        service.setKeywordActive(label,true);
        assertThrows(ResponseStatusException.class,()->service.createRoute(name,request));
        service.setMapPointActive("AMAP",firstPoi,true);
        assertTrue(service.createRoute(name,request)>0);
        assertThrows(ResponseStatusException.class,()->service.setKeywordActive(label,null));
        assertThrows(ResponseStatusException.class,()->service.setMapPointActive("AMAP",firstPoi,null));
    }
}
