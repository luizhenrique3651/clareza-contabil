package br.com.mouraoclareza.accounting.domain;

import br.com.mouraoclareza.accounting.domain.AccountingDomainPolicy.ValidatedAccountInput;
import br.com.mouraoclareza.accounting.domain.AccountingDomainPolicy.ValidatedJournalEntryInput;
import br.com.mouraoclareza.accounting.domain.AccountingDomainPolicy.ValidatedReversalInput;
import br.com.mouraoclareza.accounting.domain.AccountingModels.CreateAccountingAccountRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.CreateJournalEntryLineRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.CreateJournalEntryRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.ReopenAccountingPeriodRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.ReverseJournalEntryRequest;
import br.com.mouraoclareza.shared.exception.DomainValidationException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class AccountingDomainPolicyTest {

    private static final Clock FIXED_MANAUS_CLOCK = Clock.fixed(
            Instant.parse("2026-06-15T15:00:00Z"),
            ZoneId.of("America/Manaus")
    );

    @Test
    @DisplayName("Deve validar conta contábil válida e rejeitar dreGroup em conta patrimonial")
    void shouldValidateAccountAndRejectDreGroupOnBalanceSheetAccount() {
        ValidatedAccountInput valid = AccountingDomainPolicy.validateCreateAccount(
                new CreateAccountingAccountRequest(
                        null,
                        "3.1.01.001",
                        "Receita de Serviços",
                        "REVENUE",
                        "CREDIT",
                        "GROSS_REVENUE",
                        true
                )
        );
        assertEquals("3.1.01.001", valid.code());
        assertEquals("GROSS_REVENUE", valid.dreGroup());

        DomainValidationException ex = assertThrows(DomainValidationException.class, () ->
                AccountingDomainPolicy.validateCreateAccount(
                        new CreateAccountingAccountRequest(
                                null,
                                "1.1.01.001",
                                "Caixa Geral",
                                "ASSET",
                                "DEBIT",
                                "GROSS_REVENUE",
                                true
                        )
                )
        );
        assertTrue(ex.getErrors().stream().anyMatch(e -> "DRE_GROUP_ONLY_FOR_PL".equals(e.code())));
    }

    @Test
    @DisplayName("Deve validar partidas dobradas balanceadas e rejeitar desbalanceamento, valor negativo ou sourceType REVERSAL")
    void shouldValidateBalancedJournalEntryAndRejectInvalidOnes() {
        UUID acc1 = UUID.randomUUID();
        UUID acc2 = UUID.randomUUID();

        ValidatedJournalEntryInput valid = AccountingDomainPolicy.validateCreateJournalEntry(
                new CreateJournalEntryRequest(
                        null,
                        null,
                        LocalDate.of(2026, 6, 15),
                        "Venda de serviços à vista",
                        null,
                        null,
                        true,
                        List.of(
                                new CreateJournalEntryLineRequest(acc1, null, "Entrada em caixa", "1500.0000", "0.0000"),
                                new CreateJournalEntryLineRequest(acc2, null, "Receita bruta", "0.0000", "1500.0000")
                        )
                )
        );
        assertEquals("MANUAL", valid.sourceType());
        assertEquals("1500.0000", valid.totalAmount().toCanonicalString());
        assertTrue(valid.postImmediately());

        DomainValidationException unbalanced = assertThrows(DomainValidationException.class, () ->
                AccountingDomainPolicy.validateCreateJournalEntry(
                        new CreateJournalEntryRequest(
                                null, null, LocalDate.of(2026, 6, 15), "Lançamento desbalanceado",
                                "MANUAL", null, true,
                                List.of(
                                        new CreateJournalEntryLineRequest(acc1, null, null, "100.0000", "0.0000"),
                                        new CreateJournalEntryLineRequest(acc2, null, null, "0.0000", "99.0000")
                                )
                        )
                )
        );
        assertTrue(unbalanced.getErrors().stream().anyMatch(e -> "UNBALANCED_JOURNAL_ENTRY".equals(e.code())));

        DomainValidationException reserved = assertThrows(DomainValidationException.class, () ->
                AccountingDomainPolicy.validateCreateJournalEntry(
                        new CreateJournalEntryRequest(
                                null, null, LocalDate.of(2026, 6, 15), "Tentativa de estorno direto",
                                "REVERSAL", null, true,
                                List.of(
                                        new CreateJournalEntryLineRequest(acc1, null, null, "100.0000", "0.0000"),
                                        new CreateJournalEntryLineRequest(acc2, null, null, "0.0000", "100.0000")
                                )
                        )
                )
        );
        assertTrue(reserved.getErrors().stream().anyMatch(e -> "RESERVED_SOURCE_TYPE".equals(e.code())));
    }

    @Test
    @DisplayName("Deve validar estorno com fallback America/Manaus e motivo de reabertura >= 10 caracteres")
    void shouldValidateReversalAndPeriodReopenReason() {
        ValidatedReversalInput rev = AccountingDomainPolicy.validateReversal(
                new ReverseJournalEntryRequest("Erro de classificação contábil", null, null),
                FIXED_MANAUS_CLOCK
        );
        assertEquals(LocalDate.of(2026, 6, 15), rev.reversalDate());

        assertThrows(DomainValidationException.class, () ->
                AccountingDomainPolicy.validateReopenReason(new ReopenAccountingPeriodRequest("Curto"))
        );
        assertEquals(
                "Ajuste fiscal obrigatório após fechamento",
                AccountingDomainPolicy.validateReopenReason(
                        new ReopenAccountingPeriodRequest("  Ajuste fiscal obrigatório após fechamento  ")
                )
        );
    }
}
