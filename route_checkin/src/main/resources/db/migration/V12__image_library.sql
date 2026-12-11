CREATE TABLE image_library (
 category VARCHAR(10) NOT NULL,
 image_code VARCHAR(40) NOT NULL,
 image_url VARCHAR(100) NOT NULL,
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(category,image_code),
 CONSTRAINT chk_image_category CHECK(category IN ('routes','products'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
