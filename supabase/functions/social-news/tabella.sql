-- Tabella dei post social automatici (migrazione "social_uscite" applicata l'11/12/2026, qui come promemoria).
create table if not exists public.social_uscite (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  slot text, tipo text, fonti jsonb not null default '[]'::jsonb,
  titolo text, didascalia text, fb text, image_url text, r2_key text, grafica jsonb,
  voto int, motivo text, stato text not null default 'invio', esito text,
  pubblicata_at timestamptz, immagine_cancellata_at timestamptz
);
create index if not exists social_uscite_created_idx on public.social_uscite (created_at desc);
alter table public.social_uscite enable row level security;
create policy social_uscite_admin_lettura on public.social_uscite for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

-- 12/12/2026 (migrazione "social_uscite_ambito_tema"): ambito (Madonie/Sicilia/Italia) per il
-- limite di 3 notizie nazionali al giorno, tema per un solo post per tema ogni 24 ore.
alter table public.social_uscite add column if not exists ambito text, add column if not exists tema text;

-- 12/12/2026 (migrazione "social_temi_vietati"): argomenti che i post automatici non trattano mai.
-- gruppi = lista di gruppi di parole; la notizia e' esclusa se in titolo+sommario c'e' almeno una
-- parola di ogni gruppo. Prima regola: l'aereo di La Vardera per i fuorisede a Natale.
create table if not exists public.social_temi_vietati (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  descrizione text not null,
  gruppi jsonb not null,
  attivo boolean not null default true
);
