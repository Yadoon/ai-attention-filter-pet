# AT Pet 前端 UI 视觉规范与可插拔宠物主题协议（UI Style Guide · v1.0）

> 遵循 [ART_BIBLE.md](ART_BIBLE.md) 与 `.agents/skills/at-pet-art-direction`。  
> **核心架构原则**：前端 UI 不写死单一皮肤，而是通过 **声明式「宠物主题包（`PetThemePack`）」协议** 驱动全站配色、同感借代 SVG 符号与微文案——切换宠物即刻切换整套体验，为未来的 **创意工坊（Workshop）与主题包商业化** 留好标准接口。

---

## 一、`PetThemePack` 声明式主题包协议（面向创意工坊）

每套宠物皮肤（内置 / 进化分支 / 社区创作者上传 / 付费主题包）均由一份标准清单定义，前端组件只消费 CSS Variables 与协议字段，零硬编码：

```ts
export interface PetThemePack {
  id: string;                 // e.g. "owl-base" | "owl-thunder" | "workshop:author/pack"
  name: string;               // 展示名，如 "绒团鸮"
  school: string;             // 所属美学流派，如 "ecological-synesthesia"
  version: string;            // 语义版本，供创意工坊更新
  mode: 'light' | 'dark';     // 纸面明暗基调

  /** 同感借代 SVG 符号（16~24px，1.5px 统一描边，贯穿印章/遮罩水印/小票火漆） */
  synecdocheSvg: string;

  /** 全组件 CSS Token（抽屉、决策小票、卡片遮罩共享） */
  tokens: {
    bg: string;               // 主底色（如暖羊皮纸 #FAF5EB / 深夜炭咖 #1E1A16）
    surface: string;          // 卡片纸面（#FFFDF9 / #28221D）
    surfaceSubtle: string;    // 次级底（#F2EAE0 / #312A24）
    border: string;           // 1px 温润实线边框（#E5D9C3 / #3E352D）
    text: string;             // 主文字（#3A2B20 / #F2E8DC）
    muted: string;            // 次级文字（#8A7563 / #A89888）
    accent: string;           // 精灵特征主色（蜜糖棕 / 冰川蓝 / 琥珀金）
    accentSoft: string;       // 特征浅底
    positive: string;         // 白库/省时色（低饱和松石绿 #3D8B6E）
    danger: string;           // 拦截/警戒色（克制朱砂红 #C45147）
    maskBg: string;           // 网页卡片轻磨砂遮罩底色
  };

  /** 人格化微文案 */
  copy: {
    eatPrefix: string;        // e.g. "小鸮收下" / "雷鸣拦截"
    maskHeadline: string;     // e.g. "绒团鸮帮你挡下了这条噪音"
    receiptTitle: string;     // e.g. "绒团鸮 · 护时小票"
  };

  /** 视觉资产（支持单图或 head/body 双层伪骨骼） */
  assets: {
    layout: 'layered' | 'mascot' | 'orb';
    head?: string;
    body?: string;
    sprite?: string;
  };
}
```

---

## 二、标准色板与借代符矩阵（绒团鸮 1→6 进化系示例）

| 主题包 | 纸面基调 | 主底色 `bg` | 特征主色 `accent` | 同感借代 SVG 符号 |
| :--- | :---: | :---: | :---: | :--- |
| **皮卡丘（NO.025）** | 日系清透文具 Light | `#FCFBF6`（奶油素纸 + 炭墨黑字 `#2B2823`） | `#D49617`（奶油芥末黄 + 颊红 `#E05244`） | 阶梯折线尾巴剪影 |
| **绒团鸮（主推 IP）** | 复古博物手账 Light | `#FAF5EB`（暖羊皮纸 + 茶棕字 `#3A2B20`） | `#B07243`（蜜糖棕） | 圆鸮双目羽纹 |
| **星砂鸮（记忆）** | 深夜书房 Dark | `#1D1B22` | `#D8A866`（星砂金） | 双环星砂沙漏纹 |
| **霜眠鸮（静默）** | 冰雾宣纸 Light | `#F4F8FB` | `#5688B0`（冰川蓝） | 六瓣雪羽弧 |
| **雷鸣鸮（巡视）** | 暖炭电光 Dark | `#1F1C18` | `#E0A33A`（琥珀电金） | 折线短耳羽 |
| **墨镜鸮（洞察）** | 复古书斋 Light | `#F6F2EA` | `#5C4A3C`（深咖墨） | 双圆奶油眼圈 |

---

## 三、四大核心组件去「AI 味」规范

1. **悬浮抽屉 → 3 Tab 手账结构**（取代超长工程师表单）
   - **Tab 1 · 小窝**：顶部精灵印章 + 今日省时/吃掉统计 + 最近吃掉 3 条 + 3 个最高频开关（广告清理 / 音轨守卫 / 直接移除卡片）。
   - **Tab 2 · 记忆**：v4 记忆体检（长期慢记忆 / 短期快记忆 / 软遗忘 / 已退役毒样本一键清理）+ 白库胶囊 + 关键词黑名单 + 音轨指纹库。
   - **Tab 3 · 设置**：宠物主题包切换（未来接创意工坊入口）+ 3 个语义滑块 + 调试模式 + 跨设备云同步与 JSON 备份。
2. **决策账单 → 精灵手写小票（Decision Receipt）**
   - 采用纸面底色 + 顶部借代印章 + 虚线分隔线（`border-dashed`）+ 底部锯齿票尾，把 4 步公式呈现为一张温润可读的「护时小票」。
3. **信息流卡片遮罩 → 轻磨砂宣纸罩**
   - 摒弃厚重深蓝黑块，改用与当前主题一致的半透明纸面磨砂 + 极淡借代水印 + 克制 1px 实线描边按钮（「偷看原卡」/「误杀纠偏」）。
4. **图标规范**：全面清理五颜六色的系统 Emoji，统一使用 `16×16`、`stroke-width="1.6"`、`currentColor` 的定制线性 SVG 图标。

---

## 四、本地可交互视觉原型

双击在浏览器打开 [ui-prototype.html](ui-prototype.html)，可实时切换不同宠物主题包（绒团鸮 / 霜眠鸮 / 雷鸣鸮 / 星砂鸮），直观预览 **3 Tab 抽屉、精灵小票与宣纸遮罩** 的联动效果。
