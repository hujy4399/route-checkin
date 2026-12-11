package com.example.route_checkin;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import org.springframework.stereotype.Component;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.filter.OncePerRequestFilter;

public class AuditFilter extends OncePerRequestFilter {
 private final JdbcTemplate jdbc;
 public AuditFilter(JdbcTemplate jdbc) { this.jdbc=jdbc; }
 @Override protected void doFilterInternal(HttpServletRequest req,HttpServletResponse res,FilterChain chain) throws ServletException,IOException {
  var auth=org.springframework.security.core.context.SecurityContextHolder.getContext().getAuthentication();
  String user=auth==null?"anonymous":auth.getName();
  try { chain.doFilter(req,res); }
  finally {
   if(req.getRequestURI().startsWith("/api/") && !req.getRequestURI().startsWith("/api/admin/audit")) {
    var current=org.springframework.security.core.context.SecurityContextHolder.getContext().getAuthentication();
    if(current!=null) user=current.getName();
    try { jdbc.update("INSERT INTO audit_log(username,method,request_path,response_status) VALUES(?,?,?,?)",user,req.getMethod(),req.getRequestURI().substring(0,Math.min(255,req.getRequestURI().length())),res.getStatus()); }
    catch(Exception ex) { logger.error("Audit log persistence failed",ex); }
   }
  }
 }
}
