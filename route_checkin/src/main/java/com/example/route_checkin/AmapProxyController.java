package com.example.route_checkin;

import jakarta.servlet.http.HttpServletRequest;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** The JS API serviceHost proxy keeps securityJsCode on the server. */
@RestController
public class AmapProxyController {
    private final HttpClient client = HttpClient.newHttpClient();
    private final String securityCode;

    public AmapProxyController(@Value("${app.amap.js-security-code:}") String securityCode) {
        this.securityCode = securityCode;
    }

    @GetMapping("/_AMapService/**")
    public ResponseEntity<byte[]> proxy(HttpServletRequest request) {
        if (securityCode.isBlank()) return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).build();
        String path = request.getRequestURI().substring("/_AMapService".length());
        if (!path.matches("/[A-Za-z0-9_./-]{1,200}") || path.contains(".."))
            return ResponseEntity.badRequest().build();
        String query = request.getQueryString();
        if (query != null && query.length() > 4096) return ResponseEntity.badRequest().build();
        String host = path.startsWith("/v4/map/styles") ? "webapi.amap.com" : "restapi.amap.com";
        String suffix = (query == null || query.isBlank() ? "?" : "?" + query + "&")
            + "jscode=" + URLEncoder.encode(securityCode, StandardCharsets.UTF_8);
        try {
            var upstream = HttpRequest.newBuilder(URI.create("https://" + host + path + suffix))
                .GET().build();
            var response = client.send(upstream, HttpResponse.BodyHandlers.ofByteArray());
            HttpHeaders headers = new HttpHeaders();
            response.headers().firstValue("content-type").ifPresent(value -> headers.add("Content-Type", value));
            return new ResponseEntity<>(response.body(), headers, HttpStatus.valueOf(response.statusCode()));
        } catch (Exception ex) {
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY).build();
        }
    }
}
