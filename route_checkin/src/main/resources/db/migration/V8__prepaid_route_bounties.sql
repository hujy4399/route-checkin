ALTER TABLE `route`
    ADD COLUMN reward_total_slots INT NOT NULL DEFAULT 0,
    ADD COLUMN reward_claimed_slots INT NOT NULL DEFAULT 0,
    ADD COLUMN reward_deadline DATETIME(0) NULL,
    ADD COLUMN reward_escrow_points INT NOT NULL DEFAULT 0,
    ADD COLUMN reward_batch BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN reward_refund_reason VARCHAR(30) NULL,
    ADD CONSTRAINT chk_route_bounty_counts CHECK (reward_total_slots >= 0 AND reward_claimed_slots >= 0 AND reward_claimed_slots <= reward_total_slots),
    ADD CONSTRAINT chk_route_bounty_escrow CHECK (reward_escrow_points >= 0),
    ADD INDEX idx_route_bounty_deadline (reward_deadline);

ALTER TABLE point_ledger
    ADD COLUMN route_id BIGINT NULL,
    ADD CONSTRAINT fk_ledger_bounty_route FOREIGN KEY (route_id) REFERENCES `route` (route_id),
    DROP CHECK chk_point_ledger_type,
    ADD CONSTRAINT chk_point_ledger_type CHECK (event_type IN (
        'RULE_REWARD','BONUS_DEBIT','BONUS_CREDIT','REDEEM_DEBIT','REDEEM_REFUND','ADMIN_ADJUST',
        'BOUNTY_HOLD','BOUNTY_REFUND'
    ));
