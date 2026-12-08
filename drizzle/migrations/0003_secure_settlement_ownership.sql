create or replace function public._settle_outgoing(p_tx_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  t public.transactions%rowtype;
  a public.accounts%rowtype;
  d public.accounts%rowtype;
  nb numeric; nb2 numeric; sender text; is_internal boolean := false;
begin
  select * into t from public.transactions where id = p_tx_id and status = 'scheduled' and direction = 'out' for update;
  if not found then return false; end if;
  select * into a from public.accounts where id = t.account_id and user_id = t.user_id for update;
  if not found then
    update public.transactions set status = 'failed', booked_at = now() where id = t.id;
    return false;
  end if;
  if a.balance < t.amount then
    update public.transactions set status = 'failed', booked_at = now() where id = t.id;
    perform public._notify(t.user_id, case when t.standing_order_id is null then 'payment' else 'standing_order' end,
      'Platba nebola vykonaná', 'Nedostatok prostriedkov na úhradu ' || public._fmt_eur(t.amount) || ' pre ' || t.counterparty_name || '.', '/transakcia/' || t.id);
    return false;
  end if;

  select * into d from public.accounts where iban = t.counterparty_iban and id <> a.id for update;
  update public.accounts set balance = balance - t.amount where id = a.id returning balance into nb;

  if d.id is not null then
    is_internal := d.user_id = t.user_id;
    update public.accounts set balance = balance + t.amount where id = d.id returning balance into nb2;
    select full_name into sender from public.profiles where id = t.user_id;
    insert into public.transactions(user_id, account_id, direction, amount, counterparty_name, counterparty_iban, tx_type, category,
      variable_symbol, constant_symbol, specific_symbol, message, status, execution_date, booked_at, balance_after)
    values (d.user_id, d.id, 'in', t.amount,
      case when is_internal then a.name else coalesce(nullif(sender, ''), a.name) end,
      a.iban,
      case when is_internal then 'internal' else 'transfer_in' end,
      case when is_internal then 'sporenie' else 'prijem' end,
      t.variable_symbol, t.constant_symbol, t.specific_symbol, t.message, 'completed', public.bank_today(), now(), nb2);
    if not is_internal then
      perform public._notify(d.user_id, 'payment', 'Prijatá platba',
        public._fmt_eur(t.amount) || ' od ' || coalesce(nullif(sender, ''), a.name) || '.', null);
    end if;
  end if;

  update public.transactions
     set status = 'completed', booked_at = now(), balance_after = nb,
         tx_type = case when is_internal then 'internal' else t.tx_type end,
         category = case when is_internal then 'sporenie' else t.category end
   where id = t.id;

  perform public._notify(t.user_id, case when t.standing_order_id is null then 'payment' else 'standing_order' end,
    case when t.standing_order_id is null then 'Platba odoslaná' else 'Trvalý príkaz vykonaný' end,
    public._fmt_eur(t.amount) || ' pre ' || t.counterparty_name || '. Zostatok: ' || public._fmt_eur(nb) || '.',
    '/transakcia/' || t.id);
  return true;
end $$;

revoke update, insert, delete on public.transactions from authenticated, anon;
grant update (category) on public.transactions to authenticated;
revoke update, insert, delete on public.accounts from authenticated, anon;
grant update (name) on public.accounts to authenticated;
revoke execute on function public._settle_outgoing(uuid) from public, anon, authenticated;