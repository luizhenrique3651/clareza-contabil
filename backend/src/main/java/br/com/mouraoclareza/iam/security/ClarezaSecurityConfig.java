package br.com.mouraoclareza.iam.security;

import br.com.mouraoclareza.shared.observability.ClarezaMetrics;
import br.com.mouraoclareza.shared.observability.RequestCorrelationFilter;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.annotation.web.configurers.HeadersConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter.ReferrerPolicy;
import org.springframework.security.web.header.writers.StaticHeadersWriter;
import org.springframework.security.web.util.matcher.AntPathRequestMatcher;
import org.springframework.security.web.util.matcher.AnyRequestMatcher;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import org.springframework.web.filter.CorsFilter;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Configuração Spring Security 6 stateless (CLZ-023 / CLZ-024 / ADR-008):
 * - Correlação externa (RequestCorrelationFilter) -> CORS -> Rate Limit pré-auth IP
 *   -> ClarezaAuthenticationFilter -> Rate Limit pós-auth tenant/user
 * - Cabeçalhos HTTP de hardening (CSP, HSTS, X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Permissions-Policy, Cache-Control)
 * - Actuator seguro (/actuator/health/liveness|readiness|info públicos; /metrics/** e /prometheus exigem audit.read).
 */
@Configuration
@EnableWebSecurity
public class ClarezaSecurityConfig {

    private static final AntPathRequestMatcher API_V1_MATCHER = new AntPathRequestMatcher("/api/v1/**");
    private static final StaticHeadersWriter NO_STORE_WRITER = new StaticHeadersWriter("Cache-Control", "no-store");

    private final ClarezaAuthenticationFilter clarezaAuthenticationFilter;
    private final ObjectMapper objectMapper;
    private final ClarezaMetrics metrics;
    private final Clock clock;

    private final boolean hstsEnabled;
    private final List<String> corsAllowedOrigins;
    private final List<String> corsAllowedMethods;
    private final List<String> corsAllowedHeaders;
    private final List<String> corsExposedHeaders;
    private final boolean corsAllowCredentials;
    private final long corsMaxAge;

    private final boolean rateLimitEnabled;
    private final int rateLimitMaxEntries;
    private final int preAuthPerMinute;
    private final int preAuthBurst;
    private final int mutationPerMinute;
    private final int mutationBurst;
    private final int importPerMinute;
    private final int readPerMinute;
    private final int readBurst;

    public ClarezaSecurityConfig(
            ClarezaAuthenticationFilter clarezaAuthenticationFilter,
            ObjectMapper objectMapper,
            ClarezaMetrics metrics,
            Clock clock,
            @Value("${clareza.security.headers.hsts-enabled:false}") boolean hstsEnabled,
            @Value("${clareza.security.cors.allowed-origins:http://localhost:5173}") List<String> corsAllowedOrigins,
            @Value("${clareza.security.cors.allowed-methods:GET,POST,PUT,PATCH,DELETE,OPTIONS}") List<String> corsAllowedMethods,
            @Value("${clareza.security.cors.allowed-headers:Authorization,Content-Type,Accept,X-Request-Id,X-Clareza-Tenant-Id,X-Clareza-Company-Id,X-Clareza-Branch-Id,Idempotency-Key}") List<String> corsAllowedHeaders,
            @Value("${clareza.security.cors.exposed-headers:X-Request-Id,Idempotency-Replayed,Retry-After}") List<String> corsExposedHeaders,
            @Value("${clareza.security.cors.allow-credentials:true}") boolean corsAllowCredentials,
            @Value("${clareza.security.cors.max-age:3600}") long corsMaxAge,
            @Value("${clareza.security.rate-limit.enabled:true}") boolean rateLimitEnabled,
            @Value("${clareza.security.rate-limit.max-entries:10000}") int rateLimitMaxEntries,
            @Value("${clareza.security.rate-limit.pre-auth-per-minute:120}") int preAuthPerMinute,
            @Value("${clareza.security.rate-limit.pre-auth-burst:40}") int preAuthBurst,
            @Value("${clareza.security.rate-limit.mutation-per-minute:60}") int mutationPerMinute,
            @Value("${clareza.security.rate-limit.mutation-burst:20}") int mutationBurst,
            @Value("${clareza.security.rate-limit.import-per-minute:15}") int importPerMinute,
            @Value("${clareza.security.rate-limit.read-per-minute:300}") int readPerMinute,
            @Value("${clareza.security.rate-limit.read-burst:60}") int readBurst
    ) {
        this.clarezaAuthenticationFilter = clarezaAuthenticationFilter;
        this.objectMapper = objectMapper;
        this.metrics = metrics;
        this.clock = clock;
        this.hstsEnabled = hstsEnabled;
        this.corsAllowedOrigins = corsAllowedOrigins;
        this.corsAllowedMethods = corsAllowedMethods;
        this.corsAllowedHeaders = corsAllowedHeaders;
        this.corsExposedHeaders = corsExposedHeaders;
        this.corsAllowCredentials = corsAllowCredentials;
        this.corsMaxAge = corsMaxAge;
        this.rateLimitEnabled = rateLimitEnabled;
        this.rateLimitMaxEntries = rateLimitMaxEntries;
        this.preAuthPerMinute = preAuthPerMinute;
        this.preAuthBurst = preAuthBurst;
        this.mutationPerMinute = mutationPerMinute;
        this.mutationBurst = mutationBurst;
        this.importPerMinute = importPerMinute;
        this.readPerMinute = readPerMinute;
        this.readBurst = readBurst;
    }

    @Bean
    public FilterRegistrationBean<ClarezaAuthenticationFilter> clarezaAuthFilterRegistration(
            ClarezaAuthenticationFilter filter
    ) {
        FilterRegistrationBean<ClarezaAuthenticationFilter> registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

    @Bean
    public CorsConfigurationSource corsConfigurationSource() {
        CorsConfiguration config = new CorsConfiguration();
        config.setAllowedOrigins(corsAllowedOrigins.stream().map(String::trim).filter(s -> !s.isEmpty()).toList());
        config.setAllowedMethods(corsAllowedMethods.stream().map(String::trim).filter(s -> !s.isEmpty()).toList());
        config.setAllowedHeaders(corsAllowedHeaders.stream().map(String::trim).filter(s -> !s.isEmpty()).toList());
        config.setExposedHeaders(corsExposedHeaders.stream().map(String::trim).filter(s -> !s.isEmpty()).toList());
        config.setAllowCredentials(corsAllowCredentials);
        config.setMaxAge(corsMaxAge);

        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", config);
        return source;
    }

    @Bean
    public SecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {
        RateLimitStore preAuthStore = new RateLimitStore(rateLimitMaxEntries, clock);
        RateLimitStore postAuthStore = new RateLimitStore(rateLimitMaxEntries, clock);
        RequestCorrelationFilter requestCorrelationFilter = new RequestCorrelationFilter();
        PreAuthIpRateLimitFilter preAuthRateLimitFilter = new PreAuthIpRateLimitFilter(
                rateLimitEnabled, preAuthPerMinute, preAuthBurst, preAuthStore, objectMapper, metrics
        );
        AuthenticatedTenantRateLimitFilter postAuthRateLimitFilter = new AuthenticatedTenantRateLimitFilter(
                rateLimitEnabled, mutationPerMinute, mutationBurst, importPerMinute,
                readPerMinute, readBurst, postAuthStore, objectMapper, metrics
        );

        http
                .csrf(AbstractHttpConfigurer::disable)
                .cors(Customizer.withDefaults())
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .headers(headers -> {
                    headers.contentTypeOptions(Customizer.withDefaults());
                    headers.frameOptions(HeadersConfigurer.FrameOptionsConfig::deny);
                    headers.referrerPolicy(ref -> ref.policy(ReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN));
                    headers.permissionsPolicy(perm -> perm.policy("camera=(), microphone=(), geolocation=(), payment=()"));
                    headers.contentSecurityPolicy(csp -> csp.policyDirectives(
                            "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
                    ));
                    if (hstsEnabled) {
                        headers.httpStrictTransportSecurity(hsts -> hsts
                                .requestMatcher(AnyRequestMatcher.INSTANCE)
                                .includeSubDomains(true)
                                .maxAgeInSeconds(31_536_000L)
                        );
                    } else {
                        headers.httpStrictTransportSecurity(HeadersConfigurer.HstsConfig::disable);
                    }
                    headers.cacheControl(HeadersConfigurer.CacheControlConfig::disable);
                    headers.addHeaderWriter((request, response) -> {
                        if (API_V1_MATCHER.matches(request)) {
                            NO_STORE_WRITER.writeHeaders(request, response);
                        }
                    });
                })
                .exceptionHandling(ex -> ex
                        .authenticationEntryPoint((request, response, authException) -> {
                            if (metrics != null) {
                                metrics.recordAuthFailure("unauthenticated");
                            }
                            writeSecurityProblem(
                                    request,
                                    response,
                                    HttpServletResponse.SC_UNAUTHORIZED,
                                    "https://clareza.example/problems/authentication-required",
                                    "Unauthorized",
                                    "AUTHENTICATION_REQUIRED",
                                    "Autenticação obrigatória para acessar este recurso."
                            );
                        })
                        .accessDeniedHandler((request, response, accessDeniedException) -> {
                            if (metrics != null) {
                                metrics.recordAuthFailure("forbidden");
                            }
                            writeSecurityProblem(
                                    request,
                                    response,
                                    HttpServletResponse.SC_FORBIDDEN,
                                    "https://clareza.example/problems/forbidden",
                                    "Forbidden",
                                    "FORBIDDEN",
                                    "Permissão insuficiente para acessar este recurso."
                            );
                        })
                )
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers(
                                "/actuator/health",
                                "/actuator/health/liveness",
                                "/actuator/health/readiness",
                                "/actuator/info"
                        ).permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/v1/auth/login").permitAll()
                        .requestMatchers("/actuator/metrics/**", "/actuator/prometheus").hasAuthority("audit.read")
                        .anyRequest().authenticated()
                )
                .addFilterBefore(requestCorrelationFilter, CorsFilter.class)
                .addFilterBefore(preAuthRateLimitFilter, UsernamePasswordAuthenticationFilter.class)
                .addFilterBefore(clarezaAuthenticationFilter, UsernamePasswordAuthenticationFilter.class)
                .addFilterAfter(postAuthRateLimitFilter, ClarezaAuthenticationFilter.class);

        return http.build();
    }

    private void writeSecurityProblem(
            HttpServletRequest request,
            HttpServletResponse response,
            int status,
            String type,
            String title,
            String code,
            String detail
    ) throws IOException {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("type", type);
        body.put("title", title);
        body.put("status", status);
        body.put("detail", detail);
        body.put("instance", request.getRequestURI());
        body.put("code", code);
        body.put("requestId", RequestCorrelationFilter.resolveSanitizedRequestId(request));

        response.setStatus(status);
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        objectMapper.writeValue(response.getWriter(), body);
    }
}
