"""
ZhiXu AI Modular Skill System (`backend/skills/*/SKILL.md` + Specialist Subagents).

Follows the LearnHarness (`demo-builder.ts` / `extraction.ts`) and modern `SKILL.md`
architecture (`dimgouso/science-sim-author`, `mathifylabs/ManimAgentPrompts`,
`adithya-s-k/manim_skill`):
  - Skills are real inspectable `SKILL.md` files on disk with YAML frontmatter.
  - `SkillRegistry` discovers and loads skill instructions on-demand.
  - Specialist subagents (`sim_builder`, `video_director`, `knowledge_extractor`)
    run a `write -> verify -> self-heal` loop before delivering artifacts.
"""
