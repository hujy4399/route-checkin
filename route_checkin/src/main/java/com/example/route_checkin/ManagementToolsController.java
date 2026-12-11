package com.example.route_checkin;

import java.io.*;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.ss.usermodel.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.http.*;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/admin/tools")
public class ManagementToolsController {
 private final JdbcTemplate jdbc;
 public ManagementToolsController(JdbcTemplate jdbc){this.jdbc=jdbc;}
 private ResponseStatusException bad(String s){return new ResponseStatusException(HttpStatus.BAD_REQUEST,s);}
 private static final String[] HEADERS={"商品名称","介绍","积分价格","库存","图片编号"};
 @GetMapping("/products/export")
 public ResponseEntity<byte[]> export(@RequestParam(defaultValue="xlsx") String format,@RequestParam(defaultValue="false") boolean template) throws Exception {
  if(!Set.of("xlsx","xml").contains(format)) throw bad("格式只能为xlsx或xml");
  var rows=template?List.<Map<String,Object>>of():jdbc.queryForList("SELECT p.product_name,p.description,p.points_price,p.stock_quantity,COALESCE((SELECT i.image_code FROM image_library i WHERE i.category='products' AND i.image_url=p.image_url LIMIT 1),'') AS image_code FROM reward_product p ORDER BY p.product_id");
  byte[] bytes;
  if(format.equals("xlsx")) {
   try(var w=new XSSFWorkbook();var out=new ByteArrayOutputStream()) { var sheet=w.createSheet("商品");var head=sheet.createRow(0);for(int i=0;i<5;i++)head.createCell(i).setCellValue(HEADERS[i]);int n=1;for(var r:rows){var row=sheet.createRow(n++);row.createCell(0).setCellValue(String.valueOf(r.get("product_name")));row.createCell(1).setCellValue(Objects.toString(r.get("description"),""));row.createCell(2).setCellValue(((Number)r.get("points_price")).doubleValue());row.createCell(3).setCellValue(((Number)r.get("stock_quantity")).doubleValue());row.createCell(4).setCellValue(Objects.toString(r.get("image_code"),""));}for(int i=0;i<5;i++)sheet.setColumnWidth(i,6000);w.write(out);bytes=out.toByteArray();}
  } else {
   var out=new ByteArrayOutputStream();var x=javax.xml.stream.XMLOutputFactory.newFactory().createXMLStreamWriter(out,"UTF-8");x.writeStartDocument("UTF-8","1.0");x.writeStartElement("products");for(var r:rows){x.writeStartElement("product");for(String k:List.of("product_name","description","points_price","stock_quantity","image_code")){x.writeStartElement(k);x.writeCharacters(Objects.toString(r.get(k),""));x.writeEndElement();}x.writeEndElement();}x.writeEndElement();x.close();bytes=out.toByteArray();
  }
  return ResponseEntity.ok().header(HttpHeaders.CONTENT_DISPOSITION,"attachment; filename=products."+format).contentType(MediaType.APPLICATION_OCTET_STREAM).body(bytes);
 }
 @PostMapping("/products/import") @Transactional
 public Map<String,Object> importProducts(@RequestParam MultipartFile file) {
  if(file.isEmpty()||file.getSize()>2*1024*1024)throw bad("请选择2MB以内的文件");
  List<String[]> rows=new ArrayList<>();String name=Objects.toString(file.getOriginalFilename(),"").toLowerCase(Locale.ROOT);
  try {
   if(name.endsWith(".xlsx")){try(var w=new XSSFWorkbook(file.getInputStream())){var s=w.getSheetAt(0);if(s.getLastRowNum()>1000)throw bad("最多1000行");var fmt=new DataFormatter();for(int j=0;j<4;j++)if(!HEADERS[j].equals(fmt.formatCellValue(s.getRow(0).getCell(j))))throw bad("表头不匹配，请下载模板");for(int i=1;i<=s.getLastRowNum();i++){var r=s.getRow(i);if(r==null)continue;String[] v=new String[5];for(int j=0;j<5;j++){var c=r.getCell(j);if(c!=null&&c.getCellType()==CellType.FORMULA)throw bad("不接受公式单元格");v[j]=fmt.formatCellValue(c).trim();}if(Arrays.stream(v).anyMatch(t->!t.isBlank()))rows.add(v);}}}
   else if(name.endsWith(".xml")){var f=DocumentBuilderFactory.newInstance();f.setFeature("http://apache.org/xml/features/disallow-doctype-decl",true);f.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD,"");f.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA,"");var d=f.newDocumentBuilder().parse(file.getInputStream());if(!d.getDocumentElement().getTagName().equals("products"))throw bad("XML根节点必须是products");var list=d.getElementsByTagName("product");for(int i=0;i<list.getLength();i++){var e=(org.w3c.dom.Element)list.item(i);String[] v=new String[5];int j=0;for(String k:List.of("product_name","description","points_price","stock_quantity","image_code")){var nodes=e.getElementsByTagName(k);v[j++]=nodes.getLength()==0?"":nodes.item(0).getTextContent().trim();}rows.add(v);}}
   else throw bad("只支持.xlsx和.xml");
  }catch(ResponseStatusException e){throw e;}catch(Exception e){throw bad("文件无法读取，请使用导出的文件或模板");}
  if(rows.isEmpty()||rows.size()>1000)throw bad("需要1至1000行商品");
  List<int[]> numbers=new ArrayList<>();Set<String> names=new HashSet<>();int i=1;
  for(var r:rows){i++;try{int price=Integer.parseInt(r[2]),stock=Integer.parseInt(r[3]);if(r[0].isBlank()||r[0].length()>120||r[1].length()>1000||price<1||stock<0)throw new IllegalArgumentException();if(!names.add(r[0])||jdbc.queryForObject("SELECT COUNT(*) FROM reward_product WHERE product_name=?",Long.class,r[0])>0)throw bad("第"+i+"行商品名称重复，导入只新增商品");numbers.add(new int[]{price,stock});}catch(NumberFormatException e){throw bad("第"+i+"行价格和库存必须为整数");}catch(IllegalArgumentException e){throw bad("第"+i+"行名称、介绍、价格或库存不合法");}}
  for(int j=0;j<rows.size();j++){var r=rows.get(j);var n=numbers.get(j);String image=null;if(r[4]!=null&&!r[4].isBlank()){var urls=jdbc.queryForList("SELECT image_url FROM image_library WHERE category='products' AND image_code=?",String.class,r[4]);if(urls.isEmpty())throw bad("第"+(j+2)+"行图片编号不存在："+r[4]);image=urls.get(0);}jdbc.update("INSERT INTO reward_product(product_name,description,points_price,stock_quantity,image_url,product_status) VALUES(?,?,?,?,?,'ON_SALE')",r[0],r[1],n[0],n[1],image);}
  return Map.of("imported",rows.size());
 }
 @GetMapping("/audit")
 public Map<String,Object> audit(@RequestParam(defaultValue="") String username,@RequestParam(defaultValue="") String method,@RequestParam(defaultValue="") String path,@RequestParam(required=false) LocalDate from,@RequestParam(required=false) LocalDate to,@RequestParam(defaultValue="0") int page){
  var range=range(from,to);if(page<0||page>100000)throw bad("页码无效");
  String where=" FROM audit_log WHERE occurred_at>=? AND occurred_at<? AND username LIKE ? AND method LIKE ? AND request_path LIKE ?";
  Object[] args={range[0].atStartOfDay(),range[1].plusDays(1).atStartOfDay(),"%"+username+"%","%"+method+"%","%"+path+"%"};
  var params=new ArrayList<Object>(Arrays.asList(args));params.add(page*30);
  return Map.of("total",jdbc.queryForObject("SELECT COUNT(*)"+where,Long.class,args),"rows",jdbc.queryForList("SELECT log_id,occurred_at,username,method,request_path,response_status"+where+" ORDER BY log_id DESC LIMIT 30 OFFSET ?",params.toArray()),"summary",jdbc.queryForList("SELECT method,COUNT(*) AS total,SUM(response_status>=400) AS failed"+where+" GROUP BY method",args));
 }
 private LocalDate[] range(LocalDate from,LocalDate to){LocalDate b=to==null?LocalDate.now():to,a=from==null?b.minusDays(365):from;if(a.isAfter(b)||a.getYear()<1900||b.getYear()>9998||ChronoUnit.DAYS.between(a,b)>3660)throw bad("日期范围无效，最多十年");return new LocalDate[]{a,b};}
 @GetMapping("/drill")
 public Map<String,Object> drill(@RequestParam(defaultValue="checkins") String metric,@RequestParam(defaultValue="year") String level,@RequestParam(required=false) LocalDate from,@RequestParam(required=false) LocalDate to,@RequestParam(defaultValue="0") int page){
  var r=range(from,to);String table,col,fields;
  switch(metric){case "users":table="app_user";col="registered_at";fields="user_id AS id,username AS name,account_status AS state";break;case "routes":table="`route`";col="created_at";fields="route_id AS id,title AS name,route_status AS state";break;case "orders":table="redemption_order o JOIN app_user u ON u.user_id=o.user_id JOIN reward_product p ON p.product_id=o.product_id";col="o.redeemed_at";fields="o.redemption_id AS id,CONCAT(u.nickname,' / ',p.product_name) AS name,o.order_status AS state";break;case "checkins":table="route_checkin c JOIN `route` t ON t.route_id=c.route_id JOIN app_user u ON u.user_id=c.user_id";col="c.checked_in_at";fields="c.checkin_id AS id,CONCAT(u.nickname,' / ',t.title) AS name,c.route_id AS routeId";break;default:throw bad("统计指标无效");}
  String where=" FROM "+table+" WHERE "+col+">=? AND "+col+"<?";Object a=r[0].atStartOfDay(),b=r[1].plusDays(1).atStartOfDay();
  if(level.equals("records")){if(page<0||page>100000)throw bad("页码无效");return Map.of("rows",jdbc.queryForList("SELECT "+fields+","+col+" AS eventTime"+where+" ORDER BY "+col+" DESC,id DESC LIMIT 30 OFFSET ?",a,b,page*30),"total",jdbc.queryForObject("SELECT COUNT(*)"+where,Long.class,a,b));}
  String fmt=switch(level){case "year"->"%Y";case "month"->"%Y-%m";case "day"->"%Y-%m-%d";default->throw bad("统计层级无效");};
  return Map.of("rows",jdbc.queryForList("SELECT DATE_FORMAT("+col+",'"+fmt+"') AS period,COUNT(*) AS total"+where+" GROUP BY period ORDER BY period",a,b));
 }
}
