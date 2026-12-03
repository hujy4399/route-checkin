package com.example.route_checkin;

import static org.junit.jupiter.api.Assertions.*;
import java.time.LocalDateTime;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest(properties="app.rewards.scheduling-enabled=false")
@Transactional
class OfficialRewardsTests {
    @Autowired ProjectService service;
    @Autowired JdbcTemplate jdbc;
    String user(boolean admin) {
        String name="reward_"+UUID.randomUUID().toString().replace("-","").substring(0,12);
        jdbc.update("INSERT INTO app_user(username,password_hash,nickname,account_status) VALUES(?,'test',?,'ACTIVE')",name,name);
        if(admin)jdbc.update("INSERT INTO user_role(user_id,role_id) SELECT ?,role_id FROM app_role WHERE role_code='ADMIN'",service.userId(name));
        return name;
    }
    ApiController.RouteRequest request(String kind, List<Long> points, Integer reward, LocalDateTime start, LocalDateTime end) {
        return new ApiController.RouteRequest("积分测试","",null,kind,60,start,end,reward,points,List.of());
    }
    @Test
    void onlyOfficialCheckinsMintPointsWithoutDebitingPublisher() {
        String admin=user(true),viewer=user(false);
        var points=List.of(service.createMapPoint(admin,new ApiController.MapPointRequest("A",116.39,39.98,null)),
            service.createMapPoint(admin,new ApiController.MapPointRequest("B",116.4,39.99,null)));
        assertEquals(true,service.me(admin).get("platformRewardsUnlimited"));
        assertEquals(0,service.balance(service.userId(admin)));
        long normal=service.createRoute(admin,request("NORMAL",points,0,null,null));
        service.reviewRoute(normal,admin,true);
        service.setInteraction(normal,viewer,true,true);service.setInteraction(normal,viewer,false,true);
        long ordinaryCheckin=service.checkin(normal,viewer,null);
        assertEquals(0,service.checkinReward(ordinaryCheckin,viewer));
        assertEquals(0,service.balance(service.userId(admin)));assertEquals(0,service.balance(service.userId(viewer)));
        long official=service.createRoute(admin,request("OFFICIAL_EVENT",points,null,LocalDateTime.now().minusHours(1),LocalDateTime.now().plusHours(1)));
        service.reviewRoute(official,admin,true);
        long checkin=service.checkin(official,viewer,null);
        assertEquals(100,service.checkinReward(checkin,viewer));assertEquals(100,service.balance(service.userId(viewer)));
        assertEquals(0,service.balance(service.userId(admin)));
        service.setInteraction(official,viewer,true,true);service.setInteraction(official,viewer,false,true);
        assertEquals(0,service.balance(service.userId(admin)));
        long ownCheckin=service.checkin(official,admin,null);assertEquals(0,service.checkinReward(ownCheckin,admin));
        assertThrows(ResponseStatusException.class,()->service.checkin(official,viewer,null));
        assertEquals(100,service.balance(service.userId(viewer)));
    }
    @Test
    void ordinaryUsersCannotCreateRewardingRoutesAndEventsRespectTime() {
        String admin=user(true),viewer=user(false);
        var points=List.of(service.createMapPoint(admin,new ApiController.MapPointRequest("A",116.39,39.98,null)),
            service.createMapPoint(admin,new ApiController.MapPointRequest("B",116.4,39.99,null)));
        assertThrows(ResponseStatusException.class,()->service.createRoute(viewer,request("NORMAL",points,100,null,null)));
        assertThrows(ResponseStatusException.class,()->service.createRoute(viewer,request("OFFICIAL_EVENT",points,100,LocalDateTime.now(),LocalDateTime.now().plusDays(1))));
        long future=service.createRoute(admin,request("OFFICIAL_EVENT",points,100,LocalDateTime.now().plusDays(1),LocalDateTime.now().plusDays(2)));
        service.reviewRoute(future,admin,true);
        assertThrows(ResponseStatusException.class,()->service.checkin(future,viewer,null));
        assertEquals(0,service.balance(service.userId(viewer)));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM point_rule WHERE is_active=1 AND rule_code IN ('PUBLISH_LIKE','PUBLISH_FAVORITE','PUBLISH_CHECKIN')",Integer.class));
    }
}
