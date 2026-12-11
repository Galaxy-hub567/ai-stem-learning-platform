"""
Idempotent database initializer and seed data script.
Run from project root or backend/:
    backend/.venv/Scripts/python.exe backend/init_db.py
"""
import json
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from sqlmodel import Session, select

from app.config import settings
from app.database import create_db_and_tables, engine
from app.models import ProvinceProfile, Question, Quiz, Resource, User


PROVINCES = [
    {
        "code": "ALL",
        "name": "全国通用（标准课标）",
        "exam_mode": "普通高中新课标通用",
        "textbook_version": "人教版通用",
        "math_style": "注重基础概念辨析、常规计算与综合应用均衡考查。",
        "physics_style": "覆盖力学、电磁学核心规律与经典实验，强调规范受力与能量分析。",
        "chemistry_style": "涵盖基本原理、元素化合物、反应速率平衡与实验探究。",
        "high_freq_topics": {
            "math": ["函数与导数", "数列", "立体几何", "圆锥曲线", "概率统计"],
            "physics": ["牛顿运动定律", "动能定理与能量守恒", "电场与磁场", "电磁感应", "动量守恒"],
            "chemistry": ["化学平衡", "电化学", "水溶液离子平衡", "有机合成", "化学实验"],
        },
    },
    {
        "code": "GD",
        "name": "广东省",
        "exam_mode": "新高考 I 卷（3+1+2，物理/化学自主命题）",
        "textbook_version": "人教 A 版数学 / 人教版物理化学",
        "math_style": "数学使用新高考 I 卷，多选题容错率低，压轴导数与新定义综合性强，重思维灵活性与计算量。",
        "physics_style": "广东物理自主命题，情境贴近科技与生活实例，计算题重多过程运动与电磁复合场。",
        "chemistry_style": "广东化学自主命题，工艺流程与反应原理（Kp、速率方程）结合紧密，实验探究题分值高。",
        "high_freq_topics": {
            "math": ["导数含参讨论", "新定义数列", "解析几何定值问题", "空间向量", "独立性检验与分布列"],
            "physics": ["多过程动力学", "带电粒子在复合场运动", "电磁感应双杆模型", "力学创新实验"],
            "chemistry": ["化工工艺流程", "压强平衡常数 Kp", "电化学膜电池", "滴定实验分析"],
        },
    },
    {
        "code": "ZJ",
        "name": "浙江省",
        "exam_mode": "新高考 I 卷数学 + 浙江选考（3+3，一年两考）",
        "textbook_version": "人教 A 版数学 / 人教版物理 / 苏教版化学",
        "math_style": "数学采用新高考 I 卷，注重结构化思维、导数放缩与圆锥曲线几何性质。",
        "physics_style": "浙江物理选考题量大、节奏快，注重物理模型拆解、动量与能量综合以及传感器/光电实验。",
        "chemistry_style": "浙江化学选考重物质结构与性质、有机推断链条和反应原理图像综合分析。",
        "high_freq_topics": {
            "math": ["函数极值与不等式证明", "圆锥曲线设而不求", "立体几何动态问题", "概率递推"],
            "physics": ["板块与传送带模型", "电磁感应与动量综合", "带电粒子边界问题", "光学与近代物理"],
            "chemistry": ["物质结构与杂化轨道", "反应原理多曲线图", "复杂有机推断", "定量实验误差分析"],
        },
    },
    {
        "code": "JS",
        "name": "江苏省",
        "exam_mode": "新高考 I 卷数学 + 江苏选择考（3+1+2）",
        "textbook_version": "苏教版数学 / 人教版物理 / 苏教版化学",
        "math_style": "数学采用新高考 I 卷，江苏考生重代数变形与压轴题深度推导，导数和解析几何要求高。",
        "physics_style": "江苏物理自主命题，力学与电磁学综合难度较高，重图像法、微元思想与临界条件分析。",
        "chemistry_style": "江苏化学自主命题，实验方案设计、物质制备流程和反应机理图题型特色鲜明。",
        "high_freq_topics": {
            "math": ["导数极值点偏移", "数列放缩", "圆锥曲线非对称韦达", "条件概率"],
            "physics": ["临界极值动力学", "图像与微元分析", "电磁场组合轨迹", "电学测电阻创新实验"],
            "chemistry": ["催化反应机理图", "多步制备实验流程", "溶度积 Ksp 计算", "有机合成路线设计"],
        },
    },
    {
        "code": "SD",
        "name": "山东省",
        "exam_mode": "新高考 I 卷数学 + 山东等级考（3+3）",
        "textbook_version": "人教 A/B 版数学 / 鲁科版物理化学",
        "math_style": "数学采用新高考 I 卷，基础题稳、中档题综合强、压轴题重逻辑推理与创新情境。",
        "physics_style": "山东物理等级考情境新颖，计算量较大，常考圆周运动临界、天体、粒子磁场偏转与动量。",
        "chemistry_style": "山东化学等级考极重反应机理、多重平衡定量计算（分布分数图像）与新型电化学装置。",
        "high_freq_topics": {
            "math": ["三角恒等变换与解三角形", "导数零点个数", "立体几何外接球", "正态分布与回归"],
            "physics": ["圆周与平抛临界", "动量守恒碰撞模型", "磁场动态圆分析", "热学气体状态方程"],
            "chemistry": ["分布分数与对数图像", "多重化学平衡计算", "双极膜电化学", "有机机理推断"],
        },
    },
    {
        "code": "BJ",
        "name": "北京市",
        "exam_mode": "北京自主命题（3+3）",
        "textbook_version": "人教 A/B 版数学 / 人教版物理化学",
        "math_style": "北京数学自主命题，重数学本质理解与开放性/结构不良题，第 21 题常考离散新定义证明。",
        "physics_style": "北京物理自主命题，极重物理思想方法、量纲/估算、科学探究与论述说理题。",
        "chemistry_style": "北京化学自主命题，极重“证据推理与实验探究”，强调用控制变量法解释实验异常现象。",
        "high_freq_topics": {
            "math": ["新定义集合与数列证明", "函数性质综合", "解析几何结构化表达", "统计与决策"],
            "physics": ["物理模型建构与说理", "能量与动量守恒", "电磁感应微观解释", "探究性实验设计"],
            "chemistry": ["异常实验现象探究", "氧化还原与电化学调控", "化学平衡影响因素实证", "工业绿色化学"],
        },
    },
    {
        "code": "SH",
        "name": "上海市",
        "exam_mode": "上海自主命题（3+3，春/秋考）",
        "textbook_version": "沪教版数学物理化学",
        "math_style": "上海数学自主命题，填空题占比高且重精准度，压轴题常结合新定义函数、数列与集合性质。",
        "physics_style": "上海物理等级考重基础概念精准辨析、实验数据处理与规范公式推导。",
        "chemistry_style": "上海化学等级考题型紧凑，重基本原理应用、化学计算与有机结构性质推断。",
        "high_freq_topics": {
            "math": ["函数与方程", "不等式与最值", "向量与解析几何", "数列极限与新定义"],
            "physics": ["受力平衡与牛顿定律", "电路动态分析", "气体实验定律", "电磁感应基础综合"],
            "chemistry": ["化学平衡移动与计算", "电解质溶液 pH", "常见元素及化合物", "有机官能团转化"],
        },
    },
]


SEED_USERS = [
    {
        "id": "teacher_1",
        "username": "teacher_zhang",
        "display_name": "张老师（高中数理化教研）",
        "role": "teacher",
        "province_code": "ALL",
        "grade": "高三",
    },
    {
        "id": "student_a",
        "username": "lin_gd",
        "display_name": "林同学（广东·高三）",
        "role": "student",
        "province_code": "GD",
        "grade": "高三",
    },
    {
        "id": "student_b",
        "username": "chen_zj",
        "display_name": "陈同学（浙江·高三）",
        "role": "student",
        "province_code": "ZJ",
        "grade": "高三",
    },
    {
        "id": "student_c",
        "username": "wang_bj",
        "display_name": "王同学（北京·高二）",
        "role": "student",
        "province_code": "BJ",
        "grade": "高二",
    },
]


def seed_all(target_engine=None) -> None:
    settings.upload_path.mkdir(parents=True, exist_ok=True)
    settings.export_path.mkdir(parents=True, exist_ok=True)
    eng = target_engine or engine
    create_db_and_tables(eng)

    with Session(eng) as session:
        # 1. Provinces
        for p in PROVINCES:
            if not session.get(ProvinceProfile, p["code"]):
                session.add(
                    ProvinceProfile(
                        code=p["code"],
                        name=p["name"],
                        exam_mode=p["exam_mode"],
                        textbook_version=p["textbook_version"],
                        math_style=p["math_style"],
                        physics_style=p["physics_style"],
                        chemistry_style=p["chemistry_style"],
                        high_freq_topics_json=json.dumps(p["high_freq_topics"], ensure_ascii=False),
                    )
                )
        session.commit()

        # 2. Users
        for u in SEED_USERS:
            if not session.get(User, u["id"]):
                session.add(User(**u))
        session.commit()

        # 3. Sample study resources (only if resources table is empty)
        existing_res = session.exec(select(Resource)).first()
        if not existing_res:
            sample_files = [
                (
                    "高中数学：导数在单调性与极值中的应用讲义",
                    "lecture",
                    "math",
                    "GD",
                    "导数,函数单调性,极值与最值,含参讨论",
                    "新高考 I 卷核心高频专题讲义，含易错点与恒成立求解策略。",
                    PROJECT_ROOT / "sample_data" / "math_derivatives.md",
                ),
                (
                    "高中物理：牛顿运动定律与动能定理综合讲义",
                    "lecture",
                    "physics",
                    "ZJ",
                    "牛顿第二定律,板块模型,动能定理,机械能守恒",
                    "覆盖动力学多过程与功能关系核心模型，附高考大题规范步骤。",
                    PROJECT_ROOT / "sample_data" / "physics_mechanics.md",
                ),
                (
                    "高中化学：化学反应速率与化学平衡专题笔记",
                    "lecture",
                    "chemistry",
                    "SD",
                    "化学反应速率,化学平衡,勒夏特列原理,平衡常数Kp",
                    "聚焦速率影响因素、平衡判据与压强平衡常数 Kp 计算。",
                    PROJECT_ROOT / "sample_data" / "chemistry_equilibrium.md",
                ),
            ]
            for title, rtype, sub, prov, tags, desc, path in sample_files:
                text = path.read_text(encoding="utf-8") if path.exists() else desc
                session.add(
                    Resource(
                        teacher_id="teacher_1",
                        title=title,
                        resource_type=rtype,
                        subject=sub,
                        province_code=prov,
                        knowledge_tags=tags,
                        description=desc,
                        original_filename=path.name,
                        extracted_text=text,
                    )
                )

            # External blog & video curated resources
            curated_links = [
                Resource(
                    teacher_id="teacher_1",
                    title="【拓展视频】高中数学导数含参单调性分类讨论通法精讲",
                    resource_type="video",
                    subject="math",
                    province_code="ALL",
                    knowledge_tags="导数,函数单调性,含参讨论",
                    description="系统梳理一次/二次导函数零点分类讨论画图法，适合错题巩固后观看。",
                    source_url="https://www.bilibili.com/v/knowledge/",
                ),
                Resource(
                    teacher_id="teacher_1",
                    title="【知识博客】物理板块与传送带临界条件全解",
                    resource_type="blog",
                    subject="physics",
                    province_code="ZJ",
                    knowledge_tags="牛顿第二定律,板块模型,动能定理",
                    description="通过受力分析与 v-t 图像快速判定共速临界点与相对位移计算。",
                    source_url="https://zhuanlan.zhihu.com/",
                ),
                Resource(
                    teacher_id="teacher_1",
                    title="【拓展视频】新高考化学压强平衡常数 Kp 三段式速算技巧",
                    resource_type="video",
                    subject="chemistry",
                    province_code="GD",
                    knowledge_tags="化学平衡,平衡常数Kp",
                    description="结合广东与山东近年真题拆解分压计算与等效平衡易错坑。",
                    source_url="https://www.bilibili.com/v/knowledge/",
                ),
            ]
            for link_res in curated_links:
                session.add(link_res)
            session.commit()

        # 4. Seed 3 published high-school STEM demo quizzes (Math/GD, Physics/ZJ, Chemistry/SD)
        # Idempotent per subject so all 3 subjects work out-of-the-box for quiz & adaptive modes.
        demo_specs = [
            {
                "subject": "math",
                "province_code": "GD",
                "title": "广东新高考 I 卷 · 高中数学导数与单调性示范测验",
                "questions": [
                    dict(
                        q_type="mcq",
                        stem="已知函数 $f(x) = e^x - 2x$，则 $f'(x)$ 等于（  ）",
                        options=["$e^x - 2$", "$e^x + 2$", "$xe^{x-1} - 2$", "$e^x - 2x$"],
                        answer="A",
                        rubric=[],
                        explanation="根据基本初等函数求导公式，$(e^x)' = e^x$，$(2x)' = 2$，故 $f'(x) = e^x - 2$。",
                        knowledge_point="导数",
                        difficulty=1,
                        max_score=5.0,
                    ),
                    dict(
                        q_type="mcq",
                        stem="关于可导函数 $f(x)$ 在 $x_0$ 处取得极值的条件，下列说法正确的是（  ）",
                        options=[
                            "$f'(x_0)=0$ 是 $f(x)$ 在 $x_0$ 处取极值的充要条件",
                            "$f'(x_0)=0$ 是 $f(x)$ 在 $x_0$ 处取极值的必要不充分条件",
                            "若 $f(x)$ 在 $(a,b)$ 上单调递增，则必有 $f'(x)>0$ 恒成立",
                            "$f(x)=x^3$ 在 $x=0$ 处取得极小值",
                        ],
                        answer="B",
                        rubric=[],
                        explanation="例如 $f(x)=x^3$ 满足 $f'(0)=0$ 但 $x=0$ 处两侧导数同正无极值，故 $f'(x_0)=0$ 仅为必要不充分条件。",
                        knowledge_point="极值与最值",
                        difficulty=2,
                        max_score=5.0,
                    ),
                    dict(
                        q_type="mcq",
                        stem="若函数 $f(x) = x^3 - 3ax + 1$ 在区间 $(1, +\\infty)$ 上单调递增，则实数 $a$ 的取值范围是（  ）",
                        options=["$a < 1$", "$a \\le 1$", "$a \\ge 1$", "$a > 1$"],
                        answer="B",
                        rubric=[],
                        explanation="求导得 $f'(x)=3x^2-3a$。在 $(1,+\\infty)$ 单调递增需 $f'(x) \\ge 0$ 恒成立，即 $a \\le x^2$ 在 $(1,+\\infty)$ 恒成立，故 $a \\le 1$。",
                        knowledge_point="含参讨论",
                        difficulty=3,
                        max_score=5.0,
                    ),
                    dict(
                        q_type="short",
                        stem="已知函数 $f(x) = \\ln x - ax$（$x > 0$），试按实数 $a$ 的取值分类讨论 $f(x)$ 的单调区间。",
                        options=[],
                        answer="当 $a \\le 0$ 时，$f(x)$ 在 $(0,+\\infty)$ 上单调递增；当 $a > 0$ 时，$f(x)$ 在 $(0, \\frac{1}{a})$ 上单调递增，在 $(\\frac{1}{a}, +\\infty)$ 上单调递减。",
                        rubric=[
                            {"step": "正确写出定义域 $x>0$ 并求导得 $f'(x)=\\frac{1}{x}-a=\\frac{1-ax}{x}$", "points": 3},
                            {"step": "讨论 $a \\le 0$ 情况：恒有 $f'(x)>0$，得出 $(0,+\\infty)$ 单调递增", "points": 3},
                            {"step": "讨论 $a > 0$ 情况：求出零点 $x=\\frac{1}{a}$ 并准确写出增区间与减区间", "points": 4},
                        ],
                        explanation="含参单调性讨论核心在于明确定义域，通分后比较分子零点与定义域端点的位置关系。",
                        knowledge_point="含参讨论",
                        difficulty=3,
                        max_score=10.0,
                    ),
                ],
            },
            {
                "subject": "physics",
                "province_code": "ZJ",
                "title": "浙江选考 · 高中物理牛顿运动定律与动能定理示范测验",
                "questions": [
                    dict(
                        q_type="mcq",
                        stem="关于惯性与牛顿运动定律，下列说法正确的是（  ）",
                        options=[
                            "物体速度越大，其惯性越大",
                            "质量是物体惯性大小的唯一量度",
                            "作用力与反作用力作用在同一物体上可以相互抵消",
                            "物体加速度向上时一定处于失重状态",
                        ],
                        answer="B",
                        rubric=[],
                        explanation="惯性仅由质量决定，与速度无关；作用力与反作用力作用在两个物体上；加速度向上为超重。",
                        knowledge_point="牛顿第二定律",
                        difficulty=1,
                        max_score=5.0,
                    ),
                    dict(
                        q_type="mcq",
                        stem="轻弹簧上端固定、下端挂一质量为 $m$ 的小球处于静止。若在某一瞬间剪断连接小球与下方另一等质量小球的细绳，剪断瞬间上方小球的加速度大小为（  ）",
                        options=["$0$", "$\\frac{1}{2}g$", "$g$", "$2g$"],
                        answer="C",
                        rubric=[],
                        explanation="剪断前弹簧弹力 $F=2mg$；剪断细绳瞬间弹簧弹力不能突变仍为 $2mg$，上方小球合力 $F-mg=mg$，故 $a=g$。",
                        knowledge_point="牛顿第二定律",
                        difficulty=2,
                        max_score=5.0,
                    ),
                    dict(
                        q_type="mcq",
                        stem="质量为 $m$ 的物块以初速度 $v_0$ 冲上倾角为 $\\theta$ 的粗糙斜面，最大滑行距离为 $L$，动摩擦因数为 $\\mu$。此过程中克服摩擦力产生的内能为（  ）",
                        options=[
                            "$\\mu mg L$",
                            "$\\mu mg L \\cos\\theta$",
                            "$mg L \\sin\\theta$",
                            "$\\frac{1}{2}mv_0^2$",
                        ],
                        answer="B",
                        rubric=[],
                        explanation="斜面上滑动摩擦力 $f = \\mu N = \\mu mg \\cos\\theta$，相对位移为 $L$，故生热 $Q = fL = \\mu mg L \\cos\\theta$。",
                        knowledge_point="动能定理",
                        difficulty=3,
                        max_score=5.0,
                    ),
                    dict(
                        q_type="short",
                        stem="质量 $m = 2\\,\\text{kg}$ 的物块静止在动摩擦因数 $\\mu = 0.2$ 的水平面上，现施加水平恒力 $F = 10\\,\\text{N}$ 作用距离 $s = 5\\,\\text{m}$ 后撤去（$g = 10\\,\\text{m/s}^2$）。求撤去 $F$ 瞬间物块的速度大小，以及撤去后物块还能滑行的距离。",
                        options=[],
                        answer="撤去 $F$ 瞬间速度 $v = \\sqrt{30}\\,\\text{m/s} \\approx 5.48\\,\\text{m/s}$；撤去后还能滑行 $s_2 = 7.5\\,\\text{m}$。",
                        rubric=[
                            {"step": "求出滑动摩擦力 $f = \\mu mg = 4\\,\\text{N}$", "points": 2},
                            {"step": "对前 $5\\,\\text{m}$ 列动能定理 $(F-f)s = \\frac{1}{2}mv^2$ 求得 $v=\\sqrt{30}\\,\\text{m/s}$", "points": 4},
                            {"step": "对全过程或后半程列动能定理 $Fs - f(s+s_2)=0$ 解得 $s_2=7.5\\,\\text{m}$", "points": 4},
                        ],
                        explanation="利用动能定理分阶段或全程列式可避免繁琐的时间计算，注意核对摩擦力与单位。",
                        knowledge_point="动能定理",
                        difficulty=2,
                        max_score=10.0,
                    ),
                ],
            },
            {
                "subject": "chemistry",
                "province_code": "SD",
                "title": "山东等级考 · 高中化学反应速率与化学平衡示范测验",
                "questions": [
                    dict(
                        q_type="mcq",
                        stem="对于可逆反应 $\\text{N}_2(g) + 3\\text{H}_2(g) \\rightleftharpoons 2\\text{NH}_3(g)\\ \\Delta H < 0$，加入铁触媒催化剂后，下列说法正确的是（  ）",
                        options=[
                            "只加快正反应速率，不改变逆反应速率",
                            "平衡正向移动，提高 $\\text{N}_2$ 平衡转化率",
                            "降低反应活化能，同等程度加快正逆反应速率，平衡不移动",
                            "化学平衡常数 $K$ 增大",
                        ],
                        answer="C",
                        rubric=[],
                        explanation="催化剂通过降低活化能同等程度加快正、逆反应速率，但不改变平衡状态、转化率及平衡常数 $K$。",
                        knowledge_point="化学反应速率",
                        difficulty=1,
                        max_score=5.0,
                    ),
                    dict(
                        q_type="mcq",
                        stem="在恒温恒容密闭容器中发生反应 $2\\text{SO}_2(g) + \\text{O}_2(g) \\rightleftharpoons 2\\text{SO}_3(g)$，下列物理量不再变化时，不能作为反应达到化学平衡标志的是（  ）",
                        options=[
                            "容器内混合气体的总压强",
                            "混合气体的平均相对分子质量 $\\bar{M}$",
                            "混合气体的密度 $\\rho$",
                            "$\\text{SO}_3$ 的体积分数",
                        ],
                        answer="C",
                        rubric=[],
                        explanation="该反应均为气体且恒容，气体总质量 $m$ 与容器体积 $V$ 均恒定，密度 $\\rho = m/V$ 始终不变，不能作为平衡标志。",
                        knowledge_point="化学平衡",
                        difficulty=2,
                        max_score=5.0,
                    ),
                    dict(
                        q_type="mcq",
                        stem="恒温恒压条件下向可逆反应 $2\\text{A}(g) \\rightleftharpoons \\text{B}(g) + \\text{C}(g)$ 的平衡体系中充入稀有气体 $\\text{He}$，下列说法正确的是（  ）",
                        options=[
                            "反应速率不变，平衡不移动",
                            "正逆反应速率均减小，平衡不移动",
                            "正逆反应速率均减小，平衡逆向移动",
                            "平衡常数 $K$ 减小",
                        ],
                        answer="B",
                        rubric=[],
                        explanation="恒压充入稀有气体使体积增大、各反应物浓度减小，故速率减小；由于反应前后气体计量数相等（$2 = 1 + 1$），减压平衡不移动。",
                        knowledge_point="勒夏特列原理",
                        difficulty=3,
                        max_score=5.0,
                    ),
                    dict(
                        q_type="short",
                        stem="某温度下，在恒容密闭容器中投入 $1\\,\\text{mol}\\ \\text{A}(g)$ 和 $1\\,\\text{mol}\\ \\text{B}(g)$ 发生反应 $\\text{A}(g) + \\text{B}(g) \\rightleftharpoons 2\\text{C}(g)$，达平衡时 $\\text{A}$ 的转化率为 $50\\%$，此时体系总压为 $p_0$。请列出三段式并计算该温度下的压强平衡常数 $K_p$。",
                        options=[],
                        answer="平衡时 $n(\\text{A})=0.5\\,\\text{mol},\\ n(\\text{B})=0.5\\,\\text{mol},\\ n(\\text{C})=1.0\\,\\text{mol}$，$K_p = 4$。",
                        rubric=[
                            {"step": "正确列出三段式，得到平衡物质的量 $n(\\text{A})=0.5,\\ n(\\text{B})=0.5,\\ n(\\text{C})=1.0\\,\\text{mol}$", "points": 4},
                            {"step": "正确计算各组分分压 $p(\\text{A})=p(\\text{B})=0.25p_0,\\ p(\\text{C})=0.5p_0$", "points": 3},
                            {"step": "代入 $K_p = \\frac{p^2(\\text{C})}{p(\\text{A})\\cdot p(\\text{B})}$ 准确算得 $K_p = 4$", "points": 3},
                        ],
                        explanation="反应前后气体总物质的量恒为 $2\\,\\text{mol}$，总压 $p_0$ 在表达式中恰好约去，$K_p = \\frac{(0.5)^2}{0.25 \\times 0.25} = 4$。",
                        knowledge_point="平衡常数Kp",
                        difficulty=3,
                        max_score=10.0,
                    ),
                ],
            },
        ]

        for spec in demo_specs:
            exists = session.exec(
                select(Quiz).where(Quiz.subject == spec["subject"], Quiz.title == spec["title"])
            ).first()
            if exists:
                continue
            res_row = session.exec(
                select(Resource).where(Resource.subject == spec["subject"], Resource.resource_type == "lecture")
            ).first()
            qz = Quiz(
                teacher_id="teacher_1",
                resource_id=res_row.id if res_row else None,
                title=spec["title"],
                subject=spec["subject"],
                province_code=spec["province_code"],
                status="published",
            )
            session.add(qz)
            session.commit()
            session.refresh(qz)

            for dq in spec["questions"]:
                session.add(
                    Question(
                        quiz_id=qz.id,  # type: ignore[arg-type]
                        q_type=dq["q_type"],
                        stem=dq["stem"],
                        options_json=json.dumps(dq["options"], ensure_ascii=False),
                        answer=dq["answer"],
                        rubric_json=json.dumps(dq["rubric"], ensure_ascii=False),
                        explanation=dq["explanation"],
                        knowledge_point=dq["knowledge_point"],
                        difficulty=dq["difficulty"],
                        max_score=dq["max_score"],
                    )
                )
            session.commit()


if __name__ == "__main__":
    seed_all()
    print(f"Database initialized successfully: {settings.database_url}")
