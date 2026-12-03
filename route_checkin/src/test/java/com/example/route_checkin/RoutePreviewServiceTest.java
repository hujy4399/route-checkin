package com.example.route_checkin;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.awt.Color;
import java.awt.image.BufferedImage;
import java.util.List;
import org.junit.jupiter.api.Test;

class RoutePreviewServiceTest {
    @Test
    void rendersRealRouteOnMapAndFadesOnlyTheOuterBackground() {
        BufferedImage map = new BufferedImage(400, 400, BufferedImage.TYPE_INT_RGB);
        var graphics = map.createGraphics();
        graphics.setColor(new Color(221, 211, 188));
        graphics.fillRect(0, 0, 400, 400);
        graphics.dispose();
        var points = List.of(
            new RoutePreviewService.GeoPoint(116.4174, 39.9245),
            new RoutePreviewService.GeoPoint(116.4174, 39.9336));
        var image = RoutePreviewService.compose(map, points, RoutePreviewService.fit(points));
        assertEquals(400, image.getWidth());
        assertEquals(255, image.getRGB(200, 200) >>> 24);
        assertEquals(0, image.getRGB(0, 200) >>> 24);
        assertTrue((image.getRGB(325, 200) >>> 24) > (image.getRGB(385, 200) >>> 24));
        int darkRoutePixels = 0;
        for (int y = 65; y < 335; y++) if ((image.getRGB(200, y) & 0xff) < 100) darkRoutePixels++;
        assertTrue(darkRoutePixels > 30);
    }
}
