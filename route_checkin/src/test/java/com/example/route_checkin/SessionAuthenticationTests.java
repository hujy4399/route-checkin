package com.example.route_checkin;

import static org.junit.jupiter.api.Assertions.*;
import java.net.*;
import java.net.http.*;
import java.util.UUID;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;

@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties="app.rewards.scheduling-enabled=false")
class SessionAuthenticationTests {
    @LocalServerPort int port;
    @Autowired JdbcTemplate jdbc;
    @Autowired PasswordEncoder encoder;
    HttpClient client() { return HttpClient.newBuilder().cookieHandler(new CookieManager(null,CookiePolicy.ACCEPT_ALL)).build(); }
    HttpResponse<String> send(HttpClient client,String method,String path,String body,String token) throws Exception {
        var request=HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+path));
        if(token!=null)request.header("X-XSRF-TOKEN",token);
        if(body!=null)request.header("Content-Type","application/json");
        return client.send(request.method(method,body==null?HttpRequest.BodyPublishers.noBody():HttpRequest.BodyPublishers.ofString(body)).build(),HttpResponse.BodyHandlers.ofString());
    }
    String csrf(HttpClient client) throws Exception {
        var response=send(client,"GET","/api/auth/csrf",null,null);assertEquals(200,response.statusCode());
        var matcher=Pattern.compile("\"token\":\"([^\"]+)\"").matcher(response.body());assertTrue(matcher.find());return matcher.group(1);
    }
    @Test
    void sessionSurvivesReloadLogoutAndCsrfAreEnforcedAndRolesRefresh() throws Exception {
        String user="session_"+UUID.randomUUID().toString().replace("-","").substring(0,12),password="SessionTest123!";
        jdbc.update("INSERT INTO app_user(username,password_hash,nickname,account_status) VALUES(?,?,?,'ACTIVE')",user,encoder.encode(password),user);
        long uid=jdbc.queryForObject("SELECT user_id FROM app_user WHERE username=?",Long.class,user);
        jdbc.update("INSERT INTO user_role(user_id,role_id) SELECT ?,role_id FROM app_role WHERE role_code='USER'",uid);
        try {
            var client=client();String token=csrf(client);
            String login="{\"username\":\""+user+"\",\"password\":\""+password+"\"}";
            assertEquals(401,send(client,"GET","/api/auth/me",null,null).statusCode());
            assertEquals(403,send(client,"POST","/api/auth/login",login,null).statusCode());
            var authenticated=send(client,"POST","/api/auth/login",login,token);assertEquals(200,authenticated.statusCode(),authenticated.body());
            assertTrue(authenticated.headers().allValues("set-cookie").stream().anyMatch(c->c.contains("JSESSIONID")&&c.toLowerCase().contains("httponly")));
            assertEquals(200,send(client,"GET","/api/auth/me",null,null).statusCode());
            assertEquals(200,send(client,"GET","/api/auth/me",null,null).statusCode());
            assertEquals(403,send(client,"GET","/api/admin/users",null,null).statusCode());
            assertEquals(403,send(client,"GET","/api/admin/keywords",null,null).statusCode());
            assertEquals(403,send(client,"GET","/api/admin/map-points",null,null).statusCode());
            assertEquals(403,send(client,"PATCH","/api/admin/keywords/1/status","{\"active\":false}",csrf(client)).statusCode());
            assertEquals(403,send(client,"PATCH","/api/admin/map-points/1/status","{\"active\":false}",csrf(client)).statusCode());
            String label="label_"+UUID.randomUUID().toString().replace("-", "");
            String labelBody="{\"name\":\""+label+"\"}";
            assertEquals(403,send(client,"POST","/api/keywords",labelBody,csrf(client)).statusCode());
            assertEquals(403,send(client,"POST","/api/admin/keywords",labelBody,csrf(client)).statusCode());
            assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM keyword WHERE keyword_name=?",Integer.class,label));
            jdbc.update("INSERT INTO user_role(user_id,role_id) SELECT ?,role_id FROM app_role WHERE role_code='ADMIN'",uid);
            try {
                assertEquals(201,send(client,"POST","/api/admin/keywords",labelBody,csrf(client)).statusCode());
                assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM keyword WHERE keyword_name=?",Integer.class,label));
            } finally { jdbc.update("DELETE FROM keyword WHERE keyword_name=?",label); }

            assertEquals(200,send(client,"GET","/api/admin/users",null,null).statusCode());
            assertEquals(403,send(client,"POST","/api/auth/logout",null,null).statusCode());
            assertEquals(204,send(client,"POST","/api/auth/logout",null,csrf(client)).statusCode());
            assertEquals(401,send(client,"GET","/api/auth/me",null,null).statusCode());
            assertEquals(200,send(client,"POST","/api/auth/login",login,csrf(client)).statusCode());
            jdbc.update("UPDATE app_user SET account_status='DISABLED' WHERE user_id=?",uid);
            assertEquals(401,send(client,"GET","/api/auth/me",null,null).statusCode());
            assertEquals(401,send(client,"GET","/api/admin/users",null,null).statusCode());
        } finally {
            jdbc.update("DELETE FROM user_role WHERE user_id=?",uid);jdbc.update("DELETE FROM app_user WHERE user_id=?",uid);
        }
    }
}
