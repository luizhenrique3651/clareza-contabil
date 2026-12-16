package br.com.mouraoclareza.iam.domain;

import br.com.mouraoclareza.shared.exception.ClarezaException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class IamPasswordPolicyTest {

    @Test
    @DisplayName("Aceita senha forte dentro de 10..72 bytes UTF-8")
    void acceptsValidStrongPassword() {
        assertDoesNotThrow(() -> IamPasswordPolicy.validateNewPassword("Clareza#2026Ok", "password"));
    }

    @Test
    @DisplayName("Rejeita senha curta, sem complexidade, com espaço nas extremidades ou > 72 bytes UTF-8")
    void rejectsInvalidPasswords() {
        ClarezaException shortEx = assertThrows(
                ClarezaException.class,
                () -> IamPasswordPolicy.validateNewPassword("Ab1", "password")
        );
        assertEquals(422, shortEx.getStatus());

        ClarezaException edgeSpaceEx = assertThrows(
                ClarezaException.class,
                () -> IamPasswordPolicy.validateNewPassword(" Clareza#2026 ", "password")
        );
        assertEquals(422, edgeSpaceEx.getStatus());

        ClarezaException noDigitEx = assertThrows(
                ClarezaException.class,
                () -> IamPasswordPolicy.validateNewPassword("ClarezaSemDigito", "password")
        );
        assertEquals(422, noDigitEx.getStatus());

        String seventyThreeBytes = "Ab1" + "ç".repeat(35); // 3 + 70 = 73 bytes UTF-8
        ClarezaException tooLongBytesEx = assertThrows(
                ClarezaException.class,
                () -> IamPasswordPolicy.validateNewPassword(seventyThreeBytes, "newPassword")
        );
        assertEquals(422, tooLongBytesEx.getStatus());
        assertTrue(tooLongBytesEx.getErrors().stream().anyMatch(e -> "PASSWORD_TOO_LONG_BYTES".equals(e.code())));
    }
}
