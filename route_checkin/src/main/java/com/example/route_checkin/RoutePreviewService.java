package com.example.route_checkin;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.annotation.PreDestroy;
import java.awt.BasicStroke;
import java.awt.Color;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.imageio.ImageIO;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@Service
public class RoutePreviewService {
    private static final Logger log = LoggerFactory.getLogger(RoutePreviewService.class);
    private static final int SIZE = 400;
    private final JdbcTemplate jdbc;
    private final String webKey;
    private final Path directory;
    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(8)).build();
    private final ObjectMapper json = new ObjectMapper();
    private final ExecutorService worker = Executors.newSingleThreadExecutor(task -> {
        Thread thread = new Thread(task, "route-preview-generator");
        thread.setDaemon(true);
        return thread;
    });
    private final Set<Long> queued = ConcurrentHashMap.newKeySet();
    private long nextRequestAt;

    public RoutePreviewService(JdbcTemplate jdbc, @Value("${app.amap.web-key:}") String webKey,
                               @Value("${app.upload-dir:uploads}") String uploadDir) {
        this.jdbc = jdbc;
        this.webKey = webKey;
        this.directory = Path.of(uploadDir).toAbsolutePath().normalize().resolve("route-previews");
    }

    public void scheduleAfterCommit(long routeId) {
        if (webKey.isBlank()) return;
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override public void afterCommit() { schedule(routeId); }
            });
        } else schedule(routeId);
    }

    private void schedule(long routeId) {
        if (!queued.add(routeId)) return;
        worker.execute(() -> {
            try { generateIfMissing(routeId); }
            catch (Exception ex) { log.warn("路线 #{} 地图预览生成失败：{}", routeId, ex.getMessage()); }
            finally { queued.remove(routeId); }
        });
    }

    @EventListener(ApplicationReadyEvent.class)
    public void backfillPublished() {
        if (webKey.isBlank()) {
            log.warn("未配置 AMAP_WEB_KEY，路线地图预览暂不能生成");
            return;
        }
        List<Long> ids = jdbc.queryForList("SELECT route_id FROM `route` WHERE route_status='PUBLISHED' ORDER BY route_id", Long.class);
        ids.forEach(this::schedule);
    }

    public String urlIfReady(long routeId, long version) {
        return Files.isRegularFile(file(routeId, version))
            ? "/api/routes/" + routeId + "/preview-map?v=" + version : null;
    }

    public Path publishedFile(long routeId, long version) {
        List<Long> versions = jdbc.queryForList(
            "SELECT version FROM `route` WHERE route_id=? AND route_status='PUBLISHED'", Long.class, routeId);
        if (versions.isEmpty() || versions.get(0) != version) return null;
        Path path = file(routeId, version);
        return Files.isRegularFile(path) ? path : null;
    }

    private Path file(long routeId, long version) {
        return directory.resolve(routeId + "-" + version + ".png");
    }

    private void generateIfMissing(long routeId) throws Exception {
        List<Long> versions = jdbc.queryForList("SELECT version FROM `route` WHERE route_id=?", Long.class, routeId);
        if (versions.isEmpty()) return;
        long version = versions.get(0);
        Path destination = file(routeId, version);
        if (Files.isRegularFile(destination)) return;
        List<Map<String, Object>> rows = jdbc.queryForList(
            "SELECT longitude,latitude,coordinate_system FROM route_point WHERE route_id=? ORDER BY sequence_no", routeId);
        List<GeoPoint> points = new ArrayList<>();
        List<Integer> legacyIndexes = new ArrayList<>();
        for (var row : rows) {
            double lng = ((Number) row.get("longitude")).doubleValue();
            double lat = ((Number) row.get("latitude")).doubleValue();
            if (Double.isFinite(lng) && Double.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 85) {
                if ("WGS84".equals(row.get("coordinate_system"))) legacyIndexes.add(points.size());
                points.add(new GeoPoint(lng, lat));
            }
        }
        if (points.size() < 2) return;
        convertLegacyPoints(points, legacyIndexes);
        View view = fit(points);
        BufferedImage background = fetchMap(view);
        BufferedImage preview = compose(background, points, view);
        Files.createDirectories(directory);
        Path temporary = Files.createTempFile(directory, "preview-", ".png");
        try {
            if (!ImageIO.write(preview, "png", temporary.toFile())) throw new IOException("PNG 编码器不可用");
            Files.move(temporary, destination, StandardCopyOption.REPLACE_EXISTING);
            log.info("路线 #{} 地图预览已生成", routeId);
        } finally { Files.deleteIfExists(temporary); }
    }

    private void convertLegacyPoints(List<GeoPoint> points, List<Integer> indexes) throws Exception {
        for (int offset = 0; offset < indexes.size(); offset += 40) {
            List<Integer> batch = indexes.subList(offset, Math.min(indexes.size(), offset + 40));
            String locations = batch.stream().map(index -> {
                GeoPoint point = points.get(index);
                return String.format(Locale.ROOT, "%.6f,%.6f", point.lng(), point.lat());
            }).reduce((a, b) -> a + "|" + b).orElseThrow();
            String url = "https://restapi.amap.com/v3/assistant/coordinate/convert?locations="
                + URLEncoder.encode(locations, StandardCharsets.UTF_8) + "&coordsys=gps&key="
                + URLEncoder.encode(webKey, StandardCharsets.UTF_8);
            for (int attempt = 0; attempt < 3; attempt++) {
                throttle();
                var response = client.send(HttpRequest.newBuilder(URI.create(url))
                    .timeout(Duration.ofSeconds(15)).GET().build(), HttpResponse.BodyHandlers.ofByteArray());
                JsonNode data = json.readTree(response.body());
                String code = data.path("infocode").asText(String.valueOf(response.statusCode()));
                if (response.statusCode() == 200 && "1".equals(data.path("status").asText())) {
                    String[] converted = data.path("locations").asText().split(";");
                    if (converted.length != batch.size()) throw new IOException("高德坐标转换返回数量不符");
                    for (int i = 0; i < batch.size(); i++) {
                        String[] pair = converted[i].split(",");
                        if (pair.length != 2) throw new IOException("高德坐标转换返回格式错误");
                        points.set(batch.get(i), new GeoPoint(Double.parseDouble(pair[0]), Double.parseDouble(pair[1])));
                    }
                    break;
                }
                log.warn("高德坐标转换返回错误码 {}，第 {} 次请求", code, attempt + 1);
                if (attempt == 2 || !retryable(response.statusCode(), code))
                    throw new IOException("高德坐标转换错误码 " + code);
                Thread.sleep((attempt + 1) * 1200L);
            }
        }
    }

    private void throttle() throws InterruptedException {
        long wait = nextRequestAt - System.currentTimeMillis();
        if (wait > 0) Thread.sleep(wait);
        nextRequestAt = System.currentTimeMillis() + 800;
    }

    private boolean retryable(int httpStatus, String code) {
        return httpStatus == 429 || Set.of("10004", "10014", "10015", "10019", "10020", "10021", "10029").contains(code);
    }

    private BufferedImage fetchMap(View view) throws Exception {
        String location = String.format(Locale.ROOT, "%.6f,%.6f", view.centerLng(), view.centerLat());
        String url = "https://restapi.amap.com/v3/staticmap?location=" + location
            + "&zoom=" + view.zoom() + "&size=" + SIZE + "*" + SIZE
            + "&key=" + URLEncoder.encode(webKey, StandardCharsets.UTF_8);
        for (int attempt = 0; attempt < 3; attempt++) {
            throttle();
            var request = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(15)).GET().build();
            var response = client.send(request, HttpResponse.BodyHandlers.ofByteArray());
            String type = response.headers().firstValue("content-type").orElse("").toLowerCase(Locale.ROOT);
            if (response.statusCode() == 200 && type.startsWith("image/")) {
                BufferedImage image = ImageIO.read(new ByteArrayInputStream(response.body()));
                if (image != null) return image;
            }
            String code = String.valueOf(response.statusCode());
            if (type.contains("json") || response.body().length > 0) {
                try { code = json.readTree(response.body()).path("infocode").asText(code); }
                catch (IOException ignored) { }
            }
            log.warn("高德静态地图返回错误码 {}，第 {} 次请求", code, attempt + 1);
            if (attempt == 2 || !retryable(response.statusCode(), code))
                throw new IOException("高德静态地图错误码 " + code);
            Thread.sleep((attempt + 1) * 1200L);
        }
        throw new IOException("高德静态地图不可用");
    }

    static View fit(List<GeoPoint> points) {
        for (int zoom = 17; zoom >= 3; zoom--) {
            double minX = Double.POSITIVE_INFINITY, maxX = Double.NEGATIVE_INFINITY;
            double minY = Double.POSITIVE_INFINITY, maxY = Double.NEGATIVE_INFINITY;
            for (GeoPoint point : points) {
                minX = Math.min(minX, pixelX(point.lng(), zoom));
                maxX = Math.max(maxX, pixelX(point.lng(), zoom));
                minY = Math.min(minY, pixelY(point.lat(), zoom));
                maxY = Math.max(maxY, pixelY(point.lat(), zoom));
            }
            if (zoom == 3 || (maxX - minX <= 235 && maxY - minY <= 235)) {
                double world = 256.0 * (1 << zoom);
                double centerX = (minX + maxX) / 2, centerY = (minY + maxY) / 2;
                double lng = centerX / world * 360 - 180;
                double lat = Math.toDegrees(Math.atan(Math.sinh(Math.PI * (1 - 2 * centerY / world))));
                return new View(lng, lat, centerX, centerY, zoom);
            }
        }
        throw new IllegalArgumentException("路线坐标无效");
    }

    static BufferedImage compose(BufferedImage source, List<GeoPoint> points, View view) {
        BufferedImage scaled = new BufferedImage(SIZE, SIZE, BufferedImage.TYPE_INT_ARGB);
        var baseGraphics = scaled.createGraphics();
        baseGraphics.drawImage(source, 0, 0, SIZE, SIZE, null);
        baseGraphics.dispose();
        BufferedImage result = new BufferedImage(SIZE, SIZE, BufferedImage.TYPE_INT_ARGB);
        for (int y = 0; y < SIZE; y++) for (int x = 0; x < SIZE; x++) {
            int color = scaled.getRGB(x, y);
            double radius = Math.hypot(x - SIZE / 2.0, y - SIZE / 2.0) / (SIZE / 2.0);
            double fade = radius <= .54 ? 1 : radius >= 1 ? 0 : 1 - (radius - .54) / .46;
            fade = fade * fade * (3 - 2 * fade);
            int alpha = (int) Math.round(((color >>> 24) & 255) * fade);
            result.setRGB(x, y, (alpha << 24) | (color & 0xffffff));
        }
        var graphics = result.createGraphics();
        graphics.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
        int[] xs = new int[points.size()], ys = new int[points.size()];
        for (int i = 0; i < points.size(); i++) {
            xs[i] = (int) Math.round(SIZE / 2.0 + pixelX(points.get(i).lng(), view.zoom()) - view.centerX());
            ys[i] = (int) Math.round(SIZE / 2.0 + pixelY(points.get(i).lat(), view.zoom()) - view.centerY());
        }
        graphics.setColor(new Color(255, 253, 245, 230));
        graphics.setStroke(new BasicStroke(12, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
        graphics.drawPolyline(xs, ys, points.size());
        graphics.setColor(new Color(24, 65, 51));
        graphics.setStroke(new BasicStroke(7, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
        graphics.drawPolyline(xs, ys, points.size());
        for (int i = 0; i < points.size(); i++) {
            int radius = i == 0 || i == points.size() - 1 ? 8 : 6;
            graphics.setColor(new Color(255, 253, 245));
            graphics.fillOval(xs[i] - radius, ys[i] - radius, radius * 2, radius * 2);
            graphics.setColor(new Color(24, 65, 51));
            graphics.setStroke(new BasicStroke(3));
            graphics.drawOval(xs[i] - radius, ys[i] - radius, radius * 2, radius * 2);
        }
        graphics.dispose();
        return result;
    }

    private static double pixelX(double lng, int zoom) {
        return (lng + 180) / 360 * 256.0 * (1 << zoom);
    }

    private static double pixelY(double lat, int zoom) {
        double sine = Math.sin(Math.toRadians(lat));
        return (0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) * 256.0 * (1 << zoom);
    }

    @PreDestroy
    public void close() { worker.shutdownNow(); }

    record GeoPoint(double lng, double lat) { }
    record View(double centerLng, double centerLat, double centerX, double centerY, int zoom) { }
}
