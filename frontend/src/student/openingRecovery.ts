interface OpeningSnapshot {
  phase: string
  current_node_id: string
  extracted_at: string | null
  plan: { nodes?: unknown[]; edges?: unknown[]; share_source?: unknown }
  evidence?: { total_records: number }
  turns?: { role: string; mode: string; widget: unknown }[]
}

// Mirror _can_generate_opening using session detail fields. Only a deferred
// question can start automatically. A persisted failure needs an explicit click.
export function openingState(session: OpeningSnapshot) {
  const { phase, current_node_id, extracted_at, plan, evidence, turns } = session
  if (
    (phase !== 'probing' && phase !== 'teaching') ||
    current_node_id || extracted_at || evidence?.total_records !== 0 ||
    !plan || typeof plan !== 'object' || Array.isArray(plan) ||
    plan.share_source ||
    (plan.nodes !== undefined && (!Array.isArray(plan.nodes) || plan.nodes.length > 0)) ||
    (plan.edges !== undefined && (!Array.isArray(plan.edges) || plan.edges.length > 0)) ||
    !Array.isArray(turns) || turns[0]?.role !== 'user'
  ) return null

  if (turns.length === 1) return 'deferred'
  const reply = turns[1]
  if (turns.length !== 2 || reply?.role !== 'assistant' || reply.widget !== null) return null
  return reply.mode === 'unconfigured' || reply.mode === 'llm_error' ? reply.mode : null
}

// Reopened lessons have no navigation state. Omit the flag there so the
// server can reuse the saved choice, including a pinned item or an opt-out.
export function openingVaultChoice(paused: boolean, initialVaultActive?: boolean) {
  return paused ? false : initialVaultActive
}
