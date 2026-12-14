package io.atpet.probe;

import java.util.ArrayList;
import java.util.List;
import static io.atpet.probe.Policy.Verdict.*;

public class PolicyTest {
    private static int assertions;
    private static final String A = "BV1234567890", B = "BV0987654321";
    private static Policy.Card card(String title, String id) {
        return new Policy.Card(title, id, true);
    }
    private static void eq(Object expected, Object actual) {
        assertions++;
        if (!expected.equals(actual)) throw new AssertionError(expected + " != " + actual);
    }
    private static List<Policy.Verdict> run(Policy p, Policy.Card... cards) {
        return p.evaluate(List.of(cards), Policy.rules("营銷,营销， ＳＡＬＥ;"))
                .stream().map(Policy.Decision::verdict).toList();
    }
    public static void main(String[] args) {
        eq(List.of("营销", "sale"), Policy.rules("  营销，，ＳＡＬＥ; sale\n"));
        eq(List.of(NO_MATCH), run(new Policy(), card("普通访谈", A)));
        eq(List.of(), run(new Policy(), new Policy.Card("营销但屏幕外", A, false)));
        eq(List.of(UNVERIFIED), run(new Policy(), card("营销 " + A, null)));
        eq(List.of(UNVERIFIED), run(new Policy(), card("营销", "view_108")));
        eq(List.of(SIMULATED, DUPLICATE), run(new Policy(), card("促销 SALE", A), card("促销 SALE", A)));
        eq(List.of(CONFLICT, NO_MATCH), run(new Policy(), card("营销", A), card("另一条", A)));
        eq(List.of(CONFLICT, CONFLICT), run(new Policy(), card("营销 A", A), card("营销 B", A)));
        var recycled = new Policy();
        eq(List.of(SIMULATED), run(recycled, card("营销", A)));
        eq(List.of(SIMULATED), run(recycled, card("营销", B)));
        eq(List.of(DUPLICATE), run(recycled, card("营销", A)));
        eq(List.of(SIMULATED), run(new Policy(), card("营销", A)));
        var many = new ArrayList<Policy.Card>();
        for (int i = 0; i < 21; i++) many.add(card("营销", "BV" + String.format(java.util.Locale.ROOT, "%010d", i)));
        var bounded = new Policy();
        var results = run(bounded, many.toArray(new Policy.Card[0]));
        eq(20L, results.stream().filter(v -> v == SIMULATED).count());
        eq(SESSION_LIMIT, results.get(20));
        eq(List.of(DUPLICATE), run(bounded, many.get(0)));
        eq(List.of(NO_MATCH), new Policy().evaluate(List.of(card("营销", A)), List.of()).stream()
                .map(Policy.Decision::verdict).toList());
        System.out.println("PASS: " + assertions + " policy assertions");
    }
}
