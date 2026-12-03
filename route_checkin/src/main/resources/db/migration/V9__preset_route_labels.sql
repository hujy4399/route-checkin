-- Curated starting set. Existing labels and route associations are preserved.
INSERT INTO keyword(keyword_name) VALUES
('城市漫步'),('自然风光'),('历史人文'),('公园休闲'),('美食探店'),
('亲子出游'),('摄影打卡'),('徒步'),('骑行'),('夜游')
ON DUPLICATE KEY UPDATE keyword_name=VALUES(keyword_name);
