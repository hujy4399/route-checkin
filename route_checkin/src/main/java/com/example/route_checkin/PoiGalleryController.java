package com.example.route_checkin;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;
@RestController
@RequestMapping("/api/pois")
public class PoiGalleryController {
 private final JdbcTemplate jdbc;
 public PoiGalleryController(JdbcTemplate jdbc){this.jdbc=jdbc;}
 @GetMapping("/{poiId}/gallery")
 public Map<String,Object> gallery(@PathVariable String poiId,@RequestParam(defaultValue="AMAP") String provider){
  var rows=jdbc.queryForList("""
   SELECT rp.longitude,rp.latitude,rp.coordinate_system AS coordinateSystem,rp.point_name AS pointName,
    rp.address_text AS addressText,rp.image_url AS imageUrl,rp.description AS description,
    r.route_id AS routeId,r.title,u.nickname AS author
   FROM route_point rp JOIN `route` r ON r.route_id=rp.route_id
   JOIN app_user u ON u.user_id=r.publisher_id
   WHERE rp.provider=? AND rp.poi_id=? AND r.route_status='PUBLISHED'
   ORDER BY r.published_at DESC,r.route_id DESC LIMIT 100
   """,provider,poiId);
  return Map.of("entries",rows);
 }
}
