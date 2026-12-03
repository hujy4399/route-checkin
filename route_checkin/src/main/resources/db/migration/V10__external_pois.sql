-- Keep only places used by routes; the external provider owns the POI catalogue.
CREATE TABLE checkin_poi (
    checkin_id BIGINT NOT NULL,
    provider VARCHAR(16) NOT NULL,
    poi_id VARCHAR(80) NOT NULL,
    point_name VARCHAR(100) NOT NULL,
    CONSTRAINT pk_checkin_poi PRIMARY KEY (checkin_id, provider, poi_id),
    CONSTRAINT fk_checkin_poi_checkin FOREIGN KEY (checkin_id) REFERENCES route_checkin (checkin_id),
    INDEX idx_checkin_poi_place (provider, poi_id, checkin_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Moderation stores only blocked external IDs, never a copy of the provider catalogue.
CREATE TABLE poi_moderation (
    provider VARCHAR(16) NOT NULL,
    poi_id VARCHAR(80) NOT NULL,
    is_blocked TINYINT(1) NOT NULL DEFAULT 1,
    CONSTRAINT pk_poi_moderation PRIMARY KEY (provider, poi_id),
    CONSTRAINT chk_poi_moderation_blocked CHECK (is_blocked IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO poi_moderation(provider,poi_id,is_blocked)
SELECT 'LEGACY',CONCAT('legacy-',p.point_id),1 FROM map_point p
WHERE p.point_status='DISABLED'
  AND EXISTS (SELECT 1 FROM route_point rp WHERE rp.point_id=p.point_id);

-- Backfill historical check-ins from their V6 snapshots before removing map_point.
INSERT INTO checkin_poi(checkin_id, provider, poi_id, point_name)
SELECT c.checkin_id, 'LEGACY', CONCAT('legacy-', ids.point_id), p.point_name
FROM route_checkin c
JOIN JSON_TABLE(c.point_ids_snapshot, '$[*]' COLUMNS(point_id BIGINT PATH '$')) ids
JOIN map_point p ON p.point_id=ids.point_id;

ALTER TABLE route_point
    ADD COLUMN provider VARCHAR(16) NOT NULL DEFAULT 'LEGACY',
    ADD COLUMN poi_id VARCHAR(80) NULL,
    ADD COLUMN point_name VARCHAR(100) NULL,
    ADD COLUMN longitude DECIMAL(9,6) NULL,
    ADD COLUMN latitude DECIMAL(9,6) NULL,
    ADD COLUMN address_text VARCHAR(255) NULL,
    ADD COLUMN coordinate_system VARCHAR(8) NOT NULL DEFAULT 'WGS84';

UPDATE route_point rp JOIN map_point p ON p.point_id=rp.point_id
SET rp.poi_id=CONCAT('legacy-',p.point_id), rp.point_name=p.point_name,
    rp.longitude=p.longitude, rp.latitude=p.latitude, rp.address_text=p.address_text;

ALTER TABLE route_point
    MODIFY poi_id VARCHAR(80) NOT NULL,
    MODIFY point_name VARCHAR(100) NOT NULL,
    MODIFY longitude DECIMAL(9,6) NOT NULL,
    MODIFY latitude DECIMAL(9,6) NOT NULL;
ALTER TABLE route_point DROP FOREIGN KEY fk_route_point_point;
ALTER TABLE route_point DROP INDEX uq_route_point_point;
ALTER TABLE route_point DROP INDEX idx_route_point_point_route;
ALTER TABLE route_point DROP COLUMN point_id;
ALTER TABLE route_point ADD CONSTRAINT uq_route_point_poi UNIQUE (route_id, provider, poi_id);
ALTER TABLE route_point ADD INDEX idx_route_point_poi (provider, poi_id, route_id);

ALTER TABLE route_checkin DROP COLUMN point_ids_snapshot;
DROP TABLE map_point;
