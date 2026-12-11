package com.example.route_checkin;
import static org.junit.jupiter.api.Assertions.*;
import java.io.ByteArrayInputStream;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.server.ResponseStatusException;
class BatchImportControllerTest {
 @Test void templatesContainImageAndOrderedPoiColumns() throws Exception {
  var c=new BatchImportController(null,null,null);
  try(var w=new XSSFWorkbook(new ByteArrayInputStream(c.template("routes").getBody()))){assertEquals("图片编号",w.getSheetAt(0).getRow(0).getCell(3).getStringCellValue());assertEquals("地点ID（按顺序逗号分隔）",w.getSheetAt(0).getRow(0).getCell(4).getStringCellValue());}
  try(var w=new XSSFWorkbook(new ByteArrayInputStream(c.template("products").getBody()))){assertEquals("图片编号",w.getSheetAt(0).getRow(0).getCell(4).getStringCellValue());}
 }
 @Test void rejectsEmptyFileAndInvalidCategoryBeforeWriting(){var c=new BatchImportController(null,null,null);assertThrows(ResponseStatusException.class,()->c.importData("routes",new MockMultipartFile("file",new byte[0]),null));assertThrows(ResponseStatusException.class,()->c.images("../other"));assertThrows(ResponseStatusException.class,()->c.upload("routes",new org.springframework.web.multipart.MultipartFile[]{new MockMultipartFile("files","../1.png","image/png",new byte[]{1})}));}
}
