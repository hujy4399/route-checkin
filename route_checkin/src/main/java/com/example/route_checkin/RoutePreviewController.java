package com.example.route_checkin;

import java.time.Duration;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
public class RoutePreviewController {
    private final RoutePreviewService previews;

    public RoutePreviewController(RoutePreviewService previews) { this.previews = previews; }

    @GetMapping("/api/routes/{id}/preview-map")
    public ResponseEntity<Resource> image(@PathVariable long id, @RequestParam("v") long version) {
        var path = previews.publishedFile(id, version);
        if (path == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        return ResponseEntity.ok().contentType(MediaType.IMAGE_PNG)
            .cacheControl(CacheControl.maxAge(Duration.ofDays(30)).cachePublic())
            .body(new FileSystemResource(path));
    }
}
