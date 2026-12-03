package com.example.route_checkin;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.util.UriComponentsBuilder;

@Service
public class AmapPoiService {
    private static final Logger log = LoggerFactory.getLogger(AmapPoiService.class);
    private static final Set<String> RATE_LIMIT_CODES = Set.of(
        "10004", "10014", "10015", "10019", "10020", "10021", "10029");
    private final String webKey;
    private final String jsKey;
    private final String jsSecurityCode;
    private final RestClient client;
    private final long minIntervalNanos;
    private final long[] retryDelaysMillis;
    private final Object rateLock = new Object();
    private long nextRequestAt;

    @Autowired
    public AmapPoiService(@Value("${app.amap.web-key:}") String webKey,
                          @Value("${app.amap.js-key:}") String jsKey,
                          @Value("${app.amap.js-security-code:}") String jsSecurityCode) {
        this(webKey, jsKey, jsSecurityCode, RestClient.create(), 500, new long[] {1000, 2000, 4000});
    }

    AmapPoiService(String webKey, String jsKey, String jsSecurityCode, RestClient client,
                   long minIntervalMillis, long[] retryDelaysMillis) {
        this.webKey = webKey;
        this.jsKey = jsKey;
        this.jsSecurityCode = jsSecurityCode;
        this.client = client;
        this.minIntervalNanos = TimeUnit.MILLISECONDS.toNanos(minIntervalMillis);
        this.retryDelaysMillis = retryDelaysMillis.clone();
    }

    public Map<String, Object> config() {
        return Map.of("jsKey", jsKey,
            "configured", !webKey.isBlank() && !jsKey.isBlank() && !jsSecurityCode.isBlank());
    }

    public List<Map<String, Object>> search(String q, String city) {
        if (q == null || q.isBlank() || q.length() > 80) return List.of();
        var uri = UriComponentsBuilder.fromUriString("https://restapi.amap.com/v3/place/text")
            .queryParam("key", key()).queryParam("keywords", q.trim())
            .queryParam("offset", 20).queryParam("page", 1).queryParam("extensions", "base");
        if (city != null && !city.isBlank() && city.length() <= 30) uri.queryParam("city", city.trim());
        return pois(uri);
    }

    public Map<String, Object> resolve(String poiId) {
        if (poiId == null || !poiId.matches("[A-Za-z0-9]{6,30}"))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "高德点位 ID 无效");
        var uri = UriComponentsBuilder.fromUriString("https://restapi.amap.com/v3/place/detail")
            .queryParam("key", key()).queryParam("id", poiId);
        return pois(uri).stream().filter(p -> poiId.equals(p.get("poiId"))).findFirst()
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "高德点位不存在或已失效"));
    }

    private String key() {
        if (webKey.isBlank()) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
            "尚未配置高德 Web 服务 Key");
        return webKey;
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> pois(UriComponentsBuilder uri) {
        Map<String, Object> result = requestWithRetry(uri);
        List<Map<String, Object>> out = new ArrayList<>();
        if (!(result.get("pois") instanceof List<?> raw)) return out;
        for (Object item : raw) {
            if (!(item instanceof Map<?, ?> p) || !(p.get("id") instanceof String id)
                    || !(p.get("location") instanceof String loc)) continue;
            if (!id.matches("[A-Za-z0-9]{6,30}")) continue;
            String[] pair = loc.split(",");
            if (pair.length != 2) continue;
            try {
                double lng = Double.parseDouble(pair[0]), lat = Double.parseDouble(pair[1]);
                String name = String.valueOf(p.get("name") == null ? "" : p.get("name"));
                if (name.isBlank()) continue;
                Object address = p.get("address");
                String addressText = address instanceof String s ? s : "";
                out.add(Map.of("provider", "AMAP", "poiId", id, "pointName", name.substring(0, Math.min(100, name.length())),
                    "longitude", lng, "latitude", lat,
                    "addressText", addressText.substring(0, Math.min(255, addressText.length())),
                    "coordinateSystem", "GCJ02"));
            } catch (NumberFormatException ignored) { }
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> requestWithRetry(UriComponentsBuilder uri) {
        for (int attempt = 0; ; attempt++) {
            pace();
            Map<String, Object> result;
            try {
                result = client.get().uri(uri.build().encode().toUri()).retrieve().body(Map.class);
            } catch (RestClientResponseException ex) {
                String code = "HTTP " + ex.getStatusCode().value();
                log.warn("高德地点服务 HTTP 失败：{}，第 {} 次请求", code, attempt + 1);
                if (ex.getStatusCode().value() == 429 && attempt < retryDelaysMillis.length) {
                    pause(retryDelaysMillis[attempt]);
                    continue;
                }
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "高德地点服务失败（" + code + "）");
            } catch (Exception ex) {
                log.warn("高德地点服务请求异常：{}", ex.getClass().getSimpleName());
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "高德地点服务暂不可用");
            }
            if (result != null && "1".equals(String.valueOf(result.get("status")))) return result;
            String code = safeText(result == null ? null : result.get("infocode"), 32);
            String info = safeText(result == null ? null : result.get("info"), 80);
            log.warn("高德地点服务返回失败：infocode={}，info={}，第 {} 次请求", code, info, attempt + 1);
            if (RATE_LIMIT_CODES.contains(code) && attempt < retryDelaysMillis.length) {
                pause(retryDelaysMillis[attempt]);
                continue;
            }
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY,
                "高德地点服务失败（错误码 " + code + (info.isBlank() ? "" : "：" + info) + "）");
        }
    }

    private String safeText(Object value, int maxLength) {
        if (value == null) return "未知";
        String text = String.valueOf(value).replaceAll("[\\p{Cntrl}]", " ").trim();
        return text.isBlank() ? "未知" : text.substring(0, Math.min(maxLength, text.length()));
    }

    private void pace() {
        synchronized (rateLock) {
            long waitNanos = nextRequestAt - System.nanoTime();
            if (waitNanos > 0) pauseNanos(waitNanos);
            nextRequestAt = System.nanoTime() + minIntervalNanos;
        }
    }

    private void pause(long millis) {
        pauseNanos(TimeUnit.MILLISECONDS.toNanos(millis));
    }

    private void pauseNanos(long nanos) {
        try {
            TimeUnit.NANOSECONDS.sleep(nanos);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "高德地点请求已中断");
        }
    }
}
