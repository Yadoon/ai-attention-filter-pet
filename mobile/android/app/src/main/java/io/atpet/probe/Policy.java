package io.atpet.probe;

import java.text.Normalizer;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.ArrayList;

final class Policy {
    enum Verdict { NO_MATCH, UNVERIFIED, CONFLICT, DUPLICATE, SESSION_LIMIT, SIMULATED }
    record Card(String title, String verifiedVideoId, boolean visible) {}
    record Decision(Card card, Verdict verdict) {}
    private final Set<String> simulated = new LinkedHashSet<>();
    private static final int MAX_SESSION = 20;

    static List<String> rules(String raw) {
        List<String> result = new ArrayList<>();
        for (String value : raw.split("[,，;；\\r\\n]+")) {
            String rule = normalized(value);
            if (!rule.isEmpty() && !result.contains(rule)) result.add(rule);
            if (result.size() == 30) break;
        }
        return result;
    }

    static String normalized(String text) {
        return Normalizer.normalize(text == null ? "" : text, Normalizer.Form.NFKC)
                .trim().toLowerCase(Locale.ROOT);
    }

    private static boolean verified(String id) {
        // Format validation is not proof. Only an independently verified adapter may populate this field.
        return id != null && id.matches("BV[0-9A-Za-z]{10}");
    }

    List<Decision> evaluate(List<Card> cards, List<String> rules) {
        var titles = new LinkedHashMap<String, String>();
        var conflicts = new HashSet<String>();
        for (Card card : cards) {
            if (!card.visible() || !verified(card.verifiedVideoId())) continue;
            String title = normalized(card.title());
            String before = titles.putIfAbsent(card.verifiedVideoId(), title);
            if (before != null && !before.equals(title)) conflicts.add(card.verifiedVideoId());
        }
        var result = new ArrayList<Decision>();
        for (Card card : cards) {
            if (!card.visible()) continue;
            String title = normalized(card.title());
            String id = card.verifiedVideoId();
            Verdict verdict;
            if (rules.stream().noneMatch(title::contains)) verdict = Verdict.NO_MATCH;
            else if (!verified(id)) verdict = Verdict.UNVERIFIED;
            else if (conflicts.contains(id)) verdict = Verdict.CONFLICT;
            else if (simulated.contains(id)) verdict = Verdict.DUPLICATE;
            else if (simulated.size() >= MAX_SESSION) verdict = Verdict.SESSION_LIMIT;
            else {
                simulated.add(id);
                verdict = Verdict.SIMULATED;
            }
            result.add(new Decision(card, verdict));
        }
        return result;
    }
}
