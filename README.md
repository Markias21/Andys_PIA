# Andys PIA

여러 계좌에 나뉜 자산을 목표 비중으로 관리하는 패시브 투자 도우미.
비중이 목표에서 벗어나면 어느 계좌에서 무엇을 몇 주 사고팔아야 하는지 알려준다.

지금은 1단계(직접 입력하는 웹앱)까지 만들었다. 증권사 연동과 자동 주문은 아직 없다.
전체 설계는 [ARCHITECTURE.md](ARCHITECTURE.md), 결정한 이유는 [Decisions.md](Decisions.md)에 있다.

## 처음 준비하기

### 1. Supabase

Andys_PFmanager와 같은 프로젝트를 쓴다. 새 프로젝트를 만들지 않는다.
이 앱이 만드는 테이블과 함수에는 모두 `pia_`(Edge Function은 `pia-`)가 붙어 PFmanager와 섞이지 않는다.

1. PFmanager가 쓰는 프로젝트의 **SQL Editor**에 [`supabase/schema.sql`](supabase/schema.sql)을 붙여넣고 실행한다. 여러 번 실행해도 안전하다.
2. 로그인은 PFmanager에서 쓰던 이메일과 비밀번호로 한다. 가입 설정은 PFmanager가 쓰고 있으므로 바꾸지 않는다.
3. Project URL과 Publishable key(`sb_publishable_…`)는 PFmanager와 같은 값이다. `service_role`·`secret` 키는 쓰지 않는다.

### 2. PC에서 실행하기

[Node.js](https://nodejs.org) 20 이상이 필요하다. 따로 설치할 패키지는 없다.

```bash
cp .env.example .env      # URL 과 Publishable key 를 채운다
npm run dev               # http://localhost:3000
npm test                  # 테스트
```

### 3. 시세 조회 켜기

종목 검색, 현재가, 환율은 Supabase Edge Function `pia-quotes`가 네이버 증권에서 대신 받아 온다.
배포하지 않아도 앱은 동작하지만 현재가를 직접 입력해야 하고, 외화 자산은 환율을 몰라 계산하지 못한다.

1. https://supabase.com/dashboard/account/tokens 에서 액세스 토큰을 만든다.
2. GitHub 저장소의 **Settings → Secrets and variables → Actions**에 아래 시크릿을 넣는다.
3. **Actions → Deploy Edge Functions to Supabase → Run workflow**를 누른다.

| 시크릿 | 값 | 쓰는 곳 |
|---|---|---|
| `SUPABASE_URL` | Project URL | 웹앱 배포 |
| `SUPABASE_ANON_KEY` | Publishable key | 웹앱 배포 |
| `SUPABASE_ACCESS_TOKEN` | 1번에서 만든 토큰 | 시세 함수 배포 |
| `SUPABASE_PROJECT_REF` | `https://<여기>.supabase.co` | 시세 함수 배포 |

### 4. 휴대폰에서 쓰기

1. 저장소의 **Settings → Pages → Source**를 **GitHub Actions**로 바꾼다.
2. `main`에 푸시하면 테스트를 통과한 뒤 자동으로 배포된다.
3. 배포된 주소를 휴대폰에서 열고 '홈 화면에 추가'를 누른다.

### 5. 키움 계좌 연결 확인하기

PC에서 계좌의 잔고를 조회해 그 화면에만 보여준다. 주문하지 않고, 어디에도 저장하지 않는다.
아직 앱의 계좌에는 반영되지 않는다. [Node.js](https://nodejs.org) 20 이상이 필요하다.

1. [키움 REST API](https://openapi.kiwoom.com)에서 사용 신청을 하고 이 PC의 공인 IP와 연결할 계좌를 등록한다.
2. 계좌마다 App Key와 App Secret을 내려받는다. 한 번만 내려받을 수 있다.
3. 내려받은 파일을 이름을 바꾸지 말고 `C:\Users\사용자이름\.andys-pia\keys` 폴더로 **옮긴다**. 폴더는 4번을 한 번 실행하면 만들어진다.
4. 다시 `node agent/check.js`를 실행한다. 처음에는 새 비밀번호를 정한다. 키를 암호화하고 원래 파일을 지운 뒤 잔고를 보여준다.
5. 키움증권 앱의 잔고와 비교한다.

다음부터는 실행할 때 비밀번호만 입력한다. 계좌를 추가하거나 키를 다시 발급받으면 3번부터 되풀이한다.
비밀번호는 다른 곳에서 쓰지 않는 12자 이상으로 정하고, 터미널에만 입력한다. 잊으면 되찾을 수 없어 키를 다시 발급받아야 한다.
비밀번호를 바꾸려면 키 폴더의 `keys.enc`를 지우고 키를 다시 발급받아 넣는다.

키 파일은 저장소, 클라우드 폴더, 메신저에 두지 않는다. 노출되었다면 키움 포털에서 바로 폐기하고 새로 발급받는다.

## 사용 순서

1. **계좌**: 계좌를 추가하고 보유한 종목과 현금을 넣는다. 앞으로 살 종목은 수량 0으로 넣는다.
2. **투자**: 자산군과 목표 비중을 정한다. 매수에 쓸 현금도 자산군으로 만든다.
3. **담을 자산 고르기**: 자산마다 어느 자산군에 넣을지 고른다. 담지 않은 자산은 총자산에만 포함된다.
4. 비중이 경고 기준을 벗어나면 투자 화면에 계좌별 주문안이 나온다. 거래한 뒤에는 계좌의 수량과 현금을 고친다.
