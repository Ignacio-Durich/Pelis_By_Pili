-- "Muchas ganas de verla": una sola marca por título, de los dos. Cualquiera la pone o la saca.
-- Como el resto de los cambios de `titles`, solo pasa por una función.

alter table public.titles add column wanted boolean not null default false;

create function public.set_wanted(p_title_id uuid, p_wanted boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.titles set wanted = p_wanted where id = p_title_id and public.is_member(couple_id);
  if not found then
    raise exception 'not_found';
  end if;
end;
$$;

revoke execute on function public.set_wanted(uuid, boolean) from public, anon;
grant execute on function public.set_wanted(uuid, boolean) to authenticated;
