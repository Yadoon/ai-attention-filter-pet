package io.atpet.probe;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.InputFilter;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;


public final class MainActivity extends Activity {
    static final String PREFS = "atpet_probe";
    static final String ENABLED = "observation_enabled";
    private static final String RULES = "keywords";
    private TextView report;
    private EditText rules;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean demo;
    private final Runnable tick = new Runnable() {
        @Override public void run() {
            if (!demo) renderPreview();
            handler.postDelayed(this, 1000);
        }
    };

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        var prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        var scroll = new ScrollView(this);
        var panel = new LinearLayout(this);
        int dp = (int) (18 * getResources().getDisplayMetrics().density);
        panel.setPadding(dp, dp, dp, dp);
        panel.setOrientation(LinearLayout.VERTICAL);
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            scroll.setOnApplyWindowInsetsListener((view, insets) -> {
                var bars = insets.getInsets(WindowInsets.Type.systemBars());
                panel.setPadding(dp + bars.left, dp + bars.top, dp + bars.right, dp + bars.bottom);
                return insets;
            });
        }
        scroll.addView(panel);
        setContentView(scroll);
        var title = new TextView(this);
        title.setText("AT Pet · B 站当前屏");
        title.setTextSize(24);
        panel.addView(title);
        var disclosure = new TextView(this);
        disclosure.setText("仅在 B 站推荐页读取可见文字和位置，验证关键词命中。预览只在本机内存保留 60 秒，不截图、不联网，也不会替你点「不感兴趣」。");
        panel.addView(disclosure);
        var enabled = new Switch(this);
        enabled.setText("允许本地观察（需另开系统权限）");
        enabled.setChecked(prefs.getBoolean(ENABLED, false));
        enabled.setOnCheckedChangeListener((view, checked) -> {
            prefs.edit().putBoolean(ENABLED, checked).apply();
            if (!checked) FeedObserver.clear();
            demo = false;
            renderPreview();
        });
        panel.addView(enabled);
        var settings = new Button(this);
        settings.setText("打开系统无障碍设置");
        settings.setOnClickListener(view -> startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)));
        panel.addView(settings);
        rules = new EditText(this);
        rules.setHint("关键词，用逗号或换行分隔");
        rules.setText(prefs.getString(RULES, ""));
        rules.setFilters(new InputFilter[]{new InputFilter.LengthFilter(600)});
        panel.addView(rules);
        var save = new Button(this);
        save.setText("保存本地关键词");
        save.setOnClickListener(view -> {
            prefs.edit().putString(RULES, rules.getText().toString()).apply();
            demo = false;
            renderPreview();
        });
        panel.addView(save);
        var clear = new Button(this);
        clear.setText("清空预览");
        clear.setOnClickListener(view -> { FeedObserver.clear(); demo = false; renderPreview(); });
        panel.addView(clear);
        var sample = new Button(this);
        sample.setText("运行离线样例");
        sample.setOnClickListener(view -> renderDemo());
        panel.addView(sample);
        report = new TextView(this);
        report.setTextIsSelectable(false);
        panel.addView(report);
    }

    @Override protected void onResume() {
        super.onResume();
        handler.removeCallbacks(tick);
        handler.post(tick);
    }

    @Override protected void onPause() {
        handler.removeCallbacks(tick);
        super.onPause();
    }

    private void renderPreview() {
        var prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        if (!prefs.getBoolean(ENABLED, false)) { report.setText("观察已关闭。"); return; }
        if (!FeedObserver.connected) { report.setText("系统无障碍服务未连接。"); return; }
        var snapshot = FeedObserver.lastPreview();
        if (snapshot == null) {
            report.setText("暂无有效快照。到 B 站首页「推荐」滑动并停下，再在 60 秒内回来查看。如果一直为空，当前版本可能没有暴露足够的页面标记。");
            return;
        }
        var cards = snapshot.labels().stream().map(label -> new Policy.Card(label.text(), null, true))
                .collect(java.util.stream.Collectors.toList());
        var decisions = new Policy().evaluate(cards, Policy.rules(prefs.getString(RULES, "")));
        var output = new StringBuilder("最近一次可见文本快照（不是已识别的视频卡）\n");
        output.append("遍历 ").append(snapshot.visited()).append(" 节点；采到 ").append(cards.size())
                .append(" 个文本；B 站写入 0 次\n");
        for (int i = 0; i < cards.size(); i++) {
            var label = snapshot.labels().get(i);
            var decision = decisions.get(i);
            output.append("\n").append(label.bounds().toShortString()).append(" ")
                    .append(label.text());
            if (decision.verdict() == Policy.Verdict.UNVERIFIED) output.append(" [命中，身份未确认]");
        }
        report.setText(output);
    }

    private void renderDemo() {
        demo = true;
        var sample = java.util.Arrays.asList(
                new Policy.Card("示例：营销视频", "BV1234567890", true),
                new Policy.Card("示例：营销视频", "BV1234567890", true),
                new Policy.Card("示例：营销视频，只有标题", null, true),
                new Policy.Card("示例：制作访谈", "BV0123456789", true),
                new Policy.Card("示例：屏幕外的营销视频", "BV2222222222", false));
        var output = new StringBuilder("以下为合成数据。B 站写入 0 次。\n");
        for (var result : new Policy().evaluate(sample, java.util.Collections.singletonList("营销"))) {
            String verdict = switch (result.verdict()) {
                case SIMULATED -> "已记为模拟反馈";
                case DUPLICATE -> "重复，跳过";
                case UNVERIFIED -> "身份未确认，跳过";
                case CONFLICT -> "身份冲突，跳过";
                case SESSION_LIMIT -> "达到上限，跳过";
                case NO_MATCH -> "未命中";
            };
            output.append("\n").append(result.card().title()).append("：").append(verdict);
        }
        report.setText(output);
    }
}
