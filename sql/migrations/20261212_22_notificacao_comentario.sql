-- Aplicado como pc_22_notify_comment.
-- Quando alguém comenta numa promoção, o dono recebe notificação (e push, via trg_notifications_push).
create or replace function public.pc_notify_comment()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_author uuid; v_title text; v_name text;
begin
  select author_id, title into v_author, v_title from public.promotions where id = new.promotion_id;
  if v_author is null or v_author = new.user_id then return new; end if;
  select coalesce(nullif(business_name,''), name, 'Alguém') into v_name from public.users where id = new.user_id;
  insert into public.notifications(user_id, title, message, action_url, action_label)
  values (v_author, '💬 Novo comentário!',
          left(coalesce(v_name,'Alguém') || ' comentou na sua promoção "' || coalesce(v_title,'') || '": ' || new.text, 300),
          'promocity://promo/' || new.promotion_id, 'Ver promoção');
  return new;
end $$;
revoke all on function public.pc_notify_comment() from public, anon, authenticated;
drop trigger if exists trg_notify_comment on public.comments;
create trigger trg_notify_comment after insert on public.comments
for each row execute function public.pc_notify_comment();
