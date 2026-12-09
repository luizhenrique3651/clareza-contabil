package br.com.mouraoclareza.shared.observability;

import org.springframework.boot.actuate.health.Health;
import org.springframework.boot.actuate.health.HealthIndicator;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Health indicator profundo para /actuator/health/readiness (CLZ-023 / ADR-008 §2.3):
 * Verifica em transação readOnly com timeout curto (2000ms) que a role clarity_app está ativa
 * com rolbypassrls = false, além de cachear (TTL 60s) a ausência de migrations Flyway falhas.
 */
@Component("postgresqlRls")
public class PostgreSqlRlsReadinessHealthIndicator implements HealthIndicator {

    private static final long FLYWAY_CHECK_TTL_SECONDS = 60L;

    private final JdbcTemplate jdbcTemplate;
    private final TransactionTemplate readOnlyTxTemplate;
    private final AtomicReference<CachedFlywayCheck> cachedFlywayCheck = new AtomicReference<>();

    public PostgreSqlRlsReadinessHealthIndicator(
            JdbcTemplate jdbcTemplate,
            PlatformTransactionManager transactionManager
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.readOnlyTxTemplate = new TransactionTemplate(transactionManager);
        this.readOnlyTxTemplate.setReadOnly(true);
        this.readOnlyTxTemplate.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    @Override
    public Health health() {
        try {
            Boolean ok = readOnlyTxTemplate.execute(status -> {
                jdbcTemplate.execute("SET LOCAL statement_timeout = '2000ms'");
                if (!isFlywayHealthyWithCache()) {
                    return false;
                }
                jdbcTemplate.execute("SET LOCAL ROLE clarity_app");
                return Boolean.TRUE.equals(jdbcTemplate.queryForObject(
                        """
                        SELECT (1 = 1)
                           AND current_user = 'clarity_app'
                           AND EXISTS (
                               SELECT 1
                                 FROM pg_roles
                                WHERE rolname = 'clarity_app'
                                  AND rolbypassrls = false
                           )
                        """,
                        Boolean.class
                ));
            });
            return Boolean.TRUE.equals(ok) ? Health.up().build() : Health.down().build();
        } catch (Exception ex) {
            return Health.down().build();
        }
    }

    private boolean isFlywayHealthyWithCache() {
        Instant now = Instant.now();
        CachedFlywayCheck cached = cachedFlywayCheck.get();
        if (cached != null && cached.checkedAt().plusSeconds(FLYWAY_CHECK_TTL_SECONDS).isAfter(now)) {
            return cached.healthy();
        }
        Integer failedCount = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM flyway_schema_history WHERE success = false",
                Integer.class
        );
        boolean healthy = failedCount != null && failedCount == 0;
        if (healthy) {
            cachedFlywayCheck.set(new CachedFlywayCheck(now, true));
        } else {
            cachedFlywayCheck.set(null);
        }
        return healthy;
    }

    private record CachedFlywayCheck(Instant checkedAt, boolean healthy) {}
}
