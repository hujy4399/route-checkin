package com.example.route_checkin;
import java.util.*;
import java.io.*;
import org.apache.poi.ss.usermodel.*;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.http.*;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/admin/batch")
public class BatchImportController {
 private final JdbcTemplate jdbc; private final MediaController media;private final ProjectService service;
 public BatchImportController(JdbcTemplate jdbc,MediaController media,ProjectService service){this.jdbc=jdbc;this.media=media;this.service=service;}
 private ResponseStatusException bad(String s){return new ResponseStatusException(HttpStatus.BAD_REQUEST,s);}
 private void category(String c){if(!Set.of("routes","products").contains(c))throw bad("图片分类无效");}
 @GetMapping("/images") public List<Map<String,Object>> images(@RequestParam String category){category(category);return jdbc.queryForList("SELECT image_code AS code,image_url AS url FROM image_library WHERE category=? ORDER BY image_code",category);}
 @PostMapping("/images") @Transactional
 public Map<String,Object> upload(@RequestParam String category,@RequestParam("files") MultipartFile[] files) throws Exception {
  category(category);if(files.length<1||files.length>100)throw bad("每批1至100张图片");
  Set<String> codes=new HashSet<>();List<String> names=new ArrayList<>();
  for(var file:files){String name=Objects.toString(file.getOriginalFilename(),"");if(!name.matches("[A-Za-z0-9_-]{1,40}\\.(?i:png|jpe?g)"))throw bad("图片文件名需为编号.png或编号.jpg，例如1.jpg");String code=name.substring(0,name.lastIndexOf('.'));if(!codes.add(code)||jdbc.queryForObject("SELECT COUNT(*) FROM image_library WHERE category=? AND image_code=?",Long.class,category,code)>0)throw bad("图片编号重复："+code);names.add(code);}
  for(int i=0;i<files.length;i++){String url=media.upload(files[i]).get("url");jdbc.update("INSERT INTO image_library(category,image_code,image_url) VALUES(?,?,?)",category,names.get(i),url);}
  return Map.of("imported",files.length);
 }
 String image(String category,String code){if(code.isBlank())return null;var urls=jdbc.queryForList("SELECT image_url FROM image_library WHERE category=? AND image_code=?",String.class,category,code);if(urls.isEmpty())throw bad("找不到"+category+"图片编号："+code);return urls.get(0);}
 private String[] headers(String c){return c.equals("routes")?new String[]{"路线名称","介绍","图片编号","地点ID（按顺序逗号分隔）","标签ID（逗号分隔）"}:new String[]{"商品名称","介绍","积分价格","库存","图片编号"};}
 @GetMapping("/{category}/template") public ResponseEntity<byte[]> template(@PathVariable String category) throws Exception {
  category(category);try(var w=new XSSFWorkbook();var out=new ByteArrayOutputStream()){var s=w.createSheet("导入数据");var r=s.createRow(0);String[] h=headers(category);for(int i=0;i<h.length;i++){r.createCell(i).setCellValue(h[i]);s.setColumnWidth(i,i>=4?10000:6000);}w.write(out);return ResponseEntity.ok().header(HttpHeaders.CONTENT_DISPOSITION,"attachment; filename="+category+"-template.xlsx").contentType(MediaType.APPLICATION_OCTET_STREAM).body(out.toByteArray());}
 }
 @PostMapping("/{category}/import") @Transactional
 public Map<String,Object> importData(@PathVariable String category,@RequestParam MultipartFile file,Authentication auth){
  category(category);if(file.isEmpty()||file.getSize()>2*1024*1024)throw bad("文件须在2MB以内");
  List<String[]> rows=new ArrayList<>();try(var w=new XSSFWorkbook(file.getInputStream())){var sheet=w.getSheetAt(0);if(sheet.getLastRowNum()>1000)throw bad("最多1000行");var f=new DataFormatter(Locale.ROOT);String[] h=headers(category);if(sheet.getRow(0)==null)throw bad("缺少表头");boolean legacy=category.equals("routes")&&"推荐分钟".equals(f.formatCellValue(sheet.getRow(0).getCell(2)));for(int i=0;i<h.length;i++)if(!h[i].equals(f.formatCellValue(sheet.getRow(0).getCell(legacy&&i>=2?i+1:i))))throw bad("表头不匹配，请下载新模板");for(int i=1;i<=sheet.getLastRowNum();i++){var r=sheet.getRow(i);if(r==null)continue;String[] values=new String[h.length];for(int j=0;j<h.length;j++){var cell=r.getCell(legacy&&j>=2?j+1:j);if(cell!=null&&cell.getCellType()==CellType.FORMULA)throw bad("第"+(i+1)+"行不接受公式");values[j]=f.formatCellValue(cell).trim();}if(Arrays.stream(values).anyMatch(v->!v.isBlank()))rows.add(values);}}
  catch(ResponseStatusException e){throw e;}catch(Exception e){throw bad("无法读取Excel，请使用.xlsx模板");}
  if(rows.isEmpty())throw bad("没有可导入的数据");Set<String> names=new HashSet<>();List<Long> ids=new ArrayList<>();int line=1;
  for(var r:rows){line++;try{
   if(r[0].isBlank()||r[0].length()>120||!names.add(r[0]))throw bad("名称为空、过长或批内重复");
   if(category.equals("products")){int price=Integer.parseInt(r[2]),stock=Integer.parseInt(r[3]);if(price<1||stock<0||r[1].length()>1000)throw bad("积分、库存或介绍不合法");if(jdbc.queryForObject("SELECT COUNT(*) FROM reward_product WHERE product_name=?",Long.class,r[0])>0)throw bad("商品名称已存在");jdbc.update("INSERT INTO reward_product(product_name,description,points_price,stock_quantity,image_url,product_status) VALUES(?,?,?,?,?,'ON_SALE')",r[0],r[1],price,stock,image(category,r[4]));}
   else {var pois=Arrays.stream(r[3].split("[,，]",-1)).map(String::trim).map(id->new ApiController.RoutePoi("AMAP",id,null,null)).toList();List<Long> tags=r[4].isBlank()?List.of():Arrays.stream(r[4].split("[,，]")).map(String::trim).map(Long::valueOf).toList();var req=new ApiController.RouteRequest(r[0],r[1],image(category,r[2]),"NORMAL",null,null,null,0,null,tags,null,null,null,null,pois);ids.add(service.createRoute(auth.getName(),req));}
  }catch(ResponseStatusException e){throw bad("第"+line+"个数据行："+e.getReason());}catch(NumberFormatException e){throw bad("第"+line+"个数据行：数值格式错误");}}
  return Map.of("imported",rows.size(),"routeIds",ids);
 }
 @GetMapping("/references") public Map<String,Object> references(){return Map.of("keywords",jdbc.queryForList("SELECT keyword_id AS id,keyword_name AS name FROM keyword WHERE is_active=1"),"pois",jdbc.queryForList("SELECT DISTINCT poi_id AS id,point_name AS name FROM route_point WHERE provider='AMAP' LIMIT 200"));}
}
