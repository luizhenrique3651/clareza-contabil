package br.com.mouraoclareza.shared.observability;

import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

import java.util.Set;

/**
 * Registro centralizado de métricas Micrometer de baixa cardinalidade (CLZ-023 / ADR-008 §2.2).
 * Proibe UUIDs ou chaves dinâmicas como valores de tag Prometheus.
 */
@Component
public class ClarezaMetrics {

    public static final Set<String> ALLOWED_IDEMPOTENCY_OPERATIONS = Set.of(
            "financial.party.create",
            "financial.category.create",
            "financial.cost_center.create",
            "financial.account.create",
            "financial.record.create",
            "financial.record.settle",
            "financial.record.settlement.reverse",
            "financial.record.reverse",
            "financial.record.cancel",
            "bank.account.create",
            "bank.statement.import",
            "reconciliation.match",
            "reconciliation.undo",
            "accounting.account.create",
            "accounting.entry.create",
            "accounting.entry.post",
            "accounting.entry.reverse",
            "accounting.period.close",
            "accounting.period.reopen",
            "accounting.posting_settings.upsert",
            "iam.company.create",
            "iam.company.update",
            "iam.branch.create",
            "iam.branch.update",
            "iam.user.create",
            "iam.user.update",
            "iam.user.reset_password",
            "iam.membership.create",
            "iam.membership.update",
            "iam.session.revoke",
            "iam.me.password.change",
            "iam.me.session.revoke"
    );

    private final MeterRegistry meterRegistry;

    public ClarezaMetrics(ObjectProvider<MeterRegistry> meterRegistryProvider) {
        this.meterRegistry = meterRegistryProvider != null ? meterRegistryProvider.getIfAvailable() : null;
    }

    public static String normalizeOperationTag(String operation) {
        if (operation == null || operation.isBlank()) {
            return "other";
        }
        String base = operation.trim();
        int colonIdx = base.indexOf(':');
        if (colonIdx >= 0) {
            base = base.substring(0, colonIdx);
        }
        return ALLOWED_IDEMPOTENCY_OPERATIONS.contains(base) ? base : "other";
    }

    public void recordIdempotency(String operation, String outcome) {
        if (meterRegistry == null) {
            return;
        }
        meterRegistry.counter(
                "clareza.idempotency.requests.total",
                "operation", normalizeOperationTag(operation),
                "outcome", outcome
        ).increment();
    }

    public void recordFinancialSettlement(String recordType, String action) {
        if (meterRegistry == null) {
            return;
        }
        meterRegistry.counter(
                "clareza.financial.settlements.total",
                "record_type", recordType,
                "action", action
        ).increment();
    }

    public void recordReconciliationMatch(String action) {
        if (meterRegistry == null) {
            return;
        }
        meterRegistry.counter(
                "clareza.reconciliation.matches.total",
                "action", action
        ).increment();
    }

    public void recordAccountingEntry(String status, String source) {
        if (meterRegistry == null) {
            return;
        }
        meterRegistry.counter(
                "clareza.accounting.entries.total",
                "status", status,
                "source", source
        ).increment();
    }

    public void recordRateLimitRejected(String scope) {
        if (meterRegistry == null) {
            return;
        }
        meterRegistry.counter(
                "clareza.security.rate_limit.rejected.total",
                "scope", scope
        ).increment();
    }

    public void recordAuthFailure(String reason) {
        if (meterRegistry == null) {
            return;
        }
        meterRegistry.counter(
                "clareza.security.auth.failures.total",
                "reason", reason
        ).increment();
    }
}
