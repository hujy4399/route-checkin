package com.example.route_checkin;

import java.util.List;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.authentication.configuration.AuthenticationConfiguration;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.security.web.csrf.CsrfTokenRepository;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import org.springframework.security.web.csrf.CsrfTokenRequestAttributeHandler;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.web.filter.OncePerRequestFilter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;

@Configuration
public class SecurityConfig {
    @Bean
    SecurityFilterChain securityFilterChain(HttpSecurity http, SecurityContextRepository contexts,
                                            CsrfTokenRepository csrfTokens, UserDetailsService users, JdbcTemplate jdbc) throws Exception {
        http.csrf(csrf -> csrf.csrfTokenRepository(csrfTokens).csrfTokenRequestHandler(new CsrfTokenRequestAttributeHandler()))
            .securityContext(context -> context.securityContextRepository(contexts))
            .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.IF_REQUIRED))
            .authorizeHttpRequests(auth -> auth
                .requestMatchers("/", "/index.html", "/styles.css", "/app.js",
                    "/assets/home/**",
                    "/vendor/leaflet/**", "/maps.js", "/favicon.svg", "/hello", "/error",
                    "/_AMapService/**").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/auth/register", "/api/auth/login").permitAll()
                .requestMatchers(HttpMethod.GET, "/api/auth/csrf").permitAll()
                .requestMatchers(HttpMethod.GET, "/api/routes", "/api/route-page", "/api/routes/*",
                    "/api/routes/*/preview-map",
                    "/media/*", "/api/products", "/api/map/config", "/api/pois/**",
                    "/api/keywords", "/api/rankings/**").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/keywords").hasRole("ADMIN")
                .requestMatchers("/api/admin/**").hasRole("ADMIN")
                .anyRequest().authenticated())
            .exceptionHandling(ex -> ex.authenticationEntryPoint((req, res, error) -> jsonError(res, 401, "请登录，或登录已过期"))
                .accessDeniedHandler((req, res, error) -> jsonError(res, 403,
                    error instanceof org.springframework.security.web.csrf.CsrfException ? "页面验证已过期，请刷新后重试" : "当前账号没有操作权限")))
            .logout(logout -> logout.logoutUrl("/api/auth/logout").deleteCookies("JSESSIONID")
                .logoutSuccessHandler((req, res, auth) -> res.setStatus(204)))
            .addFilterBefore(new AccountSessionFilter(users), AuthorizationFilter.class)
            .addFilterBefore(new AuditFilter(jdbc), AuthorizationFilter.class);
        return http.build();
    }

    @Bean
    SecurityContextRepository securityContextRepository() { return new HttpSessionSecurityContextRepository(); }

    @Bean
    CsrfTokenRepository csrfTokenRepository() { return CookieCsrfTokenRepository.withHttpOnlyFalse(); }

    @Bean
    AuthenticationManager authenticationManager(AuthenticationConfiguration configuration) throws Exception {
        return configuration.getAuthenticationManager();
    }

    private static void jsonError(HttpServletResponse response, int status, String detail) throws IOException {
        response.setStatus(status); response.setContentType("application/json;charset=UTF-8");
        response.getWriter().write("{\"detail\":\"" + detail + "\"}");
    }

    private static final class AccountSessionFilter extends OncePerRequestFilter {
        private final UserDetailsService users;
        AccountSessionFilter(UserDetailsService users) { this.users = users; }
        @Override
        protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
                throws ServletException, IOException {
            var auth = SecurityContextHolder.getContext().getAuthentication();
            if (auth != null && auth.isAuthenticated() && !(auth instanceof org.springframework.security.authentication.AnonymousAuthenticationToken)) {
                try {
                    var user = users.loadUserByUsername(auth.getName());
                    if (!user.isEnabled() || !user.isAccountNonLocked() || !user.isAccountNonExpired() || !user.isCredentialsNonExpired())
                        throw new UsernameNotFoundException("account disabled");
                    SecurityContextHolder.getContext().setAuthentication(UsernamePasswordAuthenticationToken.authenticated(user, null, user.getAuthorities()));
                } catch (UsernameNotFoundException ex) {
                    SecurityContextHolder.clearContext();
                    var session = request.getSession(false); if (session != null) session.invalidate();
                    jsonError(response, 401, "账号状态已改变，请重新登录"); return;
                }
            }
            chain.doFilter(request, response);
        }
    }

    @Bean
    PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }

    @Bean
    UserDetailsService userDetailsService(JdbcTemplate jdbc) {
        return username -> {
            List<java.util.Map<String, Object>> users = jdbc.queryForList(
                "SELECT user_id, username, password_hash, account_status FROM app_user WHERE username = ?",
                username);
            if (users.isEmpty()) throw new UsernameNotFoundException(username);
            var row = users.get(0);
            long userId = ((Number) row.get("user_id")).longValue();
            List<String> roles = jdbc.queryForList(
                "SELECT r.role_code FROM user_role ur JOIN app_role r ON r.role_id = ur.role_id WHERE ur.user_id = ?",
                String.class, userId);
            return User.withUsername(username)
                .password((String) row.get("password_hash"))
                .authorities(roles.stream().map(role -> "ROLE_" + role).toArray(String[]::new))
                .disabled(!"ACTIVE".equals(row.get("account_status")))
                .build();
        };
    }
}
