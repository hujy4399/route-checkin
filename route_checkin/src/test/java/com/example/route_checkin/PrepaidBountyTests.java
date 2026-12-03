package com.example.route_checkin;

import static org.junit.jupiter.api.Assertions.*;
import java.time.LocalDateTime;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

@SpringBootTest(properties="app.rewards.scheduling-enabled=false")
class PrepaidBountyTests {
    @Autowired ProjectService service;
    @Autowired JdbcTemplate jdbc;
    @MockitoBean AmapPoiService amap;
    @BeforeEach void stubPois() { TestPois.stub(amap); }

    final class Fixture implements AutoCloseable {
        final String owner, a, b, c;
        final long ownerId;
        final Object[] users;
        final List<Long> points;
        final LocalDateTime deadline=LocalDateTime.now().plusDays(2).withNano(0);
        Fixture() {
            owner=user();a=user();b=user();c=user();ownerId=service.userId(owner);
            users=new Object[]{ownerId,service.userId(a),service.userId(b),service.userId(c)};
            points=List.of(TestPois.newPoint(), TestPois.newPoint());
            service.grantPoints(ownerId,100,"测试初始余额");
        }
        String user() {
            String name="bounty_"+UUID.randomUUID().toString().replace("-","").substring(0,12);
            jdbc.update("INSERT INTO app_user(username,password_hash,nickname,account_status) VALUES(?,'test',?,'ACTIVE')",name,name);return name;
        }
        ApiController.RouteRequest request(int amount,int slots,Long version) {
            return new ApiController.RouteRequest("积分悬赏","介绍",null,"NORMAL",60,null,null,amount,points,List.of(),null,version,slots,deadline);
        }
        long route(int amount,int slots) {
            long id=service.createRoute(owner,request(amount,slots,null));service.reviewRoute(id,owner,true);return id;
        }
        long balance(String user) { return service.balance(service.userId(user)); }
        long number(long route,String key) { return ((Number)service.ownRouteDetail(route,owner).get(key)).longValue(); }
        void expire(long route) { jdbc.update("UPDATE `route` SET reward_deadline=DATE_SUB(NOW(),INTERVAL 1 SECOND) WHERE route_id=?",route); }
        @Override public void close() {
            jdbc.update("DELETE FROM point_ledger WHERE user_id IN (?,?,?,?)",users);
            jdbc.update("DELETE FROM checkin_poi WHERE checkin_id IN (SELECT checkin_id FROM route_checkin WHERE user_id IN (?,?,?,?))",users);
            jdbc.update("DELETE FROM route_checkin WHERE user_id IN (?,?,?,?)",users);
            jdbc.update("DELETE FROM route_keyword WHERE route_id IN (SELECT route_id FROM `route` WHERE publisher_id=?)",ownerId);
            jdbc.update("DELETE FROM route_point WHERE route_id IN (SELECT route_id FROM `route` WHERE publisher_id=?)",ownerId);
            jdbc.update("DELETE FROM `route` WHERE publisher_id=?",ownerId);
            jdbc.update("DELETE FROM user_role WHERE user_id IN (?,?,?,?)",users);
            jdbc.update("DELETE FROM app_user WHERE user_id IN (?,?,?,?)",users);
        }
    }

    @Test void prepaysLimitedStockAndKeepsLaterCheckinsWithoutAward() {
        try(var f=new Fixture()) {
            long id=f.route(20,2);assertEquals(60,f.balance(f.owner));assertEquals(40,f.number(id,"rewardEscrowPoints"));
            long own=service.checkin(id,f.owner,null);assertEquals(0,service.checkinReward(own,f.owner));
            assertEquals(0,f.number(id,"rewardClaimedSlots"));
            service.checkin(id,f.a,null);service.checkin(id,f.b,null);long late=service.checkin(id,f.c,null);
            assertEquals(20,f.balance(f.a));assertEquals(20,f.balance(f.b));assertEquals(0,service.checkinReward(late,f.c));
            assertEquals(0,f.number(id,"rewardEscrowPoints"));assertEquals(2,f.number(id,"rewardClaimedSlots"));
            assertEquals(60,f.balance(f.owner));
            assertThrows(ResponseStatusException.class,()->service.checkin(id,f.a,null));
        }
    }

    @Test void partialExpiryRefundsOnlyUnclaimedPointsAndJobIsIdempotent() {
        try(var f=new Fixture()) {
            long id=f.route(20,3);service.checkin(id,f.a,null);f.expire(id);
            var job=new BountyRefundJob(jdbc,service);job.refundExpired();job.refundExpired();
            assertEquals(80,f.balance(f.owner));assertEquals(20,f.balance(f.a));assertEquals(0,f.number(id,"rewardEscrowPoints"));
            assertEquals("EXPIRED",service.ownRouteDetail(id,f.owner).get("rewardRefundReason"));
            assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM point_ledger WHERE route_id=? AND event_type='BOUNTY_REFUND'",Integer.class,id));
            long late=service.checkin(id,f.b,null);assertEquals(0,service.checkinReward(late,f.b));
        }
    }

    @Test void rejectionAndCloseReturnFundsWithoutRepeatingRefunds() {
        try(var f=new Fixture()) {
            long pending=service.createRoute(f.owner,f.request(10,4,null));assertEquals(60,f.balance(f.owner));
            service.reviewRoute(pending,f.owner,false);assertEquals(100,f.balance(f.owner));
            service.updateRoute(pending,f.owner,f.request(10,4,0L));assertEquals(60,f.balance(f.owner));
            service.reviewRoute(pending,f.owner,true);service.checkin(pending,f.a,null);service.closeRoute(pending,f.owner);
            assertEquals(90,f.balance(f.owner));assertEquals(10,f.balance(f.a));assertEquals(0,f.number(pending,"rewardEscrowPoints"));
            assertThrows(ResponseStatusException.class,()->service.closeRoute(pending,f.owner));assertEquals(90,f.balance(f.owner));
        }
    }

    @Test void editsPreserveUnchangedPoolAndInsufficientBudgetRollsBack() {
        try(var f=new Fixture()) {
            long id=f.route(20,3);service.checkin(id,f.a,null);
            service.updateRoute(id,f.owner,f.request(20,3,0L));
            assertEquals(40,f.balance(f.owner));assertEquals(1,f.number(id,"rewardClaimedSlots"));assertEquals(40,f.number(id,"rewardEscrowPoints"));
            assertThrows(ResponseStatusException.class,()->service.updateRoute(id,f.owner,f.request(50,3,1L)));
            assertEquals(40,f.balance(f.owner));assertEquals(40,f.number(id,"rewardEscrowPoints"));assertEquals(1,f.number(id,"version"));
            service.updateRoute(id,f.owner,f.request(10,2,1L));
            assertEquals(60,f.balance(f.owner));assertEquals(20,f.number(id,"rewardEscrowPoints"));assertEquals(0,f.number(id,"rewardClaimedSlots"));
            assertEquals(20,f.balance(f.a));
        }
    }

    @Test void twoConcurrentCheckinsCannotTakeTheSameLastReward() throws Exception {
        try(var f=new Fixture()) {
            long id=f.route(30,1);var pool=Executors.newFixedThreadPool(2);var start=new CountDownLatch(1);
            try {
                var one=pool.submit(()->{start.await();return service.checkin(id,f.a,null);});
                var two=pool.submit(()->{start.await();return service.checkin(id,f.b,null);});start.countDown();
                one.get(15,TimeUnit.SECONDS);two.get(15,TimeUnit.SECONDS);
                assertEquals(30,f.balance(f.a)+f.balance(f.b));assertEquals(1,f.number(id,"rewardClaimedSlots"));assertEquals(0,f.number(id,"rewardEscrowPoints"));
            } finally { pool.shutdownNow();pool.awaitTermination(5,TimeUnit.SECONDS); }
        }
    }

    @Test void concurrentReservationsCannotOverspendPublisherBalance() throws Exception {
        try(var f=new Fixture()) {
            var pool=Executors.newFixedThreadPool(2);var start=new CountDownLatch(1);
            try {
                Callable<Boolean> reserve=()->{start.await();try{service.createRoute(f.owner,f.request(40,2,null));return true;}catch(ResponseStatusException ex){return false;}};
                var one=pool.submit(reserve);var two=pool.submit(reserve);start.countDown();
                assertNotEquals(one.get(15,TimeUnit.SECONDS),two.get(15,TimeUnit.SECONDS));
                assertEquals(20,f.balance(f.owner));
                assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM `route` WHERE publisher_id=?",Integer.class,f.ownerId));
            } finally {pool.shutdownNow();pool.awaitTermination(5,TimeUnit.SECONDS);}
        }
    }

    @Test void reservationAndShopCannotSpendTheSamePoints() throws Exception {
        try(var f=new Fixture()) {
            long product=service.createProduct(new ApiController.ProductRequest("并发兑换_"+UUID.randomUUID(),"测试",80,1));
            var pool=Executors.newFixedThreadPool(2);var start=new CountDownLatch(1);
            try {
                var reserve=pool.submit(()->{start.await();try{service.createRoute(f.owner,f.request(40,2,null));return true;}catch(ResponseStatusException ex){return false;}});
                var redeem=pool.submit(()->{start.await();try{service.redeem(product,f.owner,1);return true;}catch(ResponseStatusException ex){return false;}});
                start.countDown();assertNotEquals(reserve.get(15,TimeUnit.SECONDS),redeem.get(15,TimeUnit.SECONDS));
                assertEquals(20,f.balance(f.owner));
            } finally {
                pool.shutdownNow();pool.awaitTermination(5,TimeUnit.SECONDS);
                jdbc.update("DELETE FROM point_ledger WHERE user_id=?",f.ownerId);
                jdbc.update("DELETE FROM redemption_order WHERE user_id=?",f.ownerId);
                jdbc.update("DELETE FROM reward_product WHERE product_id=?",product);
            }
        }
    }

    @Test void lateCheckinAndSweeperRaceOnlyRefundOnce() throws Exception {
        try(var f=new Fixture()) {
            long id=f.route(30,1);f.expire(id);var pool=Executors.newFixedThreadPool(2);var start=new CountDownLatch(1);
            try {
                var one=pool.submit(()->{start.await();return service.refundExpiredReward(id);});
                var two=pool.submit(()->{start.await();return service.checkin(id,f.a,null);});start.countDown();
                one.get(15,TimeUnit.SECONDS);two.get(15,TimeUnit.SECONDS);
                assertEquals(100,f.balance(f.owner));assertEquals(0,f.balance(f.a));
                assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM point_ledger WHERE route_id=? AND event_type='BOUNTY_REFUND'",Integer.class,id));
            } finally {pool.shutdownNow();pool.awaitTermination(5,TimeUnit.SECONDS);}
        }
    }
}
