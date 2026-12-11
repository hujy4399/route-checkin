package com.example.route_checkin;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.server.ResponseStatusException;
class ManagementToolsControllerTest {
 @Test void importsXmlAndRejectsInvalidWholeBatch(){
  JdbcTemplate jdbc=mock(JdbcTemplate.class);var c=new ManagementToolsController(jdbc);
  String xml="<products><product><product_name>杯子</product_name><description>纪念品</description><points_price>10</points_price><stock_quantity>3</stock_quantity></product></products>";
  when(jdbc.queryForObject(anyString(),eq(Long.class),any(Object.class))).thenReturn(0L);
  assertEquals(1,c.importProducts(new MockMultipartFile("file","test.xml","application/xml",xml.getBytes(StandardCharsets.UTF_8))).get("imported"));
  verify(jdbc).update(anyString(),eq("杯子"),eq("纪念品"),eq(10),eq(3));
  clearInvocations(jdbc);
  String invalid=xml.replace("</products>","<product><product_name>错误</product_name><points_price>-1</points_price><stock_quantity>0</stock_quantity></product></products>");
  assertThrows(ResponseStatusException.class,()->c.importProducts(new MockMultipartFile("file","test.xml","application/xml",invalid.getBytes(StandardCharsets.UTF_8))));
  verify(jdbc,never()).update(anyString(),any(Object[].class));
 }
 @Test void rejectsExternalEntitiesAndSqlIdentifiers(){
  var jdbc=mock(JdbcTemplate.class);var c=new ManagementToolsController(jdbc);
  String xml="<!DOCTYPE products [<!ENTITY x SYSTEM 'file:///no-read'>]><products>&x;</products>";
  assertThrows(ResponseStatusException.class,()->c.importProducts(new MockMultipartFile("file","test.xml","application/xml",xml.getBytes(StandardCharsets.UTF_8))));
  assertThrows(ResponseStatusException.class,()->c.drill("users;DROP TABLE app_user","year",LocalDate.now(),LocalDate.now(),0));
  verifyNoInteractions(jdbc);
 }
}
