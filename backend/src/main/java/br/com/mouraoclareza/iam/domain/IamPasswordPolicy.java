package br.com.mouraoclareza.iam.domain;

import br.com.mouraoclareza.shared.exception.ClarezaException;
import br.com.mouraoclareza.shared.exception.ValidationErrorItem;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * Política de senha forte do domínio IAM (CLZ-027 / ADR-009 §2.4):
 * >= 10 caracteres, <= 72 bytes UTF-8 (limite BCrypt), sem espaços nas extremidades,
 * e ao menos 1 letra maiúscula, 1 minúscula e 1 dígito.
 */
public final class IamPasswordPolicy {

    public static final int MIN_LENGTH = 10;
    public static final int MAX_UTF8_BYTES = 72;

    private IamPasswordPolicy() {
    }

    public static void validateNewPassword(String password, String fieldName) {
        List<ValidationErrorItem> errors = new ArrayList<>();
        String effectiveField = (fieldName == null || fieldName.isBlank()) ? "password" : fieldName;

        if (password == null || password.isBlank()) {
            errors.add(new ValidationErrorItem(effectiveField, "REQUIRED", "Senha é obrigatória."));
            throw new ClarezaException(422, "VALIDATION_ERROR", "Falha de validação da senha.", errors);
        }

        if (!password.equals(password.trim())) {
            errors.add(new ValidationErrorItem(
                    effectiveField,
                    "PASSWORD_EDGE_WHITESPACE",
                    "Senha não pode conter espaços no início ou no fim."
            ));
        }

        if (password.length() < MIN_LENGTH) {
            errors.add(new ValidationErrorItem(
                    effectiveField,
                    "PASSWORD_TOO_SHORT",
                    "Senha deve ter no mínimo 10 caracteres."
            ));
        }

        if (password.getBytes(StandardCharsets.UTF_8).length > MAX_UTF8_BYTES) {
            errors.add(new ValidationErrorItem(
                    effectiveField,
                    "PASSWORD_TOO_LONG_BYTES",
                    "Senha excede o limite máximo de 72 bytes UTF-8."
            ));
        }

        boolean hasUpper = false;
        boolean hasLower = false;
        boolean hasDigit = false;
        for (int i = 0; i < password.length(); i++) {
            char c = password.charAt(i);
            if (Character.isUpperCase(c)) {
                hasUpper = true;
            } else if (Character.isLowerCase(c)) {
                hasLower = true;
            } else if (Character.isDigit(c)) {
                hasDigit = true;
            }
        }

        if (!hasUpper || !hasLower || !hasDigit) {
            errors.add(new ValidationErrorItem(
                    effectiveField,
                    "PASSWORD_COMPLEXITY",
                    "Senha deve conter ao menos 1 letra maiúscula, 1 minúscula e 1 dígito."
            ));
        }

        if (!errors.isEmpty()) {
            throw new ClarezaException(422, "VALIDATION_ERROR", "Falha de validação da senha.", errors);
        }
    }
}
