CREATE FULLTEXT INDEX ft_route_text ON `route` (title, description) WITH PARSER ngram;
CREATE TABLE audit_log (
 log_id BIGINT PRIMARY KEY AUTO_INCREMENT,
 occurred_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 username VARCHAR(50) NOT NULL,
 method VARCHAR(10) NOT NULL,
 request_path VARCHAR(255) NOT NULL,
 response_status INT NOT NULL,
 INDEX idx_audit_time(occurred_at), INDEX idx_audit_user(username,occurred_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
