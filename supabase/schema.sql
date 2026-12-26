-- Andys_PIA 의 테이블과 접근 정책.
-- Supabase 대시보드의 SQL Editor 에 통째로 붙여넣고 실행한다. 여러 번 실행해도 안전하다.
--
-- Andys_PFmanager 와 같은 프로젝트에서 실행한다. 그쪽에도 holdings, asset_classes 가 있으므로
-- 이 앱이 만드는 것에는 모두 pia_ 를 붙인다. 붙이지 않으면 PFmanager 의 테이블과 정책을 건드리게 된다.
--
-- 계좌(pia_accounts)는 돈이 실제로 있는 곳이고, 투자(pia_investments)는 목표 비중으로 관리하는 묶음이다.
-- 보유 자산(pia_holdings)은 반드시 계좌 하나에 속하고, 투자에 담을 때만 자산군(pia_asset_classes)을 가리킨다.

create table if not exists public.pia_accounts (
    id         bigint      generated always as identity primary key,
    user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
    name       text        not null check (length(btrim(name)) between 1 and 40),
    broker     text        not null check (broker in ('kiwoom', 'toss', 'other')),
    kind       text        not null check (kind in ('general', 'isa', 'gold', 'pension', 'irp')),
    created_at timestamptz not null default now()
);

-- PC 실행기와의 연동. account_tail(계좌번호 끝 네 자리)이 있으면 실행기가 잔고를 채우는 계좌다.
-- 계좌번호 전체는 저장하지 않는다. sync_error 는 마지막 동기화가 실패한 이유이고, 성공하면 비운다.
alter table public.pia_accounts
    add column if not exists account_tail text check (account_tail ~ '^[0-9]{4}$'),
    add column if not exists synced_at    timestamptz,
    add column if not exists sync_error   text,
    add column if not exists transactions_through date; -- 이 날짜까지의 거래내역을 받았다
create unique index if not exists pia_accounts_one_per_tail
    on public.pia_accounts (user_id, broker, account_tail) where account_tail is not null;

-- 임계치는 목표 비중에 대한 상대 비율(%)이다.
-- 예: 목표가 50%이고 경고 기준이 20%면, 실제 비중이 40% 이하이거나 60% 이상일 때 경고다.
create table if not exists public.pia_investments (
    id          bigint      generated always as identity primary key,
    user_id     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
    name        text        not null check (length(btrim(name)) between 1 and 40),
    warning_pct numeric     not null check (warning_pct > 0 and warning_pct <= 1000),
    caution_pct numeric     not null check (caution_pct > 0 and caution_pct <= warning_pct),
    created_at  timestamptz not null default now()
);

-- 이름을 서로 맞바꾸는 수정도 되도록, 중복 검사는 트랜잭션이 끝날 때 한다.
create table if not exists public.pia_asset_classes (
    id            bigint  generated always as identity primary key,
    investment_id bigint  not null references public.pia_investments (id) on delete cascade,
    name          text    not null check (length(btrim(name)) between 1 and 30),
    target_ratio  numeric not null check (target_ratio between 0 and 100),
    position      integer not null,
    unique (investment_id, name) deferrable initially deferred
);

-- kind 가 'cash' 면 quantity 는 통화 단위의 금액이고 price 는 1 이다.
-- asset_class_id 가 비어 있으면 투자에 담지 않은 자산이다. 총자산에만 포함된다.
-- quantity 0 은 "아직 없지만 앞으로 살 종목" 이거나 "전부 판 종목" 이다.
create table if not exists public.pia_holdings (
    id               bigint      generated always as identity primary key,
    account_id       bigint      not null references public.pia_accounts (id) on delete cascade,
    asset_class_id   bigint      references public.pia_asset_classes (id) on delete set null,
    is_buy_target    boolean     not null default true,
    kind             text        not null check (kind in ('security', 'cash')),
    name             text        not null check (length(btrim(name)) between 1 and 40),
    symbol           text        not null default '' check (length(symbol) <= 20),
    currency         text        not null check (currency ~ '^[A-Z]{3}$'),
    quantity         numeric     not null check (quantity >= 0),
    price            numeric     not null check (price > 0),
    price_updated_at timestamptz,
    created_at       timestamptz not null default now(),
    check (kind <> 'cash' or (price = 1 and symbol = ''))
);

-- 같은 계좌에 같은 종목이나 같은 통화의 현금이 두 줄로 들어가면 두 번 계산된다.
create unique index if not exists pia_holdings_one_symbol_per_account
    on public.pia_holdings (account_id, symbol) where kind = 'security' and symbol <> '';
create unique index if not exists pia_holdings_one_cash_per_currency
    on public.pia_holdings (account_id, currency) where kind = 'cash';

create index if not exists idx_pia_asset_classes_investment on public.pia_asset_classes (investment_id);
create index if not exists idx_pia_holdings_asset_class on public.pia_holdings (asset_class_id);

-- 날짜별 계좌 평가액(원). 날짜는 한국 시간이고, 그날 마지막으로 확인한 값이 남는다.
create table if not exists public.pia_daily_snapshots (
    account_id bigint  not null references public.pia_accounts (id) on delete cascade,
    date       date    not null,
    value      numeric not null check (value >= 0),
    primary key (account_id, date)
);

-- 증권사에서 받은 거래내역. flow 는 증권사의 조회 구분이고 remark 는 적요 원문이다.
-- 배당인지 입금인지 같은 분류는 앱이 적요로 판단한다. 기준을 고쳐도 다시 받지 않기 위해서다.
create table if not exists public.pia_transactions (
    id         bigint generated always as identity primary key,
    account_id bigint  not null references public.pia_accounts (id) on delete cascade,
    date       date    not null,
    number     text    not null, -- 그날의 거래번호
    flow       text    not null check (flow in ('buy', 'sell', 'in', 'out', 'other')),
    remark     text    not null,
    name       text    not null,
    symbol     text    not null,
    currency   text    not null,
    quantity   numeric,
    amount     numeric not null check (amount >= 0)
);
create index if not exists idx_pia_transactions_account_date on public.pia_transactions (account_id, date);

-- ── 행 수준 보안 ───────────────────────────────────────────────
-- 브라우저에 실리는 키는 공개되는 값이다. 남의 데이터를 막는 것은 아래 정책뿐이다.

alter table public.pia_accounts enable row level security;
alter table public.pia_investments enable row level security;
alter table public.pia_asset_classes enable row level security;
alter table public.pia_holdings enable row level security;
alter table public.pia_daily_snapshots enable row level security;
alter table public.pia_transactions enable row level security;

drop policy if exists "own accounts" on public.pia_accounts;
create policy "own accounts" on public.pia_accounts
    for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "own investments" on public.pia_investments;
create policy "own investments" on public.pia_investments
    for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 아래 두 정책의 하위 질의에도 pia_accounts·pia_investments·pia_asset_classes 의 정책이 적용되므로
-- 내 것이 아닌 행은 존재하지 않는 것으로 처리된다.
drop policy if exists "own asset classes" on public.pia_asset_classes;
create policy "own asset classes" on public.pia_asset_classes
    for all
    using (exists (select 1 from public.pia_investments i where i.id = investment_id))
    with check (exists (select 1 from public.pia_investments i where i.id = investment_id));

drop policy if exists "own holdings" on public.pia_holdings;
create policy "own holdings" on public.pia_holdings
    for all
    using (exists (select 1 from public.pia_accounts a where a.id = account_id))
    with check (
        exists (select 1 from public.pia_accounts a where a.id = account_id)
        and (
            asset_class_id is null
            or exists (select 1 from public.pia_asset_classes c where c.id = asset_class_id)
        )
    );

drop policy if exists "own daily snapshots" on public.pia_daily_snapshots;
create policy "own daily snapshots" on public.pia_daily_snapshots
    for all
    using (exists (select 1 from public.pia_accounts a where a.id = account_id))
    with check (exists (select 1 from public.pia_accounts a where a.id = account_id));

drop policy if exists "own transactions" on public.pia_transactions;
create policy "own transactions" on public.pia_transactions
    for all
    using (exists (select 1 from public.pia_accounts a where a.id = account_id))
    with check (exists (select 1 from public.pia_accounts a where a.id = account_id));

-- ── 투자 저장 ─────────────────────────────────────────────────
-- 투자와 자산군을 한 트랜잭션으로 저장한다. 중간에 실패해 비중 합계가 100%가 아닌 상태로
-- 남으면 잘못된 리밸런싱으로 이어지기 때문이다. 호출한 사용자의 권한으로 실행되어 RLS 가 적용된다.
--
-- p_id 가 null 이면 새로 만든다. p_classes 는 [{"id": 3 또는 null, "name": "주식", "target_ratio": "60"}].
-- 목록에서 빠진 자산군은 지워지고, 거기 담겨 있던 자산은 투자에 담지 않은 상태가 된다.
create or replace function public.pia_save_investment(
    p_id bigint, p_name text, p_warning_pct numeric, p_caution_pct numeric, p_classes jsonb
)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_id bigint := p_id;
begin
    if (select coalesce(sum((c ->> 'target_ratio')::numeric), 0) from jsonb_array_elements(p_classes) c) <> 100 then
        raise exception '목표 비중의 합은 100%%여야 합니다.';
    end if;

    if v_id is null then
        insert into public.pia_investments (name, warning_pct, caution_pct)
        values (p_name, p_warning_pct, p_caution_pct)
        returning id into v_id;
    else
        update public.pia_investments
        set name = p_name, warning_pct = p_warning_pct, caution_pct = p_caution_pct
        where id = v_id;
        if not found then
            raise exception '투자를 찾을 수 없습니다.';
        end if;
    end if;

    delete from public.pia_asset_classes a
    where a.investment_id = v_id
      and not exists (
          select 1 from jsonb_array_elements(p_classes) c where (c ->> 'id')::bigint = a.id
      );

    update public.pia_asset_classes a
    set name = c.item ->> 'name', target_ratio = (c.item ->> 'target_ratio')::numeric, position = c.ord
    from jsonb_array_elements(p_classes) with ordinality as c (item, ord)
    where a.investment_id = v_id and a.id = (c.item ->> 'id')::bigint;

    insert into public.pia_asset_classes (investment_id, name, target_ratio, position)
    select v_id, c.item ->> 'name', (c.item ->> 'target_ratio')::numeric, c.ord
    from jsonb_array_elements(p_classes) with ordinality as c (item, ord)
    where c.item ->> 'id' is null;

    -- 다른 화면에서 이미 지운 자산군이 섞여 있으면 합계가 어긋난다. 저장 결과로 한 번 더 확인한다.
    if (select coalesce(sum(target_ratio), 0) from public.pia_asset_classes where investment_id = v_id) <> 100 then
        raise exception '자산군이 다른 곳에서 바뀌었습니다. 새로고침한 뒤 다시 저장해 주세요.';
    end if;

    return v_id;
end;
$$;

-- ── 잔고 동기화 ───────────────────────────────────────────────
-- 실행기가 증권사에서 읽은 잔고를 한 트랜잭션으로 반영한다. 일부만 저장되면 같은 돈이 두 번 계산될 수 있다.
--
-- p_updates 는 [{"id": 1, "symbol": "360750", "quantity": "3", "price": "24500" 또는 null}].
-- price 가 null 이면 단가를 그대로 둔다. p_inserts 는 pia_holdings 의 열 이름을 쓴 새 자산 목록이다.
create or replace function public.pia_apply_sync(p_account_id bigint, p_updates jsonb, p_inserts jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
    update public.pia_accounts set synced_at = now(), sync_error = null where id = p_account_id;
    if not found then
        raise exception '계좌를 찾을 수 없습니다.';
    end if;

    update public.pia_holdings h
    set symbol = u ->> 'symbol',
        quantity = (u ->> 'quantity')::numeric,
        price = coalesce((u ->> 'price')::numeric, h.price),
        price_updated_at = case
            when h.kind = 'cash' or u ->> 'price' is null then h.price_updated_at
            else now()
        end
    from jsonb_array_elements(p_updates) u
    where h.id = (u ->> 'id')::bigint and h.account_id = p_account_id;

    insert into public.pia_holdings (account_id, kind, name, symbol, currency, quantity, price, price_updated_at)
    select p_account_id, i ->> 'kind', i ->> 'name', i ->> 'symbol', i ->> 'currency',
           (i ->> 'quantity')::numeric, (i ->> 'price')::numeric,
           case when i ->> 'kind' = 'cash' then null else now() end
    from jsonb_array_elements(p_inserts) i;
end;
$$;

-- 기간 안의 거래내역을 새로 받은 것으로 바꾼다. 최근 거래는 결제되면서 금액이 바뀔 수 있어 겹쳐서 다시 받는다.
create or replace function public.pia_apply_transactions(p_account_id bigint, p_from date, p_to date, p_rows jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
    if jsonb_array_length(p_rows) = 0 and exists (
        select 1 from public.pia_transactions where account_id = p_account_id and date between p_from and p_to
    ) then
        raise exception '증권사가 거래내역이 없다고 답해 이미 받은 내역을 지우지 않고 멈췄습니다.';
    end if;

    update public.pia_accounts set transactions_through = p_to where id = p_account_id;
    if not found then
        raise exception '계좌를 찾을 수 없습니다.';
    end if;

    delete from public.pia_transactions where account_id = p_account_id and date between p_from and p_to;
    insert into public.pia_transactions
        (account_id, date, number, flow, remark, name, symbol, currency, quantity, amount)
    select p_account_id, (r ->> 'date')::date, r ->> 'number', r ->> 'flow', r ->> 'remark', r ->> 'name',
           r ->> 'symbol', r ->> 'currency', (r ->> 'quantity')::numeric, (r ->> 'amount')::numeric
    from jsonb_array_elements(p_rows) r;
end;
$$;

-- 돈이 들어오고 나간 거래만. [["2026-12-26", 계좌 id, "in", "적요", "KRW", "1000000"], …]
create or replace function public.pia_cash_flows()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
    select coalesce(
        jsonb_agg(jsonb_build_array(date, account_id, flow, remark, currency, amount::text) order by date, id), '[]')
    from public.pia_transactions
    where flow in ('in', 'out');
$$;

-- 자산 추이. [["2026-12-26", 계좌 id, "1000000"], …] 를 날짜순으로 준다.
-- 행으로 돌려주면 PostgREST 의 한 번에 1000행 제한에 걸려 최근 기록이 잘린다.
create or replace function public.pia_daily_history()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
    select coalesce(jsonb_agg(jsonb_build_array(date, account_id, value::text) order by date, account_id), '[]')
    from public.pia_daily_snapshots;
$$;

-- ── 접근 권한 ─────────────────────────────────────────────────
-- 로그인한 사용자에게만 준다. 비로그인(anon)에게는 아무 권한도 주지 않는다.

revoke all
    on public.pia_accounts, public.pia_investments, public.pia_asset_classes, public.pia_holdings,
       public.pia_daily_snapshots, public.pia_transactions
    from anon;
revoke execute on function public.pia_apply_sync(bigint, jsonb, jsonb) from public, anon;
revoke execute on function public.pia_daily_history() from public, anon;
revoke execute on function public.pia_apply_transactions(bigint, date, date, jsonb) from public, anon;
revoke execute on function public.pia_cash_flows() from public, anon;
revoke execute on function public.pia_save_investment(bigint, text, numeric, numeric, jsonb) from public, anon;

grant usage on schema public to authenticated;
grant select, insert, update, delete
    on public.pia_accounts, public.pia_investments, public.pia_asset_classes, public.pia_holdings,
       public.pia_daily_snapshots, public.pia_transactions
    to authenticated;
grant execute on function public.pia_apply_sync(bigint, jsonb, jsonb) to authenticated;
grant execute on function public.pia_daily_history() to authenticated;
grant execute on function public.pia_apply_transactions(bigint, date, date, jsonb) to authenticated;
grant execute on function public.pia_cash_flows() to authenticated;
grant execute on function public.pia_save_investment(bigint, text, numeric, numeric, jsonb) to authenticated;
