-- 20261212_25 — Boas-vindas (aplicado como pc_28_onboarding)
-- onboarded_at: quando a pessoa escolheu como quer usar o app (NULL = mostrar a escolha)
-- onboarding_role: consumer | merchant | motoboy
alter table public.users add column if not exists onboarded_at timestamptz;
alter table public.users add column if not exists onboarding_role text;
alter table public.users drop constraint if exists users_onboarding_role_chk;
alter table public.users add constraint users_onboarding_role_chk check (onboarding_role is null or onboarding_role in ('consumer','merchant','motoboy'));
-- Contas que já existiam ficam marcadas, para a escolha aparecer só para contas novas.
update public.users set onboarded_at = coalesce(created_at::timestamptz, now()),
  onboarding_role = case when user_type='merchant' then 'merchant' when is_motoboy then 'motoboy' else 'consumer' end
where onboarded_at is null;
