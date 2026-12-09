package br.com.mouraoclareza.iam.security;

import java.time.Clock;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Armazenamento thread-safe em memória com capacidade máxima limitada (maxEntries) e evicção LRU (CLZ-024 / ADR-008 §3.4).
 * Impede OOM e bypass sob ataques de alta cardinalidade de IPs/chaves.
 */
public class RateLimitStore {

    private final int maxEntries;
    private final Clock clock;
    private final LinkedHashMap<String, Bucket> buckets;

    public RateLimitStore(int maxEntries, Clock clock) {
        if (maxEntries <= 0) {
            throw new IllegalArgumentException("maxEntries must be positive");
        }
        this.maxEntries = maxEntries;
        this.clock = clock != null ? clock : Clock.systemUTC();
        this.buckets = new LinkedHashMap<>(16, 0.75f, true);
    }

    public synchronized Decision tryConsume(String key, int limitPerMinute, int burst) {
        long nowMillis = clock.millis();
        long idleEvictMillis = 60_000L;
        double capacity = Math.max(1.0, burst > 0 ? burst : limitPerMinute);
        double refillPerMilli = Math.max(1, limitPerMinute) / 60_000.0;

        Bucket bucket = buckets.get(key);
        if (bucket == null) {
            if (buckets.size() >= maxEntries) {
                purgeExpired(nowMillis, idleEvictMillis);
            }
            if (buckets.size() >= maxEntries) {
                // Fail-closed: tabela saturada após purga de expirados -> 429 determinístico sem OOM nem bypass
                return new Decision(false, 60L);
            }
            bucket = new Bucket(nowMillis, capacity);
            buckets.put(key, bucket);
        } else {
            long elapsed = Math.max(0L, nowMillis - bucket.lastRefillMillis);
            if (elapsed > 0) {
                bucket.tokens = Math.min(capacity, bucket.tokens + (elapsed * refillPerMilli));
                bucket.lastRefillMillis = nowMillis;
            }
        }

        if (bucket.tokens < 1.0) {
            double missing = 1.0 - bucket.tokens;
            long retryAfterSeconds = Math.max(1L, (long) Math.ceil((missing / refillPerMilli) / 1_000.0));
            return new Decision(false, retryAfterSeconds);
        }

        bucket.tokens -= 1.0;
        return new Decision(true, 0L);
    }

    public synchronized int size() {
        return buckets.size();
    }

    private void purgeExpired(long nowMillis, long idleEvictMillis) {
        buckets.entrySet().removeIf(entry -> nowMillis - entry.getValue().lastRefillMillis >= idleEvictMillis);
    }

    public record Decision(boolean allowed, long retryAfterSeconds) {}

    private static final class Bucket {
        long lastRefillMillis;
        double tokens;

        Bucket(long lastRefillMillis, double tokens) {
            this.lastRefillMillis = lastRefillMillis;
            this.tokens = tokens;
        }
    }
}
