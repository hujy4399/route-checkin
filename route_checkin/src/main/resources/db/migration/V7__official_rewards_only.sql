-- New interactions no longer mint publisher rewards. Historical ledger entries stay intact.
UPDATE point_rule SET is_active=0
WHERE rule_code IN ('PUBLISH_LIKE','PUBLISH_FAVORITE','PUBLISH_CHECKIN');

-- Normal routes are for sharing. Only official events can configure check-in rewards.
UPDATE `route` SET checkin_bonus_points=0 WHERE route_kind='NORMAL';
