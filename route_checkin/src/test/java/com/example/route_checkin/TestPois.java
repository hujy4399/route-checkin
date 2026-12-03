package com.example.route_checkin;

import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;

final class TestPois {
    private static final AtomicLong next = new AtomicLong(1000);
    private TestPois() {}
    static long newPoint() { return next.incrementAndGet(); }
    static void stub(AmapPoiService amap) {
        when(amap.resolve(anyString())).thenAnswer(call -> {
            String id = call.getArgument(0);
            return Map.of("provider", "AMAP", "poiId", id, "pointName", id,
                "longitude", 116.39, "latitude", 39.98, "addressText", "测试地址",
                "coordinateSystem", "GCJ02");
        });
    }
}
