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
-- 세금 계산에 쓰는 값. transactions_from 부터 transactions_through 까지의 거래내역이 빠짐없이 있다.
-- opened_on(가입일)과 isa_type 은 ISA 에만 쓰고 사용자가 적는다.
-- overseas_gain 은 overseas_gain_year 해에 결제된 해외주식 매도의 손익(원)이다.
alter table public.pia_accounts
    add column if not exists transactions_from  date,
    add column if not exists opened_on          date,
    add column if not exists isa_type           text not null default 'general' check (isa_type in ('general', 'low_income')),
    add column if not exists overseas_gain      bigint,
    add column if not exists overseas_gain_year integer;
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

-- passive 는 목표 비중으로 관리하고, active 는 등록한 계좌의 추이와 보유 종목만 본다. 만든 뒤에는 바꾸지 않는다.
alter table public.pia_investments
    add column if not exists kind text not null default 'passive' check (kind in ('passive', 'active'));

-- 현금의 목표는 언제나 0% 다. 투자 전체에서 차지하는 비율이 이 값(%) 이상일 때만 알린다.
alter table public.pia_investments
    add column if not exists cash_limit_pct numeric not null default 5
        check (cash_limit_pct > 0 and cash_limit_pct <= 100);

-- 이탈 기준은 목표보다 아래로 벗어날 때와 위로 벗어날 때를 따로 정한다.
-- warning_pct 와 caution_pct 가 아래쪽이고, 이 두 컬럼이 위쪽이다. 나누기 전에 만든 투자는 위쪽도 같은 값으로 채운다.
alter table public.pia_investments
    add column if not exists warning_above_pct numeric check (warning_above_pct > 0 and warning_above_pct <= 1000),
    add column if not exists caution_above_pct numeric check (caution_above_pct > 0 and caution_above_pct <= warning_above_pct);
update public.pia_investments
set warning_above_pct = warning_pct, caution_above_pct = caution_pct
where warning_above_pct is null;
alter table public.pia_investments
    alter column warning_above_pct set not null,
    alter column caution_above_pct set not null;

-- 계좌는 한 투자에만 등록한다. 같은 돈이 두 투자에서 계산되지 않게 하기 위해서다.
alter table public.pia_accounts
    add column if not exists investment_id bigint references public.pia_investments (id) on delete set null;
create index if not exists idx_pia_accounts_investment on public.pia_accounts (investment_id);

-- 이름을 서로 맞바꾸는 수정도 되도록, 중복 검사는 트랜잭션이 끝날 때 한다.
create table if not exists public.pia_asset_classes (
    id            bigint  generated always as identity primary key,
    investment_id bigint  not null references public.pia_investments (id) on delete cascade,
    name          text    not null check (length(btrim(name)) between 1 and 30),
    target_ratio  numeric not null check (target_ratio between 0 and 100),
    position      integer not null,
    unique (investment_id, name) deferrable initially deferred
);

-- 기대 수익. 세금 혜택이 있는 계좌에 무엇을 먼저 담을지 정하는 데만 쓴다. 비어 있으면 앱이 이름으로 짐작한다.
alter table public.pia_asset_classes add column if not exists expected_return text
    check (expected_return in ('high', 'normal', 'low'));

-- kind 가 'cash' 면 quantity 는 통화 단위의 금액이고 price 는 1 이다.
-- 투자에 등록한 계좌의 종목은 자산군(asset_class_id)을 정하거나 투자에서 제외(is_excluded)한다.
-- 현금은 정하지 않아도 언제나 투자에 들어간다.
-- 둘 다 아니면 아직 정하지 않은 것이라, 정할 때까지 그 투자의 주문안을 만들지 않는다.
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

alter table public.pia_holdings add column if not exists is_excluded boolean not null default false;

-- average_cost 는 1주의 원화 매입단가이고 증권사에서만 온다. is_gain_taxed 는 국내 종목의 매매차익에 세금이 붙는지다.
-- 모르면 비워 둔다. 0 이나 '없음' 으로 바꾸면 세금을 적게 계산하게 된다.
alter table public.pia_holdings
    add column if not exists average_cost  numeric check (average_cost > 0),
    add column if not exists is_gain_taxed boolean;

-- 자산을 하나씩 투자에 담던 때의 데이터를 옮긴다. 계좌를 투자에서 빼면 분류도 비우므로, 다시 실행해도 되살아나지 않는다.
update public.pia_accounts a
set investment_id = (
    select c.investment_id
    from public.pia_holdings h join public.pia_asset_classes c on c.id = h.asset_class_id
    where h.account_id = a.id
    group by c.investment_id
    order by count(*) desc, c.investment_id
    limit 1
)
where a.investment_id is null;

-- 현금을 자산군으로 두던 때의 데이터를 옮긴다. 현금만 들어 있던 자산군을 지우고 현금의 분류를 비운다.
-- 지운 만큼 목표 비중의 합이 100% 보다 작아지므로, 앱이 투자를 수정해 달라고 안내한다.
delete from public.pia_asset_classes c
where not exists (select 1 from public.pia_holdings h where h.asset_class_id = c.id and h.kind = 'security')
  and (
      c.name = '현금'
      or exists (select 1 from public.pia_holdings h where h.asset_class_id = c.id and h.kind = 'cash')
  );
update public.pia_holdings set asset_class_id = null, is_excluded = false
where kind = 'cash' and (asset_class_id is not null or is_excluded);
alter table public.pia_holdings drop constraint if exists pia_holdings_cash_unclassified;
alter table public.pia_holdings add constraint pia_holdings_cash_unclassified
    check (kind <> 'cash' or (asset_class_id is null and not is_excluded));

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
-- is_estimate: PC 실행기가 잔고를 읽지 못해 마지막 잔고로 계산한 값. 거래내역과 대조하면 확정값으로 바뀐다.
-- balance: 확정한 날의 잔고 [[통화, 종목 코드, 수량], …]. 현금은 종목 코드가 비어 있다. 다음 대조의 기준이 된다.
alter table public.pia_daily_snapshots
    add column if not exists is_estimate boolean not null default false,
    add column if not exists balance jsonb;

-- 증권사에서 받은 거래내역. flow 는 증권사의 조회 구분이고 remark 는 적요 원문이다.
-- 배당인지 입금인지 같은 분류는 앱이 적요로 판단한다. 기준을 고쳐도 다시 받지 않기 위해서다.
create table if not exists public.pia_transactions (
    id         bigint generated always as identity primary key,
    account_id bigint  not null references public.pia_accounts (id) on delete cascade,
    date       date    not null, -- 결제일
    number     text    not null, -- 그날의 거래번호
    flow       text    not null check (flow in ('buy', 'sell', 'in', 'out', 'other')),
    remark     text    not null,
    name       text    not null,
    symbol     text    not null,
    currency   text    not null,
    quantity   numeric,
    amount     numeric not null check (amount >= 0)
);
-- 매매가 체결된 날. 매매가 아니면 비어 있다.
alter table public.pia_transactions add column if not exists traded_on date;
create index if not exists idx_pia_transactions_account_date on public.pia_transactions (account_id, date);

-- ── 절세를 위해 팔았다가 다시 사기 ─────────────────────────────
-- 사용자가 추천대로 진행하기로 한 종목. 날짜는 모두 미국 동부 기준이다.
create table if not exists public.pia_rebuys (
    holding_id    bigint  primary key references public.pia_holdings (id) on delete cascade,
    held_quantity numeric not null check (held_quantity > 0), -- 팔기 전의 수량. 다시 이만큼 가지면 끝난다
    sell_quantity numeric not null check (sell_quantity > 0),
    planned_on    date    not null default (now() at time zone 'America/New_York')::date,
    sold_on       date,
    bought_on     date,
    is_notified   boolean not null default false
);

-- 실행기의 동기화와 사용자의 수정이 모두 보유 수량을 바꾸므로, 팔고 다시 산 날을 여기 한 곳에서 적는다.
create or replace function public.pia_track_rebuy()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_today date := (now() at time zone 'America/New_York')::date;
begin
    if new.quantity < old.quantity then
        update public.pia_rebuys
        set sold_on = v_today, is_notified = false
        where holding_id = new.id and bought_on is null and new.quantity < held_quantity
          and (sold_on is not null or extract(year from planned_on) = extract(year from v_today));
    else
        update public.pia_rebuys
        set bought_on = v_today
        where holding_id = new.id and bought_on is null and sold_on is not null and new.quantity >= held_quantity;
    end if;
    return null;
end;
$$;
drop trigger if exists pia_track_rebuy on public.pia_holdings;
create trigger pia_track_rebuy after update of quantity on public.pia_holdings
    for each row when (new.quantity <> old.quantity) execute function public.pia_track_rebuy();

-- ── 휴대폰 알림 ────────────────────────────────────────────────
-- 알림을 켠 기기. 값은 브라우저의 푸시 구독에서 온다.
create table if not exists public.pia_push_subscriptions (
    id         bigint      generated always as identity primary key,
    user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
    endpoint   text        not null check (endpoint like 'https://%' and length(endpoint) <= 1024),
    p256dh     text        not null check (length(p256dh) <= 200),
    auth       text        not null check (length(auth) <= 100),
    created_at timestamptz not null default now(),
    unique (user_id, endpoint)
);

-- 마지막으로 알린 이유. 같은 상태를 되풀이해 알리지 않기 위해 적고, 정상으로 돌아오면 비운다.
alter table public.pia_investments
    add column if not exists notified_reason text
        check (notified_reason in ('warning', 'undecided', 'unpriced'));
alter table public.pia_investments drop constraint if exists pia_investments_notified_reason_check;
alter table public.pia_investments add constraint pia_investments_notified_reason_check
    check (notified_reason in ('warning', 'undecided', 'unpriced', 'ranking'));

-- 강한 자산에 더하기. 비어 있으면 목표 비중을 그대로 쓰고, 값이 있으면 1위 자산의 목표를 그만큼(%p) 늘린다.
-- notified_rank 는 마지막으로 알린 1위와 꼴찌다.
alter table public.pia_investments
    add column if not exists rank_shift_pct numeric check (rank_shift_pct > 0 and rank_shift_pct <= 100),
    add column if not exists notified_rank  text;
-- 순위에서 맡는 자산. 단기채처럼 순위를 비교하지 않는 자산군은 비워 둔다.
alter table public.pia_asset_classes
    add column if not exists rank_role text check (rank_role in ('stock', 'gold', 'bond10'));

-- 달마다 월말 가격으로 정한 순위. 시장의 값이라 모든 투자가 함께 쓰고, 알림 함수만 적는다. 한 번 적으면 바꾸지 않는다.
create table if not exists public.pia_rankings (
    month      text        primary key check (month ~ '^[0-9]{4}-[0-9]{2}$'),
    leader     text        not null check (leader in ('stock', 'gold', 'bond10')),
    laggard    text        not null check (laggard in ('stock', 'gold', 'bond10') and laggard <> leader),
    details    jsonb       not null,
    created_at timestamptz not null default now()
);

-- 알림 함수(pia-notify)만 쓰는 값 한 줄. 사용자에게는 권한을 주지 않는다.
-- cron_secret 은 예약 작업이 보낸 요청인지 확인하는 값이다.
-- function_url 과 signing_key(알림 서명 키)는 실행기를 켜거나 알림을 처음 켤 때 알림 함수가 채운다.
create table if not exists public.pia_notify_settings (
    only_row     boolean primary key default true check (only_row),
    cron_secret  text    not null default gen_random_uuid()::text || gen_random_uuid()::text,
    function_url text,
    signing_key  jsonb
);
insert into public.pia_notify_settings default values on conflict do nothing;

-- 국내 채권 ETF 의 날짜별 괴리율(%). 평균을 구하려고 알림 함수가 남긴다. 네이버는 지난 괴리율을 주지 않는다.
create table if not exists public.pia_deviations (
    symbol text    not null,
    date   date    not null,
    pct    numeric not null,
    primary key (symbol, date)
);
-- 평소보다 비싸거나 싸다고 알린 것. key 는 종목 코드이고, 국내 금은 'gold' 하나로 본다.
create table if not exists public.pia_premium_notices (
    user_id uuid not null references auth.users (id) on delete cascade,
    key     text not null,
    side    text not null check (side in ('high', 'low')),
    primary key (user_id, key)
);

-- ── 행 수준 보안 ───────────────────────────────────────────────
-- 브라우저에 실리는 키는 공개되는 값이다. 남의 데이터를 막는 것은 아래 정책뿐이다.

alter table public.pia_accounts enable row level security;
alter table public.pia_investments enable row level security;
alter table public.pia_asset_classes enable row level security;
alter table public.pia_holdings enable row level security;
alter table public.pia_daily_snapshots enable row level security;
alter table public.pia_transactions enable row level security;
alter table public.pia_push_subscriptions enable row level security;
alter table public.pia_rebuys enable row level security;
alter table public.pia_rankings enable row level security;
-- 아래 셋은 정책이 없으므로 서버 함수만 읽을 수 있다.
alter table public.pia_notify_settings enable row level security;
alter table public.pia_deviations enable row level security;
alter table public.pia_premium_notices enable row level security;

drop policy if exists "read rankings" on public.pia_rankings;
create policy "read rankings" on public.pia_rankings for select to authenticated using (true);

drop policy if exists "own accounts" on public.pia_accounts;
create policy "own accounts" on public.pia_accounts
    for all
    using (user_id = auth.uid())
    with check (
        user_id = auth.uid()
        and (
            investment_id is null
            or exists (select 1 from public.pia_investments i where i.id = investment_id)
        )
    );

drop policy if exists "own investments" on public.pia_investments;
create policy "own investments" on public.pia_investments
    for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "own push subscriptions" on public.pia_push_subscriptions;
create policy "own push subscriptions" on public.pia_push_subscriptions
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

drop policy if exists "own rebuys" on public.pia_rebuys;
create policy "own rebuys" on public.pia_rebuys
    for all
    using (exists (select 1 from public.pia_holdings h where h.id = holding_id))
    with check (exists (select 1 from public.pia_holdings h where h.id = holding_id));

-- ── 투자 저장 ─────────────────────────────────────────────────
-- 같은 투자의 다른 계좌에서 이미 분류한 종목이나 통화는 같은 자산군에 넣는다.
-- 분류가 둘 이상으로 갈리면 사용자가 정하게 둔다.
create or replace function public.pia_inherit_classes(p_investment_id bigint)
returns void
language sql
security invoker
set search_path = ''
as $$
    update public.pia_holdings h
    set asset_class_id = known.asset_class_id
    from public.pia_accounts a, (
        select o.currency, o.symbol, min(o.asset_class_id) as asset_class_id
        from public.pia_holdings o join public.pia_accounts oa on oa.id = o.account_id
        where oa.investment_id = p_investment_id
          and o.asset_class_id is not null
          and o.symbol <> ''
        group by o.currency, o.symbol
        having count(distinct o.asset_class_id) = 1
    ) known
    where a.id = h.account_id
      and a.investment_id = p_investment_id
      and h.asset_class_id is null
      and not h.is_excluded
      and (h.currency, h.symbol) = (known.currency, known.symbol);
$$;

-- 투자, 자산군, 등록한 계좌를 한 트랜잭션으로 저장한다. 중간에 실패해 비중 합계가 100%가 아닌 상태로
-- 남으면 잘못된 리밸런싱으로 이어지기 때문이다. 호출한 사용자의 권한으로 실행되어 RLS 가 적용된다.
--
-- p_id 가 null 이면 새로 만든다. p_kind 는 새로 만들 때만 쓴다.
-- p_classes 는 [{"id": 3 또는 null, "name": "주식", "target_ratio": "60", "expected_return": "high" 또는 null}] 이고 액티브 투자면 비어 있다.
-- p_account_ids 는 [1, 2] 처럼 등록할 계좌 전부다. 빠진 계좌는 투자에서 빠지고 그 자산의 분류도 비운다.
drop function if exists public.pia_save_investment(bigint, text, numeric, numeric, jsonb);
drop function if exists public.pia_save_investment(bigint, text, text, numeric, numeric, jsonb, jsonb);
drop function if exists public.pia_save_investment(bigint, text, text, numeric, numeric, numeric, jsonb, jsonb);
drop function if exists public.pia_save_investment(bigint, text, text, numeric, numeric, numeric, numeric, numeric, jsonb, jsonb);
create or replace function public.pia_save_investment(
    p_id bigint, p_name text, p_kind text,
    p_warning_pct numeric, p_warning_above_pct numeric, p_caution_pct numeric, p_caution_above_pct numeric,
    p_cash_limit_pct numeric, p_rank_shift_pct numeric, p_classes jsonb, p_account_ids jsonb
)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_id bigint := p_id;
    v_kind text := p_kind;
    v_accounts bigint[] := array(select jsonb_array_elements_text(p_account_ids)::bigint);
begin
    if v_id is null then
        insert into public.pia_investments
            (name, kind, warning_pct, warning_above_pct, caution_pct, caution_above_pct, cash_limit_pct, rank_shift_pct)
        values
            (p_name, p_kind, p_warning_pct, p_warning_above_pct, p_caution_pct, p_caution_above_pct, p_cash_limit_pct, p_rank_shift_pct)
        returning id into v_id;
    else
        update public.pia_investments
        set name = p_name, warning_pct = p_warning_pct, warning_above_pct = p_warning_above_pct,
            caution_pct = p_caution_pct, caution_above_pct = p_caution_above_pct,
            cash_limit_pct = p_cash_limit_pct, rank_shift_pct = p_rank_shift_pct,
            notified_rank = case when p_rank_shift_pct is null then null else notified_rank end
        where id = v_id
        returning kind into v_kind;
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
    set name = c.item ->> 'name', target_ratio = (c.item ->> 'target_ratio')::numeric, position = c.ord,
        expected_return = c.item ->> 'expected_return', rank_role = c.item ->> 'rank_role'
    from jsonb_array_elements(p_classes) with ordinality as c (item, ord)
    where a.investment_id = v_id and a.id = (c.item ->> 'id')::bigint;

    insert into public.pia_asset_classes (investment_id, name, target_ratio, position, expected_return, rank_role)
    select v_id, c.item ->> 'name', (c.item ->> 'target_ratio')::numeric, c.ord, c.item ->> 'expected_return', c.item ->> 'rank_role'
    from jsonb_array_elements(p_classes) with ordinality as c (item, ord)
    where c.item ->> 'id' is null;

    -- 다른 화면에서 이미 지운 자산군이 섞여 있으면 합계가 어긋난다. 그래서 받은 값이 아니라 저장 결과로 확인한다.
    -- 강한 자산에 더하는 투자는 더하는 폭만큼 비워 둘 수 있고, 순위를 비교할 세 자산이 하나씩 있어야 한다.
    if (select coalesce(sum(target_ratio), 0) from public.pia_asset_classes where investment_id = v_id)
        not between (case v_kind when 'active' then 0 else 100 - coalesce(p_rank_shift_pct, 0) end)
                and (case v_kind when 'active' then 0 else 100 end) then
        raise exception '목표 비중의 합이 맞지 않거나 자산군이 다른 곳에서 바뀌었습니다. 새로고침한 뒤 다시 저장해 주세요.';
    end if;
    if p_rank_shift_pct is not null and (
        select count(rank_role) <> 3 or count(distinct rank_role) <> 3
        from public.pia_asset_classes where investment_id = v_id
    ) then
        raise exception '순위를 비교할 주식, 금, 국채 10년 자산군이 하나씩 있어야 합니다.';
    end if;

    if (
        select count(*) from public.pia_accounts
        where id = any (v_accounts) and (investment_id is null or investment_id = v_id)
    ) <> cardinality(v_accounts) then
        raise exception '삭제했거나 다른 투자에 등록한 계좌가 있습니다. 새로고침한 뒤 다시 저장해 주세요.';
    end if;

    -- 새로 등록하거나 빼는 계좌의 예전 분류는 이 투자의 것이 아니다.
    update public.pia_holdings h
    set asset_class_id = null, is_excluded = false
    from public.pia_accounts a
    where a.id = h.account_id
      and ((a.investment_id is null and a.id = any (v_accounts))
        or (a.investment_id = v_id and a.id <> all (v_accounts)));
    update public.pia_accounts set investment_id = null where investment_id = v_id and id <> all (v_accounts);
    update public.pia_accounts set investment_id = v_id where investment_id is null and id = any (v_accounts);

    perform public.pia_inherit_classes(v_id);
    return v_id;
end;
$$;

-- ── 잔고 동기화 ───────────────────────────────────────────────
-- 실행기가 증권사에서 읽은 잔고를 한 트랜잭션으로 반영한다. 일부만 저장되면 같은 돈이 두 번 계산될 수 있다.
--
-- p_updates 는 [{"id": 1, "symbol": "360750", "quantity": "3", "price": "24500" 또는 null, "average_cost": "20000"}].
-- price 가 null 이면 단가를 그대로 둔다. average_cost 는 없으면 모르는 값으로 비운다. p_inserts 는 pia_holdings 의 열 이름을 쓴 새 자산 목록이다.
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
        average_cost = (u ->> 'average_cost')::numeric,
        price_updated_at = case
            when h.kind = 'cash' or u ->> 'price' is null then h.price_updated_at
            else now()
        end
    from jsonb_array_elements(p_updates) u
    where h.id = (u ->> 'id')::bigint and h.account_id = p_account_id;

    insert into public.pia_holdings (account_id, kind, name, symbol, currency, quantity, price, average_cost, price_updated_at)
    select p_account_id, i ->> 'kind', i ->> 'name', i ->> 'symbol', i ->> 'currency',
           (i ->> 'quantity')::numeric, (i ->> 'price')::numeric, (i ->> 'average_cost')::numeric,
           case when i ->> 'kind' = 'cash' then null else now() end
    from jsonb_array_elements(p_inserts) i;

    perform public.pia_inherit_classes(investment_id)
    from public.pia_accounts where id = p_account_id and investment_id is not null;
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

    -- 1년치를 다시 받는 중이면 끝나는 날이 앞으로 돌아갈 수 있지만, 이미 받은 뒤의 내역은 그대로 있다.
    update public.pia_accounts
    set transactions_from = least(transactions_from, p_from),
        transactions_through = greatest(transactions_through, p_to)
    where id = p_account_id;
    if not found then
        raise exception '계좌를 찾을 수 없습니다.';
    end if;

    delete from public.pia_transactions where account_id = p_account_id and date between p_from and p_to;
    insert into public.pia_transactions
        (account_id, date, traded_on, number, flow, remark, name, symbol, currency, quantity, amount)
    select p_account_id, (r ->> 'date')::date, (r ->> 'traded_on')::date, r ->> 'number', r ->> 'flow', r ->> 'remark', r ->> 'name',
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

-- 날짜별 평가액을 남긴다. 실행기와 알림 함수가 함께 쓴다. 이미 확정된 날은 추정값으로 바꾸지 않는다.
create or replace function public.pia_record_daily(p_rows jsonb)
returns void
language sql
security invoker
set search_path = ''
as $$
    insert into public.pia_daily_snapshots as saved (account_id, date, value, is_estimate, balance)
    select (r ->> 'account_id')::bigint, (r ->> 'date')::date, (r ->> 'value')::numeric,
           (r ->> 'is_estimate')::boolean, nullif(r -> 'balance', 'null'::jsonb)
    from jsonb_array_elements(p_rows) r
    on conflict (account_id, date) do update
        set value = excluded.value, is_estimate = excluded.is_estimate, balance = excluded.balance
        where saved.is_estimate or not excluded.is_estimate;
$$;

-- 자산 추이. [["2026-12-26", 계좌 id, "1000000", 추정 여부], …] 를 날짜순으로 준다.
-- 행으로 돌려주면 PostgREST 의 한 번에 1000행 제한에 걸려 최근 기록이 잘린다.
create or replace function public.pia_daily_history()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
    select coalesce(jsonb_agg(jsonb_build_array(date, account_id, value::text, is_estimate) order by date, account_id), '[]')
    from public.pia_daily_snapshots;
$$;

-- ── 접근 권한 ─────────────────────────────────────────────────
-- 로그인한 사용자에게만 준다. 비로그인(anon)에게는 아무 권한도 주지 않는다.

revoke all
    on public.pia_accounts, public.pia_investments, public.pia_asset_classes, public.pia_holdings,
       public.pia_daily_snapshots, public.pia_transactions, public.pia_push_subscriptions, public.pia_rebuys
    from anon;
revoke all on public.pia_notify_settings, public.pia_rankings, public.pia_deviations, public.pia_premium_notices
    from anon, authenticated;
revoke execute on function public.pia_track_rebuy() from public, anon;
revoke execute on function public.pia_apply_sync(bigint, jsonb, jsonb) from public, anon;
revoke execute on function public.pia_record_daily(jsonb) from public, anon;
revoke execute on function public.pia_daily_history() from public, anon;
revoke execute on function public.pia_apply_transactions(bigint, date, date, jsonb) from public, anon;
revoke execute on function public.pia_cash_flows() from public, anon;
revoke execute on function public.pia_inherit_classes(bigint) from public, anon;
revoke execute on function
    public.pia_save_investment(bigint, text, text, numeric, numeric, numeric, numeric, numeric, numeric, jsonb, jsonb)
    from public, anon;

grant usage on schema public to authenticated;
grant select, insert, update, delete
    on public.pia_accounts, public.pia_investments, public.pia_asset_classes, public.pia_holdings,
       public.pia_daily_snapshots, public.pia_transactions, public.pia_push_subscriptions, public.pia_rebuys
    to authenticated;
grant select on public.pia_rankings to authenticated;
grant execute on function public.pia_apply_sync(bigint, jsonb, jsonb) to authenticated;
grant execute on function public.pia_record_daily(jsonb) to authenticated, service_role;
grant execute on function public.pia_daily_history() to authenticated;
grant execute on function public.pia_apply_transactions(bigint, date, date, jsonb) to authenticated;
grant execute on function public.pia_cash_flows() to authenticated;
grant execute on function public.pia_inherit_classes(bigint) to authenticated;
grant execute on function
    public.pia_save_investment(bigint, text, text, numeric, numeric, numeric, numeric, numeric, numeric, jsonb, jsonb)
    to authenticated;

-- 알림 함수(pia-notify)가 쓰는 서버 전용 역할. 모든 사용자의 투자를 확인해야 하므로 RLS 를 거치지 않는다.
grant usage on schema public to service_role;
grant select on public.pia_accounts, public.pia_investments, public.pia_asset_classes, public.pia_holdings, public.pia_rebuys
    to service_role;
grant update (is_notified) on public.pia_rebuys to service_role;
grant update (price, price_updated_at) on public.pia_holdings to service_role;
grant update (notified_reason, notified_rank) on public.pia_investments to service_role;
grant select, insert, update on public.pia_daily_snapshots to service_role;
grant select, delete on public.pia_push_subscriptions to service_role;
grant select, update on public.pia_notify_settings to service_role;
grant select, insert on public.pia_rankings to service_role;
grant select, insert, update on public.pia_deviations to service_role;
grant select, insert, update, delete on public.pia_premium_notices to service_role;

-- ── 예약 작업 ─────────────────────────────────────────────────
-- 매일 한국 시간 10시와 22시에 알림 함수를 부른다. PC 가 꺼져 있어도 동작한다.
-- 실행기나 알림을 켠 적이 없으면 function_url 이 비어 있어 아무 일도 하지 않는다.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.schedule('pia-notify', '0 1,13 * * *', $$
    select net.http_post(
        url := function_url,
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', cron_secret),
        timeout_milliseconds := 60000
    )
    from public.pia_notify_settings
    where function_url is not null
$$);
