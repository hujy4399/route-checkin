ALTER TABLE `route` ADD COLUMN version BIGINT NOT NULL DEFAULT 0;
ALTER TABLE route_point
    ADD COLUMN description VARCHAR(2000) NULL,
    ADD COLUMN image_url VARCHAR(500) NULL;

-- Keep historical point popularity stable when the itinerary is edited later.
ALTER TABLE route_checkin ADD COLUMN point_ids_snapshot JSON NULL;
UPDATE route_checkin c
JOIN (SELECT route_id,JSON_ARRAYAGG(point_id) AS point_ids FROM route_point GROUP BY route_id) p
  ON p.route_id=c.route_id
SET c.point_ids_snapshot=p.point_ids;
