package br.com.mouraoclareza.accounting.domain;

import br.com.mouraoclareza.accounting.domain.AccountingModels.CreateAccountingAccountRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.CreateJournalEntryLineRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.CreateJournalEntryRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.ReopenAccountingPeriodRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.ReverseJournalEntryRequest;
import br.com.mouraoclareza.shared.domain.Money;
import br.com.mouraoclareza.shared.exception.DomainValidationException;
import br.com.mouraoclareza.shared.exception.ValidationErrorItem;

import java.time.Clock;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Políticas puras de domínio contábil (ADR-001, ADR-004, ADR-005):
 * Plano de Contas, Partidas Dobradas e Períodos Contábeis.
 */
public final class AccountingDomainPolicy {

    public static final Set<String> VALID_ACCOUNT_TYPES = Set.of(
            "ASSET", "LIABILITY", "EQUITY", "REVENUE", "COST", "EXPENSE"
    );
    public static final Set<String> VALID_NORMAL_SIDES = Set.of("DEBIT", "CREDIT");
    public static final Set<String> VALID_DRE_GROUPS = Set.of(
            "GROSS_REVENUE",
            "REVENUE_DEDUCTIONS",
            "COGS",
            "OPERATING_EXPENSES",
            "FINANCIAL_REVENUE",
            "FINANCIAL_EXPENSE",
            "INCOME_TAX"
    );
    public static final Set<String> PL_ACCOUNT_TYPES = Set.of("REVENUE", "COST", "EXPENSE");
    public static final Set<String> VALID_ENTRY_STATUSES = Set.of("DRAFT", "POSTED", "REVERSED");
    public static final Set<String> VALID_PERIOD_STATUSES = Set.of("OPEN", "CLOSED", "REOPENED");

    private static final Pattern ACCOUNT_CODE_PATTERN = Pattern.compile("^[A-Z0-9][A-Z0-9._-]{0,59}$");

    private AccountingDomainPolicy() {
    }

    public record ValidatedAccountInput(
            UUID parentId,
            String code,
            String name,
            String accountType,
            String normalSide,
            String dreGroup,
            boolean isPosting
    ) {
    }

    public record ValidatedJournalLineInput(
            int lineNumber,
            UUID accountId,
            UUID costCenterId,
            String description,
            Money debit,
            Money credit
    ) {
    }

    public record ValidatedJournalEntryInput(
            UUID branchId,
            String entryNumber,
            LocalDate entryDate,
            String description,
            String sourceType,
            UUID sourceId,
            boolean postImmediately,
            List<ValidatedJournalLineInput> lines,
            Money totalAmount
    ) {
    }

    public record ValidatedReversalInput(
            String reason,
            LocalDate reversalDate,
            String entryNumber
    ) {
    }

    public static ValidatedAccountInput validateCreateAccount(CreateAccountingAccountRequest request) {
        if (request == null) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem("body", "REQUIRED_BODY", "Corpo da requisição é obrigatório.")
            ));
        }
        List<ValidationErrorItem> errors = new ArrayList<>();

        String code = request.code() != null ? request.code().trim().toUpperCase(Locale.ROOT) : "";
        if (!ACCOUNT_CODE_PATTERN.matcher(code).matches()) {
            errors.add(new ValidationErrorItem(
                    "code",
                    "INVALID_ACCOUNT_CODE",
                    "Código da conta deve iniciar com caractere alfanumérico e ter até 60 caracteres [A-Z0-9._-]."
            ));
        }

        String name = request.name() != null ? request.name().trim() : "";
        if (name.length() < 2 || name.length() > 180) {
            errors.add(new ValidationErrorItem(
                    "name",
                    "INVALID_ACCOUNT_NAME",
                    "Nome da conta deve ter entre 2 e 180 caracteres."
            ));
        }

        String accountType = request.accountType() != null
                ? request.accountType().trim().toUpperCase(Locale.ROOT)
                : "";
        if (!VALID_ACCOUNT_TYPES.contains(accountType)) {
            errors.add(new ValidationErrorItem(
                    "accountType",
                    "INVALID_ACCOUNT_TYPE",
                    "Tipo de conta inválido. Use ASSET, LIABILITY, EQUITY, REVENUE, COST ou EXPENSE."
            ));
        }

        String normalSide = request.normalSide() != null
                ? request.normalSide().trim().toUpperCase(Locale.ROOT)
                : "";
        if (!VALID_NORMAL_SIDES.contains(normalSide)) {
            errors.add(new ValidationErrorItem(
                    "normalSide",
                    "INVALID_NORMAL_SIDE",
                    "Natureza da conta inválida. Use DEBIT ou CREDIT."
            ));
        }

        String dreGroup = null;
        if (request.dreGroup() != null && !request.dreGroup().isBlank()) {
            dreGroup = request.dreGroup().trim().toUpperCase(Locale.ROOT);
            if (!VALID_DRE_GROUPS.contains(dreGroup)) {
                errors.add(new ValidationErrorItem(
                        "dreGroup",
                        "INVALID_DRE_GROUP",
                        "Grupo da DRE inválido."
                ));
            } else if (!accountType.isEmpty() && !PL_ACCOUNT_TYPES.contains(accountType)) {
                errors.add(new ValidationErrorItem(
                        "dreGroup",
                        "DRE_GROUP_ONLY_FOR_PL",
                        "Grupo da DRE é permitido apenas para contas REVENUE, COST ou EXPENSE."
                ));
            }
        }

        if (request.isPosting() == null) {
            errors.add(new ValidationErrorItem(
                    "isPosting",
                    "REQUIRED_IS_POSTING",
                    "Informe se a conta é analítica (isPosting)."
            ));
        }

        if (!errors.isEmpty()) {
            throw new DomainValidationException(errors);
        }

        return new ValidatedAccountInput(
                request.parentId(),
                code,
                name,
                accountType,
                normalSide,
                dreGroup,
                request.isPosting()
        );
    }

    public static ValidatedJournalEntryInput validateCreateJournalEntry(CreateJournalEntryRequest request) {
        if (request == null) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem("body", "REQUIRED_BODY", "Corpo da requisição é obrigatório.")
            ));
        }
        List<ValidationErrorItem> errors = new ArrayList<>();

        if (request.entryDate() == null) {
            errors.add(new ValidationErrorItem("entryDate", "REQUIRED_ENTRY_DATE", "A data do lançamento é obrigatória."));
        }

        String description = request.description() != null ? request.description().trim() : "";
        if (description.length() < 3 || description.length() > 500) {
            errors.add(new ValidationErrorItem(
                    "description",
                    "INVALID_ENTRY_DESCRIPTION",
                    "A descrição do lançamento deve ter entre 3 e 500 caracteres."
            ));
        }

        String entryNumber = null;
        if (request.entryNumber() != null && !request.entryNumber().isBlank()) {
            entryNumber = request.entryNumber().trim();
            if (entryNumber.length() > 60) {
                errors.add(new ValidationErrorItem(
                        "entryNumber",
                        "INVALID_ENTRY_NUMBER",
                        "Número do lançamento deve ter no máximo 60 caracteres."
                ));
            }
        }

        String sourceType = "MANUAL";
        if (request.sourceType() != null && !request.sourceType().isBlank()) {
            sourceType = request.sourceType().trim().toUpperCase(Locale.ROOT);
            if ("REVERSAL".equals(sourceType)) {
                errors.add(new ValidationErrorItem(
                        "sourceType",
                        "RESERVED_SOURCE_TYPE",
                        "sourceType 'REVERSAL' é reservado exclusivamente ao endpoint /reverse."
                ));
            } else if (sourceType.length() > 80) {
                errors.add(new ValidationErrorItem(
                        "sourceType",
                        "INVALID_SOURCE_TYPE",
                        "sourceType deve ter no máximo 80 caracteres."
                ));
            }
        }

        List<CreateJournalEntryLineRequest> rawLines = request.lines();
        if (rawLines == null || rawLines.size() < 2) {
            errors.add(new ValidationErrorItem(
                    "lines",
                    "INSUFFICIENT_JOURNAL_LINES",
                    "O lançamento contábil exige ao menos 2 partidas."
            ));
            throw new DomainValidationException(errors);
        }

        List<ValidatedJournalLineInput> validatedLines = new ArrayList<>(rawLines.size());
        Money totalDebit = Money.ZERO;
        Money totalCredit = Money.ZERO;

        for (int i = 0; i < rawLines.size(); i++) {
            CreateJournalEntryLineRequest line = rawLines.get(i);
            String prefix = "lines[" + i + "]";
            if (line == null) {
                errors.add(new ValidationErrorItem(prefix, "INVALID_LINE", "Linha contábil não pode ser nula."));
                continue;
            }
            if (line.accountId() == null) {
                errors.add(new ValidationErrorItem(prefix + ".accountId", "REQUIRED_ACCOUNT", "accountId é obrigatório."));
            }

            Money debit = parseNonNegativeLineAmount(line.debit(), prefix + ".debit", errors);
            Money credit = parseNonNegativeLineAmount(line.credit(), prefix + ".credit", errors);

            if (debit != null && credit != null) {
                boolean validOneSide = (debit.isPositive() && credit.isZero())
                        || (credit.isPositive() && debit.isZero());
                if (!validOneSide) {
                    errors.add(new ValidationErrorItem(
                            prefix,
                            "INVALID_LINE_AMOUNTS",
                            "Cada partida deve ter exatamente um lado positivo (débito > 0 e crédito = 0, ou vice-versa)."
                    ));
                } else {
                    totalDebit = totalDebit.add(debit);
                    totalCredit = totalCredit.add(credit);
                }
            }

            String lineDesc = null;
            if (line.description() != null && !line.description().isBlank()) {
                lineDesc = line.description().trim();
                if (lineDesc.length() > 500) {
                    errors.add(new ValidationErrorItem(
                            prefix + ".description",
                            "INVALID_LINE_DESCRIPTION",
                            "Descrição da linha deve ter no máximo 500 caracteres."
                    ));
                }
            }

            if (debit != null && credit != null && line.accountId() != null) {
                validatedLines.add(new ValidatedJournalLineInput(
                        i + 1,
                        line.accountId(),
                        line.costCenterId(),
                        lineDesc,
                        debit,
                        credit
                ));
            }
        }

        if (errors.isEmpty()) {
            if (!totalDebit.isPositive() || totalDebit.compareTo(totalCredit) != 0) {
                errors.add(new ValidationErrorItem(
                        "lines",
                        "UNBALANCED_JOURNAL_ENTRY",
                        "Lançamento desbalanceado: total de débitos (" + totalDebit.toCanonicalString()
                                + ") deve igualar total de créditos (" + totalCredit.toCanonicalString() + ") e ser positivo."
                ));
            }
        }

        if (!errors.isEmpty()) {
            throw new DomainValidationException(errors);
        }

        boolean postImmediately = request.postImmediately() == null || request.postImmediately();

        return new ValidatedJournalEntryInput(
                request.branchId(),
                entryNumber,
                request.entryDate(),
                description,
                sourceType,
                request.sourceId(),
                postImmediately,
                List.copyOf(validatedLines),
                totalDebit
        );
    }

    public static ValidatedReversalInput validateReversal(ReverseJournalEntryRequest request, Clock clock) {
        if (request == null) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem("body", "REQUIRED_BODY", "Corpo da requisição é obrigatório.")
            ));
        }
        List<ValidationErrorItem> errors = new ArrayList<>();

        String reason = request.reason() != null ? request.reason().trim() : "";
        if (reason.length() < 5 || reason.length() > 500) {
            errors.add(new ValidationErrorItem(
                    "reason",
                    "INVALID_REVERSAL_REASON",
                    "A justificativa do estorno deve ter entre 5 e 500 caracteres."
            ));
        }

        String entryNumber = null;
        if (request.entryNumber() != null && !request.entryNumber().isBlank()) {
            entryNumber = request.entryNumber().trim();
            if (entryNumber.length() > 60) {
                errors.add(new ValidationErrorItem(
                        "entryNumber",
                        "INVALID_ENTRY_NUMBER",
                        "Número do lançamento deve ter no máximo 60 caracteres."
                ));
            }
        }

        if (!errors.isEmpty()) {
            throw new DomainValidationException(errors);
        }

        LocalDate reversalDate = request.reversalDate() != null
                ? request.reversalDate()
                : LocalDate.now(clock);

        return new ValidatedReversalInput(reason, reversalDate, entryNumber);
    }

    public static void validatePeriodYearMonth(int year, int month) {
        List<ValidationErrorItem> errors = new ArrayList<>();
        if (year < 2000 || year > 2100) {
            errors.add(new ValidationErrorItem("year", "INVALID_PERIOD_YEAR", "Ano contábil deve estar entre 2000 e 2100."));
        }
        if (month < 1 || month > 12) {
            errors.add(new ValidationErrorItem("month", "INVALID_PERIOD_MONTH", "Mês contábil deve estar entre 1 e 12."));
        }
        if (!errors.isEmpty()) {
            throw new DomainValidationException(errors);
        }
    }

    public static String validateReopenReason(ReopenAccountingPeriodRequest request) {
        String reason = request != null && request.reason() != null ? request.reason().trim() : "";
        if (reason.length() < 10 || reason.length() > 500) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem(
                            "reason",
                            "INVALID_REOPEN_REASON",
                            "Justificativa para reabertura de período deve ter entre 10 e 500 caracteres."
                    )
            ));
        }
        return reason;
    }

    private static Money parseNonNegativeLineAmount(String raw, String field, List<ValidationErrorItem> errors) {
        if (raw == null || raw.isBlank()) {
            errors.add(new ValidationErrorItem(field, "REQUIRED_AMOUNT", "Valor monetário é obrigatório."));
            return null;
        }
        try {
            Money parsed = Money.parse(raw, field);
            if (parsed.isNegative()) {
                errors.add(new ValidationErrorItem(field, "NEGATIVE_AMOUNT", "Valor monetário não pode ser negativo."));
                return null;
            }
            return parsed;
        } catch (DomainValidationException ex) {
            errors.add(new ValidationErrorItem(field, "INVALID_MONEY_FORMAT", "Valor monetário inválido."));
            return null;
        }
    }
}
