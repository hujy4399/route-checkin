package com.example.route_checkin;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import org.springframework.web.server.ResponseStatusException;

class AmapPoiServiceTest {
    private static final String DETAIL_URL =
        "https://restapi.amap.com/v3/place/detail?key=test-key&id=B000000001";

    @Test
    void displaysUpstreamErrorCodeWithoutRetryingKeyErrors() {
        var builder = RestClient.builder();
        var server = MockRestServiceServer.bindTo(builder).build();
        var service = new AmapPoiService("test-key", "js", "security", builder.build(), 0, new long[] {0});
        server.expect(requestTo(DETAIL_URL)).andRespond(withSuccess(
            "{\"status\":\"0\",\"info\":\"INVALID_USER_KEY\",\"infocode\":\"10001\"}", MediaType.APPLICATION_JSON));

        var error = assertThrows(ResponseStatusException.class, () -> service.resolve("B000000001"));
        assertTrue(error.getReason().contains("10001"));
        assertTrue(error.getReason().contains("INVALID_USER_KEY"));
        server.verify();
    }

    @Test
    void retriesRateLimitAndThenReturnsPoi() {
        var builder = RestClient.builder();
        var server = MockRestServiceServer.bindTo(builder).build();
        var service = new AmapPoiService("test-key", "js", "security", builder.build(), 0, new long[] {0});
        server.expect(requestTo(DETAIL_URL)).andRespond(withSuccess(
            "{\"status\":\"0\",\"info\":\"CKQPS_HAS_EXCEEDED_THE_LIMIT\",\"infocode\":\"10020\"}", MediaType.APPLICATION_JSON));
        server.expect(requestTo(DETAIL_URL)).andRespond(withSuccess(
            "{\"status\":\"1\",\"pois\":[{\"id\":\"B000000001\",\"name\":\"测试地点\",\"location\":\"116.4,39.9\",\"address\":\"测试地址\"}]}",
            MediaType.APPLICATION_JSON));

        assertEquals("测试地点", service.resolve("B000000001").get("pointName"));
        server.verify();
    }

    @Test
    void reportsRateLimitCodeAfterRetryIsExhausted() {
        var builder = RestClient.builder();
        var server = MockRestServiceServer.bindTo(builder).build();
        var service = new AmapPoiService("test-key", "js", "security", builder.build(), 0, new long[] {0});
        String limited = "{\"status\":\"0\",\"info\":\"ACCESS_TOO_FREQUENT\",\"infocode\":\"10004\"}";
        server.expect(requestTo(DETAIL_URL)).andRespond(withSuccess(limited, MediaType.APPLICATION_JSON));
        server.expect(requestTo(DETAIL_URL)).andRespond(withSuccess(limited, MediaType.APPLICATION_JSON));

        var error = assertThrows(ResponseStatusException.class, () -> service.resolve("B000000001"));
        assertTrue(error.getReason().contains("10004"));
        server.verify();
    }
}
