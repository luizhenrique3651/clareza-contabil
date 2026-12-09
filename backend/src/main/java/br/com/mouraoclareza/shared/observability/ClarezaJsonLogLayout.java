package br.com.mouraoclareza.shared.observability;

import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.classic.spi.ThrowableProxyUtil;
import ch.qos.logback.core.LayoutBase;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.json.JsonMapper;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Layout Logback NDJSON estruturado sem PII (CLZ-023 / ADR-008 §2.1).
 * Utiliza Jackson JsonMapper para escape JSON estrito sem dependências externas extras.
 */
public class ClarezaJsonLogLayout extends LayoutBase<ILoggingEvent> {

    private static final ObjectMapper JSON_MAPPER = JsonMapper.builder().build();
    private static final String[] MDC_KEYS = {
            "requestId", "tenantId", "companyId", "branchId", "userId", "httpMethod", "httpPath"
    };

    @Override
    public String doLayout(ILoggingEvent event) {
        String format = getContext() != null ? getContext().getProperty("CLAREZA_LOG_FORMAT") : null;
        if ("plain".equalsIgnoreCase(format)) {
            Map<String, String> mdc = event.getMDCPropertyMap();
            String reqId = mdc != null && mdc.get("requestId") != null ? mdc.get("requestId") : "none";
            return String.format(
                    "%s %-5s [%s] %s - %s%s",
                    Instant.ofEpochMilli(event.getTimeStamp()),
                    event.getLevel(),
                    reqId,
                    event.getLoggerName(),
                    escapeControlChars(event.getFormattedMessage()),
                    System.lineSeparator()
            );
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("timestamp", Instant.ofEpochMilli(event.getTimeStamp()).toString());
        payload.put("level", event.getLevel().toString());
        payload.put("logger", event.getLoggerName());
        payload.put("thread", event.getThreadName());
        payload.put("service", "clareza-backend");
        payload.put("message", escapeControlChars(event.getFormattedMessage()));

        Map<String, String> mdc = event.getMDCPropertyMap();
        if (mdc != null) {
            for (String key : MDC_KEYS) {
                String value = mdc.get(key);
                if (value != null && !value.isBlank()) {
                    payload.put(key, value);
                }
            }
        }

        if (event.getThrowableProxy() != null) {
            payload.put("exception", escapeControlChars(ThrowableProxyUtil.asString(event.getThrowableProxy())));
        }

        try {
            return JSON_MAPPER.writeValueAsString(payload) + System.lineSeparator();
        } catch (JsonProcessingException ex) {
            return "{\"level\":\"ERROR\",\"service\":\"clareza-backend\",\"message\":\"Failed to serialize log event\"}"
                    + System.lineSeparator();
        }
    }

    private static String escapeControlChars(String raw) {
        if (raw == null) {
            return "";
        }
        StringBuilder sb = new StringBuilder(raw.length());
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if (c < 0x20 || c == 0x7F) {
                sb.append(String.format("\\u%04x", (int) c));
            } else {
                sb.append(c);
            }
        }
        return sb.toString();
    }
}
