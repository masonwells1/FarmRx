import type { GrainWorkspace } from './grain'
import { inputAmount } from './decimal'

export interface ElevatorCost {
  farm_id: string
  elevator_key: string
  // A reset keeps its timestamp so a second device cannot replay an older edit.
  cost_per_bushel: number | null
  updated_at: string
}

// Match save_grain_elevator_cost. Preserve location, punctuation and non-ASCII characters.
export function elevatorKey(name: string) {
  return name.replace(/[\t-\r ]+/g, ' ').replace(/^ | $/g, '').replace(/[A-Z]/g, char => char.toLowerCase())
}

export function elevatorCost(workspace: GrainWorkspace, name: string) {
  const key = elevatorKey(name)
  return workspace.grain_elevator_costs?.find(row => row.farm_id === workspace.fields.farm.id && row.elevator_key === key)
}

export function withElevatorCost(workspace: GrainWorkspace, saved: ElevatorCost): GrainWorkspace {
  if (saved.farm_id !== workspace.fields.farm.id) return workspace
  const others = (workspace.grain_elevator_costs ?? []).filter(row => row.elevator_key !== saved.elevator_key)
  return { ...workspace, grain_elevator_costs: [...others, saved] }
}

export function validateElevatorCost(key: string, cost: number | null) {
  if (!key || key.length > 200 || key !== elevatorKey(key) ||
      (cost !== null && inputAmount(String(cost), 6, 999999.999999) !== cost)) throw new Error('ELEVATOR_COST_INVALID')
}
