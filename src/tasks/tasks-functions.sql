-- The task outbox's sweep and dispatch marks, for the pfp-tasks consumer
-- (pfp_provider). Rows are written by the transaction that needs the
-- work: pfp_app inserts send_letter rows under RLS, ledger_append writes
-- close_account rows.

-- Undispatched task rows last sent at least a minute ago (a send after
-- commit that failed, or a message lost before the consumer saw it),
-- marked as sent now so overlapping sweeps send each once. Their IDs go
-- to the queue again.
create or replace function task_outbox_pending(p_limit integer)
returns table (task_id uuid, task text, subject_id text)
language sql volatile security definer set search_path = public, pg_temp as $$
  with due as (
    select o.id from task_outbox o
    where o.dispatched_at is null and o.enqueued_at <= app_now() - interval '1 minute'
    order by o.enqueued_at
    limit p_limit
    for update skip locked
  )
  update task_outbox o set enqueued_at = app_now() from due where o.id = due.id
  returning o.id, o.task, o.subject_id
$$;

-- The consumer received the task's message; queue retries and the dead
-- letter queue own it from here.
create or replace function task_mark_dispatched(p_task_id uuid) returns void
language sql volatile security definer set search_path = public, pg_temp as $$
  update task_outbox set dispatched_at = app_now() where id = p_task_id and dispatched_at is null
$$;

grant execute on function task_outbox_pending(integer), task_mark_dispatched(uuid) to pfp_provider;
