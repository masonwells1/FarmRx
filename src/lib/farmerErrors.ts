import { FIRM_OFFER_FILL_PARTIAL_SUCCESS } from '../data/firmOfferFill'
import { PRE_BASELINE_BIN_MOVEMENT_MESSAGE } from '../data/binLedger'
import { CONTRACT_REPAIR_PENDING, LOAD_RECORD_PENDING } from '../data/grain'

export const firmOfferFillPartialSuccessMessage = 'Your sale was recorded as a contract. The offer could not be marked filled — reload the page. Do not enter this contract again.'

function details(error: unknown) { const values: string[] = []; const seen = new Set<unknown>(); let current: unknown = error; while (current && !seen.has(current)) { seen.add(current); if (current instanceof Error) values.push(current.message); if (typeof current === 'object') { const row = current as { message?: unknown; code?: unknown; status?: unknown; cause?: unknown }; for (const value of [row.message, row.code, row.status]) if (typeof value === 'string' || typeof value === 'number') values.push(String(value)); current = row.cause } else break }; return values.join(' ').toLowerCase() }
/** The load save was refused because it would over-deliver its contract, which a Retry alone never fixes. */
export function isOverdeliveryRefusal(error: unknown) { return /would exceed the remaining contract bushels/.test(details(error)) }
/** Fixed UI taxonomy: technical adapter/database text never reaches a farmer. */
export function farmerError(error: unknown, action = 'save this field') {
  const message = details(error)
  if (message.includes('settings_context_changed')) return 'The selected farm changed in another tab. Reload this page before saving again.'
  if (message.includes('settings_save_still_running')) return 'Farm Rx is still saving your changes for this farm. Wait a moment and try again.'
  if (message.includes('settings_save_failed')) return 'Some changes for this farm could not be saved yet. Check the notice on that screen, then try again.'
  if (message.includes('badge_provenance_not_kept')) return 'This browser could not keep the "U of I default" badge for that cost line (its storage is full or blocked), so the line was not added. Free up space or use another browser, or add the line by hand without the badge.'
  if (message.includes('farm_rx_stale_write')) return 'This record changed in another tab or device. Reload before saving again.'
  if (/marketing_plan_settings_changed|plan checks changed/.test(message)) return 'These plan checks changed. Reload to review them before saving again.'
  if (message.includes('marketing_plan_targets_changed')) return 'Saved marketing months changed in another tab or device. Reload to review the plan before saving.'
  if (/combined marketing-plan save needs the latest farm rx update/.test(message)) return 'Update Farm Rx to save the complete marketing plan. Nothing was saved.'
  if (/grain sales or costs changed|budget costs changed|production changed|these marketing targets changed|active crop budget changed/.test(message)) return 'The crop, budget or sales changed. Reopen your plan to check the new price and bushels before saving.'
  if (message.includes('marketing_budget_changed')) return 'The active marketing budget changed in another tab or device. Reload before saving again.'
  if (message.includes('farm_rx_elevator_cost_changed')) return 'Someone changed this elevator cost. Reload to see the latest amount before saving.'
  if (message.includes('elevator_cost_invalid')) return 'Check the elevator name and enter a cost of zero or more with up to six decimal places.'
  if (message.includes('elevator_cost_unconfirmed')) return 'Could not confirm the elevator cost. Reconnect and reload to check it before saving again.'
  if (message.includes('elevator_cost_update_required')) return 'Remembering elevator costs needs the latest Farm Rx update. You can still compare bids.'
  if (action === 'save this elevator cost' && message.includes('marketing_plan_connect_required')) return 'Connect to save this elevator cost. You can still compare bids.'
  if (action === 'save this elevator cost' && message.includes('marketing_plan_sync_required')) return 'Let your pending grain changes sync before saving this elevator cost.'
  if (message.includes('marketing_plan_connect_required')) return 'Connect to the internet to save your marketing plan. Your draft is still here.'
  if (message.includes('marketing_plan_sync_required')) return 'Let your pending grain changes sync before saving this plan.'
  if (message.includes('marketing_budget_connect_required')) return 'Connect to the internet to save marketing budget settings.'
  if (message.includes('marketing_budget_sync_required')) return 'Let your pending budget saves sync before changing the marketing budget.'
  if (message.includes('marketing_budget_update_required')) return 'Update Farm Rx before saving marketing budget settings.'
  if (message.includes(FIRM_OFFER_FILL_PARTIAL_SUCCESS.toLowerCase())) return firmOfferFillPartialSuccessMessage
  if (/delivery tracking arrives with the next database update/.test(message)) return 'Delivery tracking arrives with the next database update.'
  if (/bin movements arrive with the next database update/.test(message)) return 'Bin movements arrive with the next database update.'
  if (/price finalization arrives with the next database update/.test(message)) return 'Price finalization arrives with the next database update.'
  if (/movement date must be after the latest bin baseline|dated on or before the bin's baseline/.test(message)) return PRE_BASELINE_BIN_MOVEMENT_MESSAGE
  if (/connect to the internet before recording a delivery/.test(message)) return 'Connect to the internet before recording a delivery.'
  if (/connect to the internet before using the harvest total/.test(message)) return 'Connect to the internet before using the harvest total.'
  if (/correcting a contract arrives with the next database update/.test(message)) return CONTRACT_REPAIR_PENDING
  // The earlier attempt did commit; only its response was lost. Saying "try again" would be wrong.
  if (/farm_rx_correction_already_saved/.test(message)) return 'Your earlier correction was saved. Reload the contract before making another change.'
  if (/farm_rx_contract_already_deleted/.test(message)) return 'This contract was already deleted. Reload to see the current contracts.'
  // The server never brings a deleted Field Log entry back, so trying again cannot work.
  if (/field log entry was deleted/.test(message)) return 'Someone deleted this entry, so this change was not saved. Add it again if you still need it.'
  if (/a correction must change something|a correction must name at least one field/.test(message)) return 'Nothing has changed on this contract yet.'
  if (/connect to the internet before correcting a contract/.test(message)) return 'Connect to the internet before correcting a contract.'
  if (/connect to the internet before deleting a contract/.test(message)) return 'Connect to the internet before deleting a contract.'
  // LD-1. The ticket id belongs to the ticket, not the attempt, so a reused one means the browser is
  // trying to spend one id on two different loads -- which is a bug, not a retry.
  if (/farm_rx_load_id_reused/.test(message)) return 'That ticket was already saved with different details. Reload the loads list before entering it again.'
  // The earlier void did commit; only its response was lost. Saying "try again" would be wrong.
  if (/farm_rx_load_already_voided/.test(message)) return 'This load was already voided, with a different reason. Reload to see the current record.'
  if (/recording a load arrives with the next database update/.test(message)) return LOAD_RECORD_PENDING
  if (/connect to the internet before recording a load/.test(message)) return 'Connect to the internet before recording a load.'
  if (/connect to the internet before voiding a load/.test(message)) return 'Connect to the internet before voiding a load.'
  // Each of these is decided on the server under a row lock, so a screen that offered the control can
  // still be told no -- a bin re-measured or a contract changed between this page's read and the save.
  if (/a voided load cannot be changed/.test(message)) return 'This ticket has already been voided and cannot be changed.'
  if (/a load record cannot be edited/.test(message)) return 'A saved ticket cannot be edited. Void it with a reason and record the correct one.'
  if (/say why this ticket is being voided/.test(message)) return 'Say why this ticket is being voided.'
  // The server decides this under a row lock, so a screen that offered the control can still be told
  // no -- a delivery recorded on another device between this page's read and this click.
  if (/already has delivered bushels/.test(message)) return 'A delivery has been recorded against this contract, so it can no longer be changed. Reload to see it.'
  if (/connect to the internet before filling this offer|firm offer must be filled while connected/.test(message)) return 'Connect to the internet before filling this offer.'
  if (/offline copy is too old/.test(message)) return 'This offline copy is too old to show safely. Connect to update it.'
  if (/unreadable or mismatched saved work.*nothing was cleared/.test(message)) return 'Farm Rx found unreadable or mismatched saved work for a farm you can no longer open. Nothing was cleared.'
  // A marketing plan whose months add up past the whole crop, as the live repository and the RPC word it.
  // Only the plan's own wording: another limit ("cannot exceed 1000 characters", "cannot exceed 100 bu") is not about the plan.
  if (/marketing plan (percentages|total) cannot exceed 100(%| percent)/i.test(message)) return 'Your plan months add up to more than 100% of the crop. Lower one of them and try again.'
  // The mock gives one refusal for several causes (a month at 0%, a month over 100%, or the total), so it is not told as "over 100%".
  if (/no more than 100% for this crop scope/.test(message)) return 'Each plan month must be above 0% and the months together no more than 100% of the crop.'
  // Final refusals from the delivery and bin-movement functions. Retrying the same thing can never
  // work, so the farmer is told what to change instead of "try again".
  // Shared by the Loads form and a contract's own Record delivery, so each is told about its own controls.
  // Matched on the Loads form's own action, not on the word "load", which other actions ("reload ...") also contain.
  if (/would exceed the remaining contract bushels/.test(message)) return action === 'record this load'
    ? 'This load is more than what is left on the contract. Untick the “delivered against” box, or tap Save load again and confirm the over-delivery.'
    : 'This delivery is more than what is left on the contract. Reload, then record it again and confirm the over-delivery.'
  // LD-4's per-lot check, the refusal a load out of a bin most often meets (server and mock wording).
  if (/does not hold that many bushels of the|does not hold enough of the/.test(message)) return 'That bin does not hold that many bushels of that crop year. Check the bushels or the bin’s history.'
  if (/empty those lots before storing another crop/.test(message)) return 'That bin still holds another crop. Empty it before putting a different crop in.'
  if (/would make the bin balance negative/.test(message)) return 'That bin does not hold that many bushels of this crop and crop year. Check the bushels or the bin’s history.'
  if (/would put more grain in the bin than it holds/.test(message)) return 'That would put more grain in the bin than it holds. Check the bushels or the bin’s capacity.'
  if (/network|fetch|timeout|connection|econn/.test(message)) return 'We could not reach Farm Rx. Check your signal and try again.'
  if (/sign-in ended|jwt|auth|unauthori[sz]ed|\b401\b/.test(message)) return 'Your sign-in ended. Please sign in again.'
  if (/permission|rls|forbidden|\b403\b/.test(message)) return 'You do not have permission to make that change.'
  if (/belongs to another farm|belongs to a different farm/.test(message)) return 'These saved profitability budgets belong to another farm. Farm Rx left them untouched.'
  if (/duplicate|already exists|\b23505\b/.test(message)) return 'That record already exists. Check it and try again.'
  if (/invalid|malformed|validation|must be|required|\b22p02\b/.test(message) && /save/.test(action)) return 'Check the field details and try again.'
  return `Farm Rx could not ${action} right now. Please try again.`
}
