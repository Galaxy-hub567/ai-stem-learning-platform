"""
Completes 100% in-app Markdown + LaTeX Study Handbooks for all 20 remaining chapters
(combining with sample_data + RICH_LECTURES so ALL 30 chapters have rich in-app handbooks).
"""

EXTRA_CHAPTER_HANDBOOKS: list[dict] = [
    # ---- 高中数学缺失 6 章（1, 3, 4, 5, 6, 10）----
    {
        "title": "高中数学：集合运算、逻辑用语与基本不等式精读讲义",
        "resource_type": "lecture",
        "subject": "math",
        "province_code": "ALL",
        "chapter_no": 1,
        "source_origin": "新课标名师精编讲义（必修一）",
        "knowledge_tags": "集合运算,充分必要条件,基本不等式",
        "description": "高一入门主干讲义：梳理集合区间运算、充要条件双向判定与基本不等式配凑最值通法。",
        "text": (
            "# 集合、常用逻辑用语与基本不等式\n\n"
            "## 一、核心公式与判定表\n\n"
            "| 考点模块 | 核心结论 / 公式 | 易错提醒 |\n"
            "| --- | --- | --- |\n"
            "| 集合与子集 | 含 $n$ 个元素的集合共有 $2^n$ 个子集，$2^n-1$ 个真子集 | 讨论 $A \\subseteq B$ 时切勿漏掉 $A=\\varnothing$ |\n"
            "| 充分必要条件 | 若 $p \\Rightarrow q$，则 $p$ 是 $q$ 的充分条件；小范围推大范围 | 注意问法“$A$ 的充分不必要条件是 $B$”即 $B \\Rightarrow A$ |\n"
            "| 基本不等式 | $a,b>0$ 时，$\\frac{a+b}{2} \\ge \\sqrt{ab} \\ge \\frac{2ab}{a+b}$ | 严格检验“一正、二定、三相等” |\n\n"
            "## 二、高频母题精讲\n\n"
            "- **母题（“1”的代换求最值）**：已知 $x>0, y>0$ 且 $x+2y=1$，求 $\\frac{1}{x}+\\frac{2}{y}$ 的最小值。\n"
            "  - 解：$\\left(\\frac{1}{x}+\\frac{2}{y}\\right)(x+2y) = 1 + 4 + \\frac{2y}{x} + \\frac{2x}{y} \\ge 5 + 2\\sqrt{4} = 9$，当且仅当 $x=y=\\frac{1}{3}$ 时取等号。\n"
        ),
    },
    {
        "title": "高中数学：三角函数图像变换与恒等变换公式手册",
        "resource_type": "lecture",
        "subject": "math",
        "province_code": "GD",
        "chapter_no": 3,
        "source_origin": "新课标名师精编讲义（必修一）",
        "knowledge_tags": "三角恒等变换,三角函数图像与性质,辅助角公式",
        "description": "系统归纳二倍角、降幂公式、辅助角合一与 y=Asin(ωx+φ) 平移伸缩顺序。",
        "text": (
            "# 三角函数与三角恒等变换\n\n"
            "## 一、高考必背核心公式\n\n"
            "| 公式类别 | 表达式 | 适用场景 |\n"
            "| --- | --- | --- |\n"
            "| 辅助角公式 | $a\\sin x + b\\cos x = \\sqrt{a^2+b^2}\\sin(x+\\varphi)$，$\\tan\\varphi=\\frac{b}{a}$ | 求最值、单调区间与对称轴 |\n"
            "| 二倍角降幂 | $\\sin^2\\alpha = \\frac{1-\\cos 2\\alpha}{2}$，$\\cos^2\\alpha = \\frac{1+\\cos 2\\alpha}{2}$ | 二次齐次式化一角一函数 |\n"
            "| 周期与对称 | $T=\\frac{2\\pi}{|\\omega|}$；$\\sin(\\omega x+\\varphi)$ 对称轴由 $\\omega x+\\varphi=k\\pi+\\frac{\\pi}{2}$ 得 | 区间值域先算整体角范围 |\n\n"
            "## 二、图像平移避坑\n\n"
            "- 由 $y=\\sin x$ 变到 $y=\\sin(2x+\\frac{\\pi}{3})$：若**先伸缩后平移**，需向左平移 $\\frac{\\pi}{6}$ 个单位（针对 $x$ 本身变化，即 $2(x+\\frac{\\pi}{6})$）；若**先平移后伸缩**，则先左移 $\\frac{\\pi}{3}$ 再横坐标缩为原来的 $\\frac{1}{2}$。\n"
        ),
    },
    {
        "title": "高中数学：平面向量数量积与解三角形大题通法",
        "resource_type": "lecture",
        "subject": "math",
        "province_code": "ZJ",
        "chapter_no": 4,
        "source_origin": "新课标名师精编讲义（必修二）",
        "knowledge_tags": "平面向量数量积,正弦定理,余弦定理,解三角形最值",
        "description": "覆盖极化恒等式、正余弦边角互化以及锐角三角形周长/面积最值高频模板。",
        "text": (
            "# 平面向量与解三角形\n\n"
            "## 一、核心定理速查\n\n"
            "| 工具 | 公式 | 实战用法 |\n"
            "| --- | --- | --- |\n"
            "| 数量积 | $\\vec{a}\\cdot\\vec{b}=|\\vec{a}||\\vec{b}|\\cos\\theta = x_1x_2+y_1y_2$ | 垂直 $\\Leftrightarrow \\vec{a}\\cdot\\vec{b}=0$；求模先平方 |\n"
            "| 正弦定理 | $\\frac{a}{\\sin A}=\\frac{b}{\\sin B}=\\frac{c}{\\sin C}=2R$ | 齐次边角互化首选 |\n"
            "| 余弦定理 | $a^2=b^2+c^2-2bc\\cos A$ | 出现 $b^2+c^2-a^2$ 或 $bc$ 乘积立刻联想 |\n"
            "| 面积公式 | $S=\\frac{1}{2}bc\\sin A = \\frac{1}{2}ac\\sin B$ | 与余弦定理联立用基本不等式求最值 |\n\n"
            "## 二、高频易错提醒\n\n"
            "- **锐角三角形范围陷阱**：若题干限定 $\\triangle ABC$ 为锐角三角形且已知 $A=\\frac{\\pi}{3}$，则必须同时满足 $0<B<\\frac{\\pi}{2}$ 与 $0<\\frac{2\\pi}{3}-B<\\frac{\\pi}{2}$，得出 $B \\in \\left(\\frac{\\pi}{6}, \\frac{\\pi}{2}\\right)$。\n"
        ),
    },
    {
        "title": "高中数学：立体几何平行垂直证明与外接球模型",
        "resource_type": "lecture",
        "subject": "math",
        "province_code": "SD",
        "chapter_no": 5,
        "source_origin": "新课标名师精编讲义（必修二）",
        "knowledge_tags": "线面平行与垂直,几何体体积,外接球半径",
        "description": "总结墙角模型、汉堡模型求外接球半径以及等体积法求点面距标准书写。",
        "text": (
            "# 立体几何初步与外接球\n\n"
            "## 一、外接球秒杀模型表\n\n"
            "| 几何体模型 | 半径公式 | 核心特征 |\n"
            "| --- | --- | --- |\n"
            "| 长方体 / 墙角三棱锥 | $R = \\frac{\\sqrt{a^2+b^2+c^2}}{2}$ | 三条侧棱两两垂直 |\n"
            "| 直棱柱 / 汉堡模型 | $R^2 = r^2 + \\left(\\frac{h}{2}\\right)^2$ | 一条侧棱垂直底面，$r$ 为底面外接圆半径 |\n"
            "| 正四面体（棱长 $a$） | $R = \\frac{\\sqrt{6}}{4}a$，内切球 $r = \\frac{\\sqrt{6}}{12}a$ | 球心将高分为 $3:1$ |\n\n"
            "## 二、证明规范\n\n"
            "- 证明线面垂直时必须写全“**平面内两条相交直线**”（如 $a \\subset \\alpha, b \\subset \\alpha, a \\cap b = O$）；证明线面平行务必写出线在面外（$l \\not\\subset \\alpha$）。\n"
        ),
    },
    {
        "title": "高中数学：空间向量建系、法向量与二面角计算",
        "resource_type": "lecture",
        "subject": "math",
        "province_code": "HB",
        "chapter_no": 6,
        "source_origin": "新课标名师精编讲义（选必一）",
        "knowledge_tags": "空间向量建系,线面角与二面角,点到平面距离",
        "description": "规范建系步骤、三类空间角向量公式及探索性动点参数设法。",
        "text": (
            "# 空间向量与立体几何\n\n"
            "## 一、三大空间角与距离公式\n\n"
            "| 目标量 | 向量公式 | 范围与符号 |\n"
            "| --- | --- | --- |\n"
            "| 异面直线夹角 $\\theta$ | $\\cos\\theta = \\frac{|\\vec{u}\\cdot\\vec{v}|}{|\\vec{u}||\\vec{v}|}$ | $\\theta \\in (0, \\frac{\\pi}{2}]$ |\n"
            "| 线面角 $\\theta$ | $\\sin\\theta = \\frac{|\\vec{u}\\cdot\\vec{n}|}{|\\vec{u}||\\vec{n}|}$ | 注意是 $\\sin\\theta$ 而非 $\\cos\\theta$ |\n"
            "| 二面角 $\\theta$ | $|\\cos\\theta| = \\frac{|\\vec{n}_1\\cdot\\vec{n}_2|}{|\\vec{n}_1||\\vec{n}_2|}$ | 结合图形判断锐角或钝角 |\n"
            "| 点 $P$ 到平面距离 | $d = \\frac{|\\overrightarrow{AP}\\cdot\\vec{n}|}{|\\vec{n}|}$ | $A$ 为平面内任意已知点 |\n\n"
            "## 二、提分技巧\n\n"
            "- 求出法向量 $\\vec{n}=(x,y,z)$ 后务必回代与两条不共线基向量作点乘，确认均为 $0$ 再往下算，可避免 $90\\%$ 的计算失分。\n"
        ),
    },
    {
        "title": "高中数学：排列组合、全概率公式与随机变量分布列",
        "resource_type": "lecture",
        "subject": "math",
        "province_code": "JS",
        "chapter_no": 10,
        "source_origin": "新课标名师精编讲义（选必三）",
        "knowledge_tags": "排列组合,条件概率与全概率,离散型随机变量分布列,独立性检验",
        "description": "聚焦新高考概率递推与马尔可夫链、二项分布/超几何分布辨析及期望方差公式。",
        "text": (
            "# 计数原理、概率分布与统计回归\n\n"
            "## 一、核心分布与公式表\n\n"
            "| 概率模型 | 概率公式 | 期望 $E(X)$ 与方差 $D(X)$ |\n"
            "| --- | --- | --- |\n"
            "| 二项分布 $X\\sim B(n,p)$ | $P(X=k)=C_n^k p^k(1-p)^{n-k}$ | $E(X)=np$，$D(X)=np(1-p)$ |\n"
            "| 全概率公式 | $P(B)=\\sum_{i=1}^n P(A_i)P(B|A_i)$ | 高考概率与数列递推结合核心工具 |\n"
            "| 线性变换 | $Y=aX+b$ | $E(Y)=aE(X)+b$，$D(Y)=a^2D(X)$ |\n"
            "| 二项式定理 | $T_{k+1}=C_n^k a^{n-k}b^k$ | 区分“二项式系数”与“项的系数” |\n\n"
            "## 二、新高考压轴趋势\n\n"
            "- 涉及“第 $n$ 次处于某状态的概率 $p_n$”时，先用**全概率公式**建立 $p_{n+1}=ap_n+b$ 递推式，再用数列构造法求通项。\n"
        ),
    },
    # ---- 高中物理缺失 7 章（1, 2, 4, 5, 6, 7, 10）----
    {
        "title": "高中物理：匀变速直线运动公式、v-t 图像与追及相遇",
        "resource_type": "lecture",
        "subject": "physics",
        "province_code": "ALL",
        "chapter_no": 1,
        "source_origin": "新课标名师精编讲义（必修一）",
        "knowledge_tags": "v-t 图像,追及相遇问题,打点计时器纸带分析",
        "description": "打通匀变速五大公式选用策略、逐差法测加速度以及共速临界追及分析。",
        "text": (
            "# 匀变速直线运动与运动学图像\n\n"
            "## 一、运动学核心公式表\n\n"
            "| 公式名称 | 表达式 | 适用技巧 |\n"
            "| --- | --- | --- |\n"
            "| 速度位移公式 | $v^2 - v_0^2 = 2ax$ | 不涉及时间 $t$ 时优先使用 |\n"
            "| 中间时刻速度 | $v_{t/2} = \\bar{v} = \\frac{v_0+v}{2} = \\frac{x}{t}$ | 打点计时器求瞬时速度核心 |\n"
            "| 相邻等时位移差 | $\\Delta x = aT^2$ | 逐差法 $a = \\frac{(x_4+x_5+x_6)-(x_1+x_2+x_3)}{9T^2}$ |\n\n"
            "## 二、追及相遇与刹车陷阱\n\n"
            "- **刹车陷阱**：汽车匀减速刹车题必须先求停止时间 $t_{\\text{停}} = \\frac{v_0}{|a|}$，若题给时间 $t > t_{\\text{停}}$，只能代 $t_{\\text{停}}$！\n"
            "- **共速临界**：两物体同向运动，速度相等瞬间往往对应**最大距离**或**恰好不相撞的最小距离**。\n"
        ),
    },
    {
        "title": "高中物理：受力分析、摩擦力突变与动态平衡图解法",
        "resource_type": "lecture",
        "subject": "physics",
        "province_code": "GD",
        "chapter_no": 2,
        "source_origin": "新课标名师精编讲义（必修一）",
        "knowledge_tags": "摩擦力分析,动态平衡图解法,整体法与隔离法",
        "description": "掌握受力分析顺序、静/动摩擦区分以及动态平衡三大几何秒杀技巧。",
        "text": (
            "# 相互作用与共点力平衡\n\n"
            "## 一、动态平衡三大通法\n\n"
            "| 方法名称 | 适用条件 | 解题要点 |\n"
            "| --- | --- | --- |\n"
            "| 矢量三角形法 | 三力平衡：一恒力、一方向不变力、一方向变化力 | 当变化力垂直定方向力时取最小值 |\n"
            "| 相似三角形法 | 存在明确几何三角形（如轻杆+滑轮+竖直墙） | 力的三角形与几何三角形对应边成比例 |\n"
            "| 辅助圆 / 拉密定理 | 一恒力且另两力夹角保持恒定 | $\\frac{F_1}{\\sin\\alpha}=\\frac{F_2}{\\sin\\beta}=\\frac{F_3}{\\sin\\gamma}$ |\n\n"
            "## 二、易错提醒\n\n"
            "- 活结（滑轮/光滑挂钩）两侧轻绳张力大小**相等**；死结两侧张力不一定相等。轻杆弹力方向**不一定**沿杆，需由平衡方程确定。\n"
        ),
    },
    {
        "title": "高中物理：平抛运动二级结论与竖直面圆周临界模型",
        "resource_type": "lecture",
        "subject": "physics",
        "province_code": "ZJ",
        "chapter_no": 4,
        "source_origin": "新课标名师精编讲义（必修二）",
        "knowledge_tags": "平抛运动分解,竖直面圆周临界,火车转弯与圆锥摆",
        "description": "精讲斜面平抛速度/位移偏角关系、轻绳 vs 轻杆最高点临界速度与圆锥摆周期规律。",
        "text": (
            "# 抛体运动与圆周运动临界\n\n"
            "## 一、高频临界公式表\n\n"
            "| 物理模型 | 核心公式 / 结论 | 考场秒杀点 |\n"
            "| --- | --- | --- |\n"
            "| 平抛偏角推论 | $\\tan\\alpha = 2\\tan\\theta$ | 速度反向延长线必过水平位移中点 |\n"
            "| 轻绳/内轨最高点 | 最小速度 $v_{\\min} = \\sqrt{gR}$ | 仅能提供指向圆心的拉力/压力 |\n"
            "| 轻杆/管道最高点 | 最小速度 $v_{\\min} = 0$ | $v < \\sqrt{gR}$ 时受向上支持力 |\n"
            "| 圆锥摆周期 | $T = 2\\pi\\sqrt{\\frac{h}{g}}$（$h=L\\cos\\theta$） | 只要摆球在同一水平面，角速度 $\\omega$ 与周期 $T$ 相同 |\n"
        ),
    },
    {
        "title": "高中物理：万有引力、黄金代换、卫星变轨与双星模型",
        "resource_type": "lecture",
        "subject": "physics",
        "province_code": "SD",
        "chapter_no": 5,
        "source_origin": "新课标名师精编讲义（必修二）",
        "knowledge_tags": "万有引力定律,高轨低速大周期,卫星变轨与双星模型",
        "description": "浓缩天体运动高轨低速大周期规律、椭圆变轨加速减速判据与双星质量半径反比关系。",
        "text": (
            "# 万有引力与宇宙航行\n\n"
            "## 一、天体核心公式速查\n\n"
            "| 规律 | 表达式 | 记忆口诀 |\n"
            "| --- | --- | --- |\n"
            "| 圆轨道参数 | $v=\\sqrt{\\frac{GM}{r}},\\ \\omega=\\sqrt{\\frac{GM}{r^3}},\\ T=2\\pi\\sqrt{\\frac{r^3}{GM}},\\ a=\\frac{GM}{r^2}$ | **高轨、低速、大周期** |\n"
            "| 黄金代换 | $GM = gR^2$ | 不知中心天体质量 $M$ 时必用 |\n"
            "| 中心天体密度 | $\\rho = \\frac{3\\pi}{GT^2}\\left(\\frac{r}{R}\\right)^3$ | 近地卫星 $r=R \\Rightarrow \\rho = \\frac{3\\pi}{GT^2}$ |\n"
            "| 双星系统 | $m_1r_1 = m_2r_2$，$r_1+r_2=L$，$G\\frac{m_1m_2}{L^2}=m_1\\omega^2 r_1$ | 角速度与周期相同，轨道半径与质量成反比 |\n"
        ),
    },
    {
        "title": "高中物理：动能定理、机械能守恒与功能关系生热专题",
        "resource_type": "lecture",
        "subject": "physics",
        "province_code": "HB",
        "chapter_no": 6,
        "source_origin": "新课标名师精编讲义（必修二）",
        "knowledge_tags": "动能定理,机械能守恒,功能关系与生热,机车启动",
        "description": "梳理各类力做功与能量转化一一对应关系、机车恒功率启动与传送带生热计算。",
        "text": (
            "# 机械能守恒与动能定理\n\n"
            "## 一、功能关系对照表\n\n"
            "| 做功类型 | 对应能量变化 | 注意事项 |\n"
            "| --- | --- | --- |\n"
            "| 合外力做功 $W_{\\text{合}}$ | $\\Delta E_k = \\frac{1}{2}mv_2^2 - \\frac{1}{2}mv_1^2$ | 适用于直线、曲线、变力多过程 |\n"
            "| 除重力/弹力外其他力做功 $W_{\\text{其他}}$ | $\\Delta E_{\\text{机}}$ | $W_{\\text{其他}}=0$ 时机械能守恒 |\n"
            "| 一对滑动摩擦力做功 | 产生内能 $Q = f \\cdot s_{\\text{相对}}$ | 必须用**相对路程**而非对地位移 |\n"
            "| 机车恒定功率启动 | $P = Fv$，最大速度 $v_m = \\frac{P}{f}$ | 加速过程牵引力做功用 $W=Pt$ |\n"
        ),
    },
    {
        "title": "高中物理：静电场图像、电容器动态分析与电学实验",
        "resource_type": "lecture",
        "subject": "physics",
        "province_code": "JS",
        "chapter_no": 7,
        "source_origin": "新课标名师精编讲义（必修三）",
        "knowledge_tags": "电场强度与电势,电容器动态分析,伏安法与测电动势内阻",
        "description": "打通 φ-x / E-x 图像物理意义、平行板电容器 U 不变/Q 不变判据及高考电学实验设计。",
        "text": (
            "# 静电场与恒定电流实验\n\n"
            "## 一、静电场与电容器核心结论\n\n"
            "| 考点 | 公式与结论 | 高频考法 |\n"
            "| --- | --- | --- |\n"
            "| $\\varphi-x$ 图像 | 切线斜率大小等于场强 $E = \\left|\\frac{\\Delta\\varphi}{\\Delta x}\\right|$ | 沿电场线方向电势降低最快 |\n"
            "| 电容器动态 | $C=\\frac{\\varepsilon_r S}{4\\pi kd}=\\frac{Q}{U}$；$Q$ 不变时 $E=\\frac{4\\pi kQ}{\\varepsilon_r S}$ 与 $d$ 无关 | 先区分“接电源（$U$ 恒定）”还是“断开（$Q$ 恒定）” |\n"
            "| 伏安法内外接 | 口诀：**大内偏大，小外偏小** | 临界判断 $R_x > \\sqrt{R_A R_V}$ 用内接 |\n"
            "| 测电源 $E,r$ | $U = E - Ir$，$U-I$ 纵截距为 $E$，斜率绝对值为 $r$ | 电流表相对电源外接时 $E_{\\text{测}}<E_{\\text{真}},\\ r_{\\text{测}}<r_{\\text{真}}$ |\n"
        ),
    },
    {
        "title": "高中物理：理想气体、机械波、全反射与光电效应速通",
        "resource_type": "lecture",
        "subject": "physics",
        "province_code": "BJ",
        "chapter_no": 10,
        "source_origin": "新课标名师精编讲义（选必三）",
        "knowledge_tags": "理想气体状态方程,机械波图像,光的折射全反射,光电效应与核反应",
        "description": "高三高性价比拿分板块全汇总：气体液柱压强、同侧法判波传播、爱因斯坦光电效应方程。",
        "text": (
            "# 热学、机械波、光学与近代物理\n\n"
            "## 一、选修高频必拿分公式\n\n"
            "| 板块 | 核心公式 | 避坑要点 |\n"
            "| --- | --- | --- |\n"
            "| 理想气体 | $\\frac{pV}{T}=C$；热力学第一定律 $\\Delta U = Q + W$ | 温度必须换算为开尔文 $T=t+273\\,\\text{K}$ |\n"
            "| 机械波 | $v = \\frac{\\lambda}{T} = \\lambda f$ | 区分波形图（$y-x$）与振动图（$y-t$），质点不随波迁移 |\n"
            "| 几何光学 | $n = \\frac{\\sin i}{\\sin r} = \\frac{c}{v}$，全反射临界角 $\\sin C = \\frac{1}{n}$ | 必须从光密介质射向光疏介质且 $i \\ge C$ |\n"
            "| 光电效应 | $E_{km} = h\\nu - W_0 = eU_c$ | 遏止电压 $U_c$ 只与频率 $\\nu$ 有关，与光强无关 |\n"
        ),
    },
    # ---- 高中化学缺失 7 章（1, 2, 3, 4, 8, 9, 10）----
    {
        "title": "高中化学：物质的量 NA 陷阱、离子方程式与氧化还原配平",
        "resource_type": "lecture",
        "subject": "chemistry",
        "province_code": "ALL",
        "chapter_no": 1,
        "source_origin": "新课标名师精编讲义（必修一）",
        "knowledge_tags": "阿伏加德罗常数,离子方程式正误,氧化还原配平",
        "description": "汇总高考选择题 $N_A$ 八大常设陷阱、离子共存条件与氧化还原电子守恒配平法。",
        "text": (
            "# 物质的量、离子反应与氧化还原\n\n"
            "## 一、$N_A$ 选择题高频陷阱排查表\n\n"
            "| 陷阱类别 | 典型错例 | 正确理解 |\n"
            "| --- | --- | --- |\n"
            "| 标况状态 | 标况下 $22.4\\,\\text{L}$ $\\text{H}_2\\text{O}$ / $\\text{SO}_3$ / $\\text{CCl}_4$ | 标况下非气体，不能用 $V_m=22.4\\,\\text{L/mol}$ |\n"
            "| 弱电解质与水解 | $1\\,\\text{L}$ $1\\,\\text{mol/L}$ $\\text{CH}_3\\text{COONa}$ 含 $\\text{CH}_3\\text{COO}^-$ 为 $N_A$ | 水解消耗，实际离子数 $< N_A$ |\n"
            "| 可逆反应 | $1\\,\\text{mol}$ $\\text{N}_2$ 与 $3\\,\\text{mol}$ $\\text{H}_2$ 充分反应生成 $2N_A$ 个 $\\text{NH}_3$ | 可逆反应转化率 $<100\\%$ |\n"
            "| 氧化还原电子转移 | $1\\,\\text{mol}$ $\\text{Cl}_2$ 通入水中转移电子 $N_A$ | $\\text{Cl}_2+\\text{H}_2\\text{O}$ 可逆；与过量 $\\text{NaOH}$ 歧化才转移 $N_A$ |\n"
        ),
    },
    {
        "title": "高中化学：钠铁氯转化关系与无机工艺流程除杂大题",
        "resource_type": "lecture",
        "subject": "chemistry",
        "province_code": "GD",
        "chapter_no": 2,
        "source_origin": "新课标名师精编讲义（必修一）",
        "knowledge_tags": "铁三角转化,氯气性质与制备,无机工艺流程除杂",
        "description": "拆解工业流程图浸出率提升、氧化剂选择（H2O2/NaClO）与调 pH 沉淀 Fe3+ 标准答题话术。",
        "text": (
            "# 钠、铁、氯化合物与无机工艺流程\n\n"
            "## 一、工艺流程高频答题模板\n\n"
            "| 流程环节 | 常见设问 | 高考标准采分点 |\n"
            "| --- | --- | --- |\n"
            "| 原料预处理 | 粉碎/研磨、适当升温、搅拌 | 增大接触面积，加快浸出速率，提高原料浸出率 |\n"
            "| 氧化除铁 | 为何加 $\\text{H}_2\\text{O}_2$ 或通 $\\text{Cl}_2$？ | 将 $\\text{Fe}^{2+}$ 氧化为 $\\text{Fe}^{3+}$ 便于调 pH 沉淀，且 $\\text{H}_2\\text{O}_2$ 不引入新杂质 |\n"
            "| 调 pH 除杂 | 选用试剂原则 | 消耗 $\\text{H}^+$ 且不引入新杂质（如除 $\\text{Cu}^{2+}$ 液中 $\\text{Fe}^{3+}$ 用 $\\text{CuO}/\\text{Cu(OH)}_2$） |\n"
            "| 结晶分离 | 蒸发浓缩、冷却结晶 vs 蒸发结晶 | 溶解度受温度影响大或带结晶水用“冷却结晶”，反之（如 $\\text{NaCl}$）用蒸发结晶 |\n"
        ),
    },
    {
        "title": "高中化学：元素周期律推断与化学键判断手册",
        "resource_type": "lecture",
        "subject": "chemistry",
        "province_code": "SD",
        "chapter_no": 3,
        "source_origin": "新课标名师精编讲义（必修一）",
        "knowledge_tags": "元素推断,金属性非金属性比较,化学键与电子式",
        "description": "梳理短周期特征成键数秒推元素、微粒半径比较口诀与氢化物稳定性/沸点区别。",
        "text": (
            "# 物质结构与元素周期律\n\n"
            "## 一、高考高频比较规律\n\n"
            "| 比较维度 | 判断标准 | 经典易错陷阱 |\n"
            "| --- | --- | --- |\n"
            "| 微粒半径 | 一看电子层（层多径大）；二看核电荷（层同序大径小） | $\\text{O}^{2-} > \\text{F}^- > \\text{Na}^+ > \\text{Mg}^{2+} > \\text{Al}^{3+}$ |\n"
            "| 非金属性 | 最高价含氧酸酸性、简单氢化物**热稳定性** | 氢化物**沸点**看氢键/范德华力，不能证明非金属性！ |\n"
            "| 短周期成键数 | $\\text{H/F/Cl}$ 1键，$\\text{O/S}$ 2键，$\\text{N/P}$ 3键，$\\text{C/Si}$ 4键 | 含 $-1$ 价阴离子时成键数减 1，含 $+1$ 价阳离子时加 1 |\n"
        ),
    },
    {
        "title": "高中化学：硫氮转化、盖斯定律与键能焓变计算",
        "resource_type": "lecture",
        "subject": "chemistry",
        "province_code": "ZJ",
        "chapter_no": 4,
        "source_origin": "新课标名师精编讲义（必修二）",
        "knowledge_tags": "浓硫酸与硝酸性质,盖斯定律,键能与焓变",
        "description": "系统梳理 SO2 漂白/还原性区别、硝酸氧化性计算及盖斯定律热化学方程式书写规范。",
        "text": (
            "# 硫、氮化合物与化学反应能量\n\n"
            "## 一、核心原理与计算公式\n\n"
            "| 考点 | 核心公式 / 性质 | 失分警示 |\n"
            "| --- | --- | --- |\n"
            "| 键能算焓变 | $\\Delta H = \\sum E(\\text{反应物断键}) - \\sum E(\\text{生成物成键})$ | 注意 $1\\,\\text{mol}$ 白磷 $\\text{P}_4$ 含 $6\\,\\text{mol}$ $\\text{P-P}$ 键，$\\text{SiO}_2$ 含 $4\\,\\text{mol}$ $\\text{Si-O}$ 键 |\n"
            "| 盖斯定律 | 反应热只与始态和终态有关，与途径无关 | 方程式乘倍数或逆写时，$\\Delta H$ 必须同步乘倍数或变号 |\n"
            "| $\\text{SO}_2$ 性质 | 使品红褪色（漂白性）；使酸性 $\\text{KMnO}_4$、溴水褪色（还原性） | $\\text{SO}_2$ 通入 $\\text{BaCl}_2$ 溶液**不产生沉淀** |\n"
        ),
    },
    {
        "title": "高中化学：杂化轨道 VSEPR 模型与晶胞密度计算通法",
        "resource_type": "lecture",
        "subject": "chemistry",
        "province_code": "JS",
        "chapter_no": 8,
        "source_origin": "新课标名师精编讲义（选必二）",
        "knowledge_tags": "杂化轨道与VSEPR,氢键与分子极性,晶胞均摊与密度计算",
        "description": "一站式搞定第一电离能反常、价层电子对互斥构型速算、晶胞均摊与密度单位换算。",
        "text": (
            "# 原子结构、分子构型与晶体计算\n\n"
            "## 一、物质结构必背公式表\n\n"
            "| 考点 | 公式 / 规律 | 高频实例 |\n"
            "| --- | --- | --- |\n"
            "| 第一电离能反常 | 第 IIA 族 $>$ 第 IIIA 族；第 VA 族 $>$ 第 VIA 族 | $\\text{Be}>\\text{B}$，$\\text{N}>\\text{O}$，$\\text{Mg}>\\text{Al}$，$\\text{P}>\\text{S}$ |\n"
            "| 键角排斥规律 | 孤对-孤对 $>$ 孤对-成键 $>$ 成键-成键 | $\\text{CH}_4(109^\\circ28') > \\text{NH}_3(107^\\circ) > \\text{H}_2\\text{O}(105^\\circ)$ |\n"
            "| 晶胞均摊法 | 顶点 $\\frac{1}{8}$，棱上 $\\frac{1}{4}$，面上 $\\frac{1}{2}$，体内 $1$ | 面心立方（FCC）每个晶胞含 $4$ 个原子 |\n"
            "| 晶胞密度 | $\\rho = \\frac{Z \\cdot M}{N_A \\cdot a^3 \\times 10^{-30}}\\,\\text{g/cm}^3$（$a$ 单位 $\\text{pm}$） | $1\\,\\text{pm} = 10^{-10}\\,\\text{cm}$，$1\\,\\text{nm} = 10^{-7}\\,\\text{cm}$ |\n"
        ),
    },
    {
        "title": "高中化学：有机官能团转化网络、同分异构体与合成路线",
        "resource_type": "lecture",
        "subject": "chemistry",
        "province_code": "ZJ",
        "chapter_no": 9,
        "source_origin": "新课标名师精编讲义（选必三）",
        "knowledge_tags": "官能团性质与转化,限定条件同分异构体,有机合成路线设计",
        "description": "打通不饱和度计算、限定条件同分异构体定性定量计数及逆合成分析模板。",
        "text": (
            "# 有机化学基础与合成推断\n\n"
            "## 一、核心转化与推断要点\n\n"
            "| 官能团 / 反应 | 特征现象或条件 | 高考核心考点 |\n"
            "| --- | --- | --- |\n"
            "| 不饱和度 $\\Omega$ | $\\Omega = \\frac{2C+2+N-H-X}{2}$ | 苯环 $\\Omega=4$，双键/羰基/单环 $\\Omega=1$，三键 $\\Omega=2$ |\n"
            "| 卤代烃水解 vs 消去 | $\\text{NaOH}$ 水溶液加热（取代水解）；$\\text{NaOH}$ 醇溶液加热（消去成烯） | 消去需邻位碳上有 $\\text{H}$ |\n"
            "| 酚羟基鉴定 | 遇 $\\text{FeCl}_3$ 溶液显紫色；与 $\\text{Na}_2\\text{CO}_3$ 反应不放 $\\text{CO}_2$ | 限定同分异构体常考“苯环上二/三取代 + 核磁氢谱峰数” |\n"
        ),
    },
    {
        "title": "高中化学：综合实验探究、气体除杂与滴定误差分析",
        "resource_type": "lecture",
        "subject": "chemistry",
        "province_code": "BJ",
        "chapter_no": 10,
        "source_origin": "新课标名师精编讲义（高三综合）",
        "knowledge_tags": "气体制备除杂,滴定误差分析,异常实验现象探究",
        "description": "聚焦北京与新高考实验探究控制变量逻辑、常见气体除杂试剂与酸碱/氧化还原滴定误差。",
        "text": (
            "# 化学实验综合探究与定量分析\n\n"
            "## 一、实验高频核心结论\n\n"
            "| 实验主题 | 核心逻辑 / 操作 | 规范作答要点 |\n"
            "| --- | --- | --- |\n"
            "| 气体除杂与干燥 | **先除杂后干燥**；$\\text{Cl}_2$ 除 $\\text{HCl}$ 用饱和食盐水，$\\text{CO}_2$ 除 $\\text{HCl}$ 用饱和 $\\text{NaHCO}_3$ | 防止气体从溶液中带出水蒸气未除去 |\n"
            "| 滴定误差分析 | $c_{\\text{待}} = \\frac{c_{\\text{标}} \\cdot V_{\\text{标}}}{V_{\\text{待}}}$ | 读数“仰大俯小”：滴定前仰视、滴定后俯视导致 $V_{\\text{标}}$ 偏小，结果偏低 |\n"
            "| 异常现象探究 | 控制变量法设计对照实验 | 写明：取等量试剂，仅改变单一变量（浓度/pH/温度/离子），观察对应现象 |\n"
        ),
    },
]
