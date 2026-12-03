package com.example.route_checkin;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@EnableScheduling
@ConditionalOnProperty(name="app.rewards.scheduling-enabled",havingValue="true",matchIfMissing=true)
public class BountyRefundJob {
    private static final Logger log=LoggerFactory.getLogger(BountyRefundJob.class);
    private final JdbcTemplate jdbc;
    private final ProjectService service;
    public BountyRefundJob(JdbcTemplate jdbc,ProjectService service) { this.jdbc=jdbc;this.service=service; }

    @Scheduled(initialDelayString="${app.rewards.refund-initial-delay-ms:5000}",fixedDelayString="${app.rewards.refund-delay-ms:60000}")
    public void refundExpired() {
        var ids=jdbc.queryForList("SELECT route_id FROM `route` WHERE reward_escrow_points>0 AND reward_deadline<=? ORDER BY reward_deadline,route_id LIMIT 100",
            Long.class,Timestamp.valueOf(LocalDateTime.now()));
        for(long id:ids) {
            try { service.refundExpiredReward(id); }
            catch(RuntimeException ex) { log.warn("Refund for route {} deferred until next sweep",id,ex); }
        }
    }
}
