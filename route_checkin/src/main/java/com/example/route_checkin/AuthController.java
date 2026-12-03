package com.example.route_checkin;

import java.util.Map;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.security.web.csrf.CsrfTokenRepository;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/auth")
public class AuthController {
    private final AuthenticationManager manager;
    private final SecurityContextRepository contexts;
    private final CsrfTokenRepository tokens;
    private final ProjectService service;
    public AuthController(AuthenticationManager manager, SecurityContextRepository contexts,
                          CsrfTokenRepository tokens, ProjectService service) {
        this.manager=manager; this.contexts=contexts; this.tokens=tokens; this.service=service;
    }
    public record LoginRequest(String username, String password) {}

    @GetMapping("/csrf")
    public Map<String,String> csrf(CsrfToken token) {
        return Map.of("token",token.getToken(),"headerName",token.getHeaderName());
    }

    @PostMapping("/login")
    public Map<String,Object> login(@RequestBody LoginRequest login, HttpServletRequest request, HttpServletResponse response) {
        if (login.username()==null || login.username().isBlank() || login.username().length()>50
                || login.password()==null || login.password().isEmpty() || login.password().length()>200)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请填写有效用户名和密码");
        try {
            var auth=manager.authenticate(UsernamePasswordAuthenticationToken.unauthenticated(login.username().trim(),login.password()));
            if(request.getSession(false)!=null) request.changeSessionId();
            var context=SecurityContextHolder.createEmptyContext(); context.setAuthentication(auth);
            SecurityContextHolder.setContext(context); contexts.saveContext(context,request,response);
            tokens.saveToken(null,request,response);
            return service.me(auth.getName());
        } catch(AuthenticationException ex) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED,"用户名、密码不正确，或账号尚未审核通过");
        }
    }
}
