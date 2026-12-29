-- Keep the full reason within the 1,000 characters accepted by existing clients.
-- Both actions also store it on the assignment, without the optional action label.
create or replace function public.unassign_program(
  p_farm_id uuid,
  p_operation_id uuid,
  p_assignment_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller uuid:=auth.uid(); v_receipt_user uuid; v_result jsonb;
  v_cancelled integer; v_applied integer; v_program_id uuid; v_crop_id uuid;
  v_cancel_reason text;
begin
  if p_farm_id is null or p_operation_id is null or p_assignment_id is null or v_caller is null then
    raise exception 'farm ID, operation ID, assignment ID, and authentication are required'; end if;
  if p_reason is null or char_length(btrim(p_reason)) not between 1 and 1000 then raise exception 'unassign reason is required'; end if;
  if not public.can_edit_farm(p_farm_id) then raise exception 'you do not have permission to edit this farm'; end if;
  perform pg_advisory_xact_lock(hashtext(p_farm_id::text),hashtext(p_operation_id::text));
  select r.user_id,r.result into v_receipt_user,v_result from public.repository_write_receipts r
  where r.farm_id=p_farm_id and r.operation_id=p_operation_id;
  if found then if v_receipt_user<>v_caller then raise exception 'operation ID was already used by another user'; end if; return v_result; end if;
  select pa.program_id,pa.crop_assignment_id into v_program_id,v_crop_id
  from public.program_assignments pa where pa.id=p_assignment_id
    and pa.farm_id=p_farm_id and pa.status='active';
  if not found then raise exception 'active assignment does not belong to this farm'; end if;
  perform pg_advisory_xact_lock(hashtext(p_farm_id::text),hashtext('program-due-items'));
  perform pg_advisory_xact_lock(hashtext(p_farm_id::text),hashtext(v_program_id::text));
  perform pg_advisory_xact_lock(hashtext(p_farm_id::text),hashtext(v_crop_id::text));
  perform pg_advisory_xact_lock(hashtext(p_farm_id::text),hashtext(p_assignment_id::text));
  if not exists(select 1 from public.program_assignments pa where pa.id=p_assignment_id
    and pa.farm_id=p_farm_id and pa.status='active') then
    raise exception 'active assignment does not belong to this farm'; end if;
  select count(*) into v_applied from public.assigned_program_passes ap
  where ap.farm_id=p_farm_id and ap.assignment_id=p_assignment_id and ap.status='applied';
  v_cancel_reason := 'Program unassigned: ' || btrim(p_reason);
  if char_length(v_cancel_reason) > 1000 then v_cancel_reason := btrim(p_reason); end if;
  update public.assigned_program_passes ap set status='cancelled',cancelled_at=now(),
    cancel_reason=v_cancel_reason,updated_by=v_caller
  where ap.farm_id=p_farm_id and ap.assignment_id=p_assignment_id and ap.status='planned';
  get diagnostics v_cancelled=row_count;
  update public.farm_tasks t set status='done' from public.assigned_program_passes ap
  where ap.farm_id=p_farm_id and ap.assignment_id=p_assignment_id
    and ap.status='cancelled' and ap.cancel_reason=v_cancel_reason
    and t.farm_id=p_farm_id and t.program_assigned_pass_id=ap.id
    and t.source='program' and t.status in ('todo','doing');
  update public.program_assignments pa set status='archived',archived_by=v_caller,
    archived_at=now(),archive_reason=btrim(p_reason)
  where pa.id=p_assignment_id and pa.farm_id=p_farm_id and pa.status='active';
  v_result:=jsonb_build_object('assignment',public.program_assignment_graph(p_farm_id,p_assignment_id),
    'cancelled_pass_count',v_cancelled,'applied_history_preserved',v_applied>0,
    'applied_pass_count',v_applied);
  insert into public.repository_write_receipts(farm_id,operation_id,user_id,result)
  values(p_farm_id,p_operation_id,v_caller,v_result); return v_result;
end;
$$;

create or replace function public.reassign_program_assignment(
  p_farm_id uuid,
  p_operation_id uuid,
  p_assignment_id uuid,
  p_new_program_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller uuid:=auth.uid(); v_receipt_user uuid; v_result jsonb;
  v_old_program_id uuid; v_crop_id uuid; v_new_assignment_id uuid;
  v_cancelled integer; v_applied integer;
  v_cancel_reason text;
begin
  if p_farm_id is null or p_operation_id is null or p_assignment_id is null
    or p_new_program_id is null or v_caller is null then
    raise exception 'farm ID, operation ID, assignment ID, new program ID, and authentication are required'; end if;
  if p_reason is null or char_length(btrim(p_reason)) not between 1 and 1000 then raise exception 'reassign reason is required'; end if;
  if not public.can_edit_farm(p_farm_id) then raise exception 'you do not have permission to edit this farm'; end if;
  perform pg_advisory_xact_lock(hashtext(p_farm_id::text),hashtext(p_operation_id::text));
  select r.user_id,r.result into v_receipt_user,v_result from public.repository_write_receipts r
  where r.farm_id=p_farm_id and r.operation_id=p_operation_id;
  if found then if v_receipt_user<>v_caller then raise exception 'operation ID was already used by another user'; end if; return v_result; end if;
  select pa.program_id,pa.crop_assignment_id into v_old_program_id,v_crop_id
  from public.program_assignments pa where pa.id=p_assignment_id and pa.farm_id=p_farm_id and pa.status='active';
  if not found then raise exception 'active assignment does not belong to this farm'; end if;
  perform pg_advisory_xact_lock(hashtext(p_farm_id::text),hashtext('program-due-items'));
  if v_old_program_id<p_new_program_id then
    perform pg_advisory_xact_lock(hashtext(p_farm_id::text),hashtext(v_old_program_id::text));
    perform pg_advisory_xact_lock(hashtext(p_farm_id::text),hashtext(p_new_program_id::text));
  else
    perform pg_advisory_xact_lock(hashtext(p_farm_id::text),hashtext(p_new_program_id::text));
    perform pg_advisory_xact_lock(hashtext(p_farm_id::text),hashtext(v_old_program_id::text));
  end if;
  perform pg_advisory_xact_lock(hashtext(p_farm_id::text),hashtext(v_crop_id::text));
  perform pg_advisory_xact_lock(hashtext(p_farm_id::text),hashtext(p_assignment_id::text));
  if not exists(select 1 from public.program_assignments pa where pa.id=p_assignment_id
    and pa.farm_id=p_farm_id and pa.status='active'
    and pa.program_id=v_old_program_id and pa.crop_assignment_id=v_crop_id) then
    raise exception 'active assignment does not belong to this farm'; end if;
  if not exists(select 1 from public.programs p where p.id=p_new_program_id and p.farm_id=p_farm_id and not p.is_archived) then
    raise exception 'new program does not belong to this farm or is archived'; end if;
  if p_new_program_id<>v_old_program_id and exists(select 1 from public.program_assignments pa
    where pa.farm_id=p_farm_id and pa.crop_assignment_id=v_crop_id
      and pa.program_id=p_new_program_id and pa.status='active') then
    raise exception 'new program is already active on this crop assignment'; end if;
  select count(*) into v_applied from public.assigned_program_passes ap
  where ap.farm_id=p_farm_id and ap.assignment_id=p_assignment_id and ap.status='applied';
  v_cancel_reason := 'Program reassigned: ' || btrim(p_reason);
  if char_length(v_cancel_reason) > 1000 then v_cancel_reason := btrim(p_reason); end if;
  update public.assigned_program_passes ap set status='cancelled',cancelled_at=now(),
    cancel_reason=v_cancel_reason,updated_by=v_caller
  where ap.farm_id=p_farm_id and ap.assignment_id=p_assignment_id and ap.status='planned';
  get diagnostics v_cancelled=row_count;
  update public.farm_tasks t set status='done' from public.assigned_program_passes ap
  where ap.farm_id=p_farm_id and ap.assignment_id=p_assignment_id
    and ap.status='cancelled' and ap.cancel_reason=v_cancel_reason
    and t.farm_id=p_farm_id and t.program_assigned_pass_id=ap.id
    and t.source='program' and t.status in ('todo','doing');
  update public.program_assignments pa set status='archived',archived_by=v_caller,
    archived_at=now(),archive_reason=btrim(p_reason)
  where pa.id=p_assignment_id and pa.farm_id=p_farm_id and pa.status='active';
  v_new_assignment_id:=public.materialize_program_assignment(p_farm_id,p_new_program_id,v_crop_id,v_caller);
  v_result:=jsonb_build_object(
    'archived_assignment',public.program_assignment_graph(p_farm_id,p_assignment_id),
    'new_assignment',public.program_assignment_graph(p_farm_id,v_new_assignment_id),
    'cancelled_pass_count',v_cancelled,'applied_history_preserved',v_applied>0);
  insert into public.repository_write_receipts(farm_id,operation_id,user_id,result)
  values(p_farm_id,p_operation_id,v_caller,v_result); return v_result;
end;
$$;
