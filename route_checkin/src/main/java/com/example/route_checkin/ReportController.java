package com.example.route_checkin;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.time.LocalDate;
import java.awt.Color;
import java.awt.Font;
import java.awt.image.BufferedImage;
import javax.imageio.ImageIO;
import org.apache.poi.util.Units;
import java.util.List;
import java.util.Map;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.apache.poi.xwpf.usermodel.XWPFTable;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/admin/reports")
public class ReportController {
    private final ProjectService service;

    public ReportController(ProjectService service) {
        this.service = service;
    }

    @GetMapping("/rankings.docx")
    public ResponseEntity<byte[]> rankingsDocx() throws IOException {
        try (XWPFDocument document = new XWPFDocument();
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            document.createParagraph().createRun().setText("城市路线打卡统计报表");
            addTable(document, "路线收藏排行", service.rankings("routes"), "routeId", "title");
            addTable(document, "用户积分排行", service.rankings("users"), "userId", "nickname");
            addTable(document, "地图点位欢迎度排行", service.rankings("points"), "pointId", "pointName");
            document.write(out);
            return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=route-rankings.docx")
                .contentType(MediaType.parseMediaType(
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"))
                .body(out.toByteArray());
        }
    }

    @GetMapping("/statistics.docx")
    @SuppressWarnings("unchecked")
    public ResponseEntity<byte[]> statisticsDocx(@RequestParam(required = false) LocalDate from,
                                                @RequestParam(required = false) LocalDate to) throws Exception {
        Map<String, Object> stats = service.statistics(from, to);
        try (XWPFDocument document = new XWPFDocument(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            document.createParagraph().createRun().setText("路线打卡统计分析");
            document.createParagraph().createRun().setText("统计日期：" + stats.get("from") + " 至 " + stats.get("to") + "（包含结束日）");
            var summary = (Map<String, Object>) stats.get("summary");
            document.createParagraph().createRun().setText("新增用户 " + summary.get("users") + "；新增路线 " + summary.get("routes")
                + "；打卡 " + summary.get("checkins") + "；兑换订单 " + summary.get("orders") + "；未取消订单积分 " + summary.get("redeemedPoints"));
            document.createParagraph().createRun().setText("每日打卡趋势");
            var days = (List<Map<String, Object>>) stats.get("daily");
            var image = new BufferedImage(900, 300, BufferedImage.TYPE_INT_RGB);
            var g = image.createGraphics();
            g.setColor(Color.WHITE); g.fillRect(0, 0, 900, 300);
            g.setFont(new Font(Font.SANS_SERIF, Font.PLAIN, 14));
            double max = Math.max(1, days.stream().mapToDouble(d -> ((Number) d.get("checkins")).doubleValue()).max().orElse(1));
            g.setColor(Color.GRAY); g.drawLine(50, 250, 870, 250);
            g.drawString(String.valueOf((int) max), 15, 25); g.drawString("0", 25, 250);
            double step = 800.0 / Math.max(1, days.size());
            for (int i = 0; i < days.size(); i++) {
                int height = (int) (((Number) days.get(i).get("checkins")).doubleValue() / max * 220);
                g.setColor(new Color(35, 108, 80));
                g.fillRect(55 + (int) (i * step), 250 - height, Math.max(1, (int) step - 1), height);
            }
            g.setColor(Color.DARK_GRAY);
            g.drawString(stats.get("from").toString(), 50, 280); g.drawString(stats.get("to").toString(), 760, 280); g.dispose();
            try (var png = new ByteArrayOutputStream()) {
                ImageIO.write(image, "png", png);
                document.createParagraph().createRun().addPicture(new java.io.ByteArrayInputStream(png.toByteArray()),
                    org.apache.poi.xwpf.usermodel.Document.PICTURE_TYPE_PNG, "checkins.png", Units.toEMU(450), Units.toEMU(150));
            }
            statsTable(document, "每日明细", days, new String[]{"day", "users", "routes", "checkins", "orders"},
                new String[]{"日期", "新增用户", "新增路线", "打卡", "兑换订单"});
            statsTable(document, "热门点位", (List<Map<String,Object>>) stats.get("points"), new String[]{"name", "total"}, new String[]{"点位", "打卡次数"});
            statsTable(document, "路线打卡排行", (List<Map<String,Object>>) stats.get("routes"), new String[]{"name", "total"}, new String[]{"路线", "打卡次数"});
            statsTable(document, "兑换订单当前状态", (List<Map<String,Object>>) stats.get("orderStates"), new String[]{"name", "total"}, new String[]{"状态", "订单数"});
            document.createParagraph().createRun().setText("口径：事件按创建或发生日期统计；订单状态为当前状态。热门点位按打卡时的路线点位快照统计，不代表GPS实地到访。历史打卡记录不会因路线编辑而重置。");
            document.write(out);
            return ResponseEntity.ok().header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=statistics.docx")
                .contentType(MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.wordprocessingml.document")).body(out.toByteArray());
        }
    }

    private void statsTable(XWPFDocument document, String title, List<Map<String,Object>> rows, String[] keys, String[] headers) {
        document.createParagraph().createRun().setText(title);
        var table = document.createTable(1, keys.length);
        for (int i=0;i<headers.length;i++) table.getRow(0).getCell(i).setText(headers[i]);
        for (var row : rows) {
            var cells = table.createRow().getTableCells();
            for (int i=0;i<keys.length;i++) {
                String value = String.valueOf(row.get(keys[i]));
                if (keys[i].equals("name")) value = switch(value) { case "PENDING_PICKUP" -> "待领取"; case "FULFILLED" -> "已领取"; case "CANCELLED" -> "已取消"; default -> value; };
                cells.get(i).setText(value);
            }
        }
    }

    private void addTable(XWPFDocument document, String title, List<Map<String, Object>> rows,
                          String idKey, String nameKey) {
        document.createParagraph().createRun().setText(title);
        XWPFTable table = document.createTable();
        table.getRow(0).getCell(0).setText("编号");
        table.getRow(0).addNewTableCell().setText("名称");
        table.getRow(0).addNewTableCell().setText("统计值");
        for (Map<String, Object> row : rows) {
            var cells = table.createRow().getTableCells();
            cells.get(0).setText(String.valueOf(row.get(idKey)));
            cells.get(1).setText(String.valueOf(row.get(nameKey)));
            cells.get(2).setText(String.valueOf(row.get("score")));
        }
    }
}
