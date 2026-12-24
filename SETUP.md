# S Trader — бүх тохиргооны нөөц (SETUP)

> Энэ файлыг компьютер дээрээ хадгалж аваарай. Энд **нууц утга (token, key) огт бичигдээгүй** — зөвхөн нэр, хаана байгаа, яаж дахин тохируулах нь бий. Token/key-үүдээ өөрийн нууц үгийн менежер (жишээ нь Bitwarden, 1Password) эсвэл цаасан дээр тусад нь хадгална уу.
>
> Шинэчилсэн: 2026-12-19

---

## 1. Холбоосууд

| Юу | Холбоос |
|---|---|
| 📈 Апп (S Trader) | https://umtdssurgalt-boop.github.io/s-trader-app/ |
| 🤖 Bot Dashboard | https://umtdssurgalt-boop.github.io/s-trader-app/dashboard.html (жишээ өгөгдлөөр: `…/dashboard.html?demo`) |
| 📦 Repo (код) | https://github.com/umtdssurgalt-boop/s-trader-app |
| ⚙️ Actions (ботын ажиллалт) | https://github.com/umtdssurgalt-boop/s-trader-app/actions/workflows/ot-telegram-bot.yml |
| 🔑 Secrets | https://github.com/umtdssurgalt-boop/s-trader-app/settings/secrets/actions |
| 🧩 Variables | https://github.com/umtdssurgalt-boop/s-trader-app/settings/variables/actions |
| 🌐 GitHub Pages тохиргоо | https://github.com/umtdssurgalt-boop/s-trader-app/settings/pages |
| 🧪 Paper дансны файл | https://github.com/umtdssurgalt-boop/s-trader-app/blob/paper-data/paper.json |
| 🕯 Ботын лаа (апп/dashboard уншдаг) | https://github.com/umtdssurgalt-boop/s-trader-app/blob/price-data/bars.json |
| ⏰ cron-job.org (5 мин тутам ботыг асаана) | https://console.cron-job.org/jobs |
| 🔐 GitHub token (PAT) | https://github.com/settings/personal-access-tokens |
| 💬 Telegram BotFather | https://t.me/BotFather |
| 📊 Twelve Data API key | https://twelvedata.com/account/api-keys |

---

## 2. Бүтэц — юу хаана байдаг вэ

| Хэсэг | Хаана | Тайлбар |
|---|---|---|
| Апп | `index.html` (repo-ийн `main` branch) | GitHub Pages-ээр нийтлэгддэг (Settings → Pages → `main` / root) |
| Dashboard | `dashboard.html` | Апптай ижил домэйн тул browser-ийн тохиргоо хуваалцана |
| Утасны апп (PWA) | `manifest.webmanifest`, `sw.js`, `icon-*.png`, `apple-touch-icon.png` | Утсан дээр "Add to Home Screen" |
| Telegram бот + paper trading | `bot/bot.js`, `bot/lib/*.js` | Аппын OT кодыг `index.html`-ээс шууд уншина |
| Ботын хуваарь | `.github/workflows/ot-telegram-bot.yml` | GitHub Actions, cron `*/5` + гараар/cron-job.org-оор асаана |
| Ботын төлөв (илгээсэн дохио, 1м кэш) | GitHub Actions **cache** (`ot-bot-state-*`) | Алга болвол бот өөрөө дахин эхэлнэ (хэдэн давхар мессеж ирж магадгүй) |
| Paper данс | **`paper-data`** branch → `paper.json` (OT), `paper-se.json` (⚡ A+ Setup, $500) | Бот commit хийнэ. Дансыг 0-ээс эхлүүлэх бол энэ branch-ийг устга |
| Ботын лаа | **`price-data`** branch → `bars.json` | Run бүрт дарж бичигдэнэ (1м–1d) |
| OT win-rate судалгаа | PR #13-ийн `bot/research/` (merge хийгдээгүй) | Товч үр дүн: project-ийн `research/ot-winrate.md` |
| Бот тайлбар | `bot/README.md` | Бүх тохиргооны дэлгэрэнгүй |

---

## 3. GitHub Secrets (нууц) — зөвхөн НЭР

Settings → Secrets and variables → Actions → **Secrets**

| Нэр | Заавал уу | Юунд | Хаанаас авах |
|---|---|---|---|
| `TELEGRAM_BOT_TOKEN` | ✅ заавал | Telegram руу мессеж илгээх | @BotFather → `/mybots` → бот → **API Token** |
| `TELEGRAM_CHAT_ID` | үгүй | Аль чат руу илгээх. Хоосон бол бот `/start` бичсэн чатыг өөрөө олно | Бот анх ажиллахад ID-г мессежээр илгээдэг |
| `TWELVEDATA_KEY` | санал болгоно (одоо ашиглаж байгаа) | Бодит XAU/USD spot үнэ (TradingView-тэй ойр) | twelvedata.com → API Keys (үнэгүй, 800 хүсэлт/өдөр) |
| `OANDA_TOKEN` | үгүй (одоо байхгүй) | OANDA v20 bid үнэ. ⚠️ OANDA Global **MT5** данс token өгдөггүй | OANDA → Manage API Access |

> Secret-ийн утгыг GitHub дахин харуулдаггүй. Мартвал шинээр үүсгэж (BotFather → **Revoke current token**, Twelve Data → шинэ key) secret-ээ шинэчилнэ.

**cron-job.org-д ашигладаг GitHub token (fine-grained PAT):** зөвхөн `s-trader-app` repo, **Actions: Read and write** эрхтэй. Хугацаа нь дуусвал (github.com/settings/personal-access-tokens) шинэ token үүсгээд cron-job.org дээрх `Authorization` header-ийг солино.

---

## 4. GitHub Variables (нууц биш тохиргоо)

Settings → Secrets and variables → Actions → **Variables**. Хоосон орхивол **анхдагч** утга ажиллана. Доорх "Одоогийн" багана нь бидний ярилцаж тохиролцсон утга — GitHub дээр яг юу байгааг Variables хуудаснаас шалгаж энд бичиж аваарай.

### Бот

| Variable | Анхдагч (код дотор) | Одоогийн / тайлбар |
|---|---|---|
| `BOT_TFS` | `1m,5m,15m,30m,1h` | Шалгах хүрээ (2026-12-19 сонгосон) |
| `FILTER` | `on` | Entry шүүлтүүр — Telegram signal, paper арилжаа хоёуланд. `off` = унтраах |
| `FILTER_SE_KZ` | бүх цаг | ⚡ entry-ийн зөвшөөрөх цаг, Нью-Йоркийн цагаар. `2-5,7-11` = зөвхөн Лондон, Нью-Йорк (УБ-аар өвөл 15–18, 20–24, зун 14–17, 19–23) |
| `FILTER_SE_HTF` | `on` | ⚡ entry-д 1ц, 4ц-ийн EMA50 хоёулаа entry-ийн талд налсан байх. `off` = шалгахгүй |
| `FILTER_SE_COND` | `0` | Мөн хувь, ⚡ A+ Setup (шилжүүлэгчийн эхэнд entry)-д (`0` = шалгахгүй) |
| `FILTER_COND` | `75` | "⭐ OT нөхцөл" самбарын 5 нөхцөлийн доод хувь (75 → 5-аас 4). `0` = шалгахгүй |
| `FILTER_SHIFT` | `1.2` | Шилжүүлэгч үндсэн хөдөлгөөнөөс хамгийн багадаа хэд дахин урт байх (OT, урьдчилсан дохио; A+ Setup-д `FILTER_SE_SHIFT=on` бол). `0` = шалгахгүй |
| `FILTER_OT_COLOR` | `1m` | OT Setup-ын энэ хүрээнүүдэд шилжүүлэгч том цагийн лааг зөв өнгөөр дамнасан байх ёстой (1м → 15м лаа: BUY ногоон-ногоон, SELL улаан-улаан). Жагсаалтаар `1m,5m` гэж өргөтгөж болно, `off` = шалгахгүй |
| `FILTER_SE_SHIFT` | `off` | Богино шилжүүлэгчийн дүрмийг ⚡ A+ Setup (шилжүүлэгчийн эхэнд entry)-д ч хэрэглэх. `off` = зөвхөн OT (хэрэглэгч 2026-12-24), `on` = A+ Setup-д ч |
| `FILTER_DIR` | `strict` | Олон цаг, scalp чиглэл (`FILTER_DAY=on` бол өдөр ч): `strict` = бүгд entry-ийн талд, `soft` = аль нь ч эсрэг биш, `off` = шалгахгүй |
| `FILTER_DAY` | `off` | Өдрийн чиглэлийг A+ Setup, OT Setup-ын чиглэлийн шүүлтүүрт оруулах. `off` = зөвхөн мэдээлэл (хэрэглэгч 2026-12-24), `on` = шалгана |
| `BOT_EVENTS` | `start,signal,setup,entry,result` | Илгээх дохионы төрөл |
| `BOT_PROFIT_USD` | `100` | TP3 хүрэхэд олох ашиг → lot |
| `BOT_MAX_LOSS_USD` | `50` | Дохионы lot: SL хүрэхэд алдах дээд хязгаар ($) |
| `BOT_SOURCE` | `auto` | `auto` = MT5 EA (шинэ бол) → Twelve Data → OANDA → Binance PAXG. Бусад: `mt5` (MT5, унтарвал Twelve Data), `td`, `oanda`, `xau`, `paxg` |
| `OANDA_ENV` | автомат | `practice` / `live` |

### Paper trading (хуурамч данс)

| Variable | Анхдагч | Тайлбар |
|---|---|---|
| `PAPER_ENABLED` | асаалттай | `0` = унтраах |
| `PAPER_BALANCE` | `2000` | Эхлэх данс ($), зөвхөн анх үүсгэхэд |
| `PAPER_RISK_PCT` | `10` | Нэг арилжааны дээд эрсдэл — дансны **10%** |
| `PAPER_PROFIT_USD` | `100` | TP1+TP2+TP3 бүгд хүрвэл **$100** (lot = 100 ÷ (⅔ × \|TP3−entry\| × 100), 10%-иар хязгаарлана) |
| `PAPER_DAILY_LOSS_PCT` | `30` | Өдрийн алдагдлын хязгаар **30%** (УБ цагаар) |
| `PAPER_NEWS_MIN` | `30` | USD High мэдээний **±30 мин** шинэ арилжаа нээхгүй, `0` = унтраах |
| `PAPER_MAX_OPEN` | `3` | Нэг дор нээлттэй арилжаа |
| `PAPER_SE` | `on` | ⚡ A+ Setup (шилжүүлэгчийн эхэнд entry)-г тусдаа paper дансаар арилжаалах (`off` = зөвхөн дохио) |
| `PAPER_SE_BALANCE` | `500` | ⚡ A+ Setup дансны эхлэх дүн |
| `PAPER_SE_MAX_OPEN` | `3` | ⚡ арилжааны нэг дор нээлттэй тоо |
| `PAPER_PB` | `on` | ↩ Pullback Setup-ыг OT Setup-ийн дансанд арилжаалах. `off` = шинээр нээхгүй |
| `PAPER_PB_TFS` | `1m,5m` | Pullback Setup-ын хүрээ (`BOT_TFS`-д байх ёстой) |
| `PAPER_PB_RR` | `2` | 1-ийн цэг хүртэлх зай ÷ SL-ийн зай үүнээс бага бол орохгүй |
| `PAPER_PB_MIN_SL` | `1.5` | SL-ийн хамгийн бага зай ($ үнэ). Үүнээс ойр SL-ийг spread иддэг |
| `PAPER_PB_MAX_OPEN` | `3` | Pullback Setup-ын нэг дор нээлттэй тоо (`PAPER_MAX_OPEN`-оос тусдаа) |
| `PAPER_MODE` | `part` | (single горим) ⅓·⅓·⅓; TP1 → SL entry, TP2 → SL TP1 |
| `PAPER_LEG_TP` | `f1:tp2,f2:tp3,f3:tp2` | (scale) оролт бүрийн TP: Эргэлт → TP2, Zone → TP3, 1 → TP2 |
| `PAPER_BE` | `3` | (scale) лаа оролтоос TP чиглэлд $3 (эсвэл `50%` = замын хагас) явж хаагдвал SL → entry-ийн дэргэд · `off` |
| `PAPER_BE_OFF` | `1` (two), шимтгэл (scale) | BE SL-ийг entry-ээс хэдэн $ ашигт талд тавих |
| `PAPER_ENTRY` | `two` | `two` = **үндсэн 2 оролт**: Entry 1 = 1-ийн цэг, Entry 2 = Entry Zone; TP $100, SL нийт ≤ $50; TP1 → 2 оролтын SL entry +$1 (BE), TP2 → ашгийн 70%, TP3 → үлдсэн · `scale` = 3 хэсэгчилсэн оролт · `single` = зөвхөн 1-ийн цэгт |
| `PAPER_MAX_LOSS_USD` | `50` | (two) нэг арилжааны алдагдлын дээд хязгаар ($, шимтгэлтэй, 2 оролт нийлээд). Lot үүгээр багасна; 0.01 lot ч хэтэрвэл тэр оролтыг хийхгүй |
| `PAPER_TP2_PCT` | `70` | (two) TP2 дээр авах ашгийн хувь, үлдсэн lot TP3 хүртэл. 0.01 lot хуваагдахгүй тул TP2 дээр бүтнээрээ хаагдана |
| `PAPER_HTF_EXIT` | `off` | (two) оролт хийсэн том цагийн лаа (1м→15м, 5м→1ц, 15м/30м→4ц, 1ц→1өдөр, UTC) хаагдахад арилжааг дуусгах хүрээнүүд. Анхдагчаар аль нь ч биш: арилжаа том цаг шилжсэн ч TP / SL / BE хүртэл үргэлжилнэ (дээд хугацаа `PAPER_MAX_BARS`). Жишээ `1m,5m` = 1м, 5м-ийг том цагийн лаанд дуусгах · `on` = бүгд |
| `PAPER_HTF_HOLD` | `on` | (two, 1м) Зөвхөн `PAPER_HTF_EXIT`-д `1m` байвал үйлчилнэ. 15м лаа хаагдахад 30м, 1ц лаа хоёулаа арилжааны талд бол хаахгүй барьж, дараагийн 15м лаанд дахин шалгана. Шилжүүлэгч бүтэн цаг дамнасан бол TP / SL хүртэл барина. `off` = 15м лаа хаагдахад шууд дуусгана |
| `PAPER_COST` | `0.3` | Spread/шимтгэл ($ үнэ) |
| `PAPER_TFS` | `1m,5m,15m` | Жишээ `15m,30m,1h` |
| `PAPER_FILTERS` | — | ⏳ PR #13 (нээлттэй, merge хийгдээгүй) нэмнэ: `htf` (1ц+4ц EMA50 чиг), `kz` (killzone), `break`. 2026-12-26 хүртэл paper-ийг ажиглаад шийдэхээр тохиролцсон. Одоогийн `main` дээр байхгүй |

### MT5 DEMO арилжаа (OT_Bridge — `mt5/README.md`)
| Variable | Анхдагч | Утга |
|---|---|---|
| `MT5_ENABLED` | асаалттай | `0` = MT5-д дохио (`price-data/signals.csv`) илгээхгүй |
| `MT5_TFS` | paper-ийн хүрээ | Жишээ `5m,15m` |
| `MT5_SE` | асаалттай | `0` = A+ Setup-ыг MT5-д илгээхгүй |
| `MT5_PB` | асаалттай | `0` = Pullback Setup-ыг MT5-д илгээхгүй (EA v2.10+) |
| `MT5_KILL` | `0` | `1` = EA бүх limit-ийг цуцалж, позицийг хаана |
| `MT5_EXP_MIN` | `10` | Дохионы хүчинтэй хугацаа (мин) |

Код дотор бас: `PAPER_WEEKEND` (Баасан 17:00 – Ням 18:00 NY шинэ арилжаагүй), `PAPER_MAX_BARS` (400 лаа) — workflow-д дамжуулдаггүй, анхдагчаар ажиллана.

---

## 5. Аппын тохиргоо (browser дотор хадгалагддаг)

Аппын бүх товч, сонголт таны **browser-ийн localStorage**-д хадгалагддаг — GitHub дээр биш. Browser цэвэрлэх, өөр компьютер/утас ашиглахад алга болно. Тиймээс:

### 💾 Нөөцлөх (Export)
1. Аппыг нээ → дээд мөрөнд **💾 Тохиргоо** товч.
2. **⬇️ Файл татах** → `s-trader-settings-ОН-САР-ӨДӨР.json` татагдана. Энэ файлыг SETUP.md-тэй хамт хадгал.
3. Анхдагчаар **API key/token орохгүй** (Claude key, OANDA token, ntfy topic). Тэдгээрийг оруулах бол "API key / token-уудыг оруулах"-ыг чагтал — тэр файлыг хэнд ч бүү өг.

### ⬆️ Сэргээх (Import)
1. Шинэ browser/утсан дээр аппыг нээ → **💾 Тохиргоо** → **⬆️ Файлаас сэргээх** → JSON файлаа сонго → OK.
2. Хуудас өөрөө дахин ачаалагдана. Key-гүй файл сэргээхэд одоо байгаа key-үүд хэвээр үлдэнэ.

Dashboard (`dashboard.html`) апптай ижил хаягтай тул нэг файл хоёуланг нь хамарна.

### Хадгалагддаг тохиргоонууд

| Түлхүүр | Юу |
|---|---|
| `sTraderPip` | Pip → $ / lot тооцоо (горим `tp`, $100; OT $150) |
| `sTraderRisk`, `sTraderType`, `sTraderChk` | Эрсдэлийн тооцоолуур, трейдерийн төрөл, арилжааны өмнөх checklist |
| `sTraderBrain` | 🧠 Тархи: session/мэдээний шүүлтүүр (Ази off, Лондон/NY on), Claude model, (Claude key) |
| `sTraderBT` | Backtest-ийн тохиргоо |
| `sTraderShift`, `sTraderHtfAl` | ШИЛЖҮҮЛЭГЧ дохио, HTF/SL анхааруулга |
| `sTraderPhone` | 📱 Утасны мэдэгдэл (горим `start`), (ntfy topic) |
| `sTraderSrc2` | Үнийн эх үүсвэр (анхдагч `bot` = ботын Twelve Data лаа) |
| `sTraderJournal`, `sTraderDays` | Арилжааны журнал, өдрийн төлөвлөгөө |
| `sTraderOtLog`, `sTraderOtWk` | OT суралцах лог, 7 хоногийн тайлан |
| `sTraderFund` | Fundamental (макро) оноо |
| `sTraderBg`, `sTraderEnTab`, `sTraderSigMin`, `sTraderOcMini`, `sTraderScMini`, `sTraderCeleSnd`, `sTraderIosTip` | Харагдац (арын зураг, таб, жижигрүүлсэн самбар, дуу) |
| `goldHL`, `goldNotif`, `goldNews` | H/L эвдрэлийн анхааруулга, мэдэгдэл, өөрийн нэмсэн мэдээ |
| `sTraderOanda`, `sTraderOandaEnv` | Dashboard-ын OANDA token (нууц) |

---

## 6. Сэргээх — repo устсан эсвэл zip-ээс

**zip/файлаас:** project-ийн `gold-app/s-trader-app.zip` эсвэл GitHub → **Code → Download ZIP**-ээр бүх код татагдана (энэ файлыг ч бас компьютер дээрээ хадгал).

1. github.com → **New repository** → нэр `s-trader-app`, **Public** (GitHub Pages үнэгүй байхын тулд).
2. **Add file → Upload files** → zip-ийн доторх бүх файлыг (`.github/` хавтас орно!) чирч оруул → Commit. (`.github` харагдахгүй бол компьютер дээр нуугдсан файлуудыг харуулах, эсвэл GitHub Desktop ашигла.)
3. **Settings → Pages** → Source: *Deploy from a branch* → `main` / `(root)` → Save. 1–2 минутын дараа апп нээгдэнэ.
4. **Settings → Actions → General** → *Workflow permissions* → **Read and write** (paper дансыг commit хийхэд хэрэгтэй).
5. Доорх 7-р хэсгийн дагуу secrets, variables, cron-job.org-оо тохируул.
6. Апп дээр **💾 Тохиргоо → Сэргээх**-ээр browser-ийн тохиргоогоо оруул.
7. Paper данс: хуучин `paper.json` хадгалсан бол шинэ `paper-data` branch-д оруулж болно; үгүй бол бот $10,000-аас шинээр эхэлнэ.

> Хэрэв repo нэр/эзэмшигч өөр болбол `index.html` ба `dashboard.html` доторх `umtdssurgalt-boop/s-trader-app` хаягийг шинэ хаягаар солих хэрэгтэй (raw.githubusercontent.com-оос paper/лаа уншдаг).

---

## 7. 0-ээс дахин тохируулах

### 7.1 Telegram бот
1. Telegram → **@BotFather** → `/newbot` → нэр (жишээ `S Trader OT`) → `_bot`-оор төгссөн username.
2. Өгсөн token-ийг хуулж ав (хэнд ч бүү үзүүл).
3. Шинэ ботоо нээгээд **`/start`** гэж бич.
4. GitHub Secrets → `TELEGRAM_BOT_TOKEN` = token.

### 7.2 Twelve Data (XAU/USD үнэ)
1. twelvedata.com дээр үнэгүй бүртгүүл → **API Keys** → key-г хуул (32 тэмдэгт орчим, зөвхөн key — URL биш).
2. Шалгах: browser-т `https://api.twelvedata.com/time_series?symbol=XAU/USD&interval=1min&outputsize=3&apikey=KEY` → `"values"` гарах ёстой.
3. GitHub Secrets → `TWELVEDATA_KEY` = key.

### 7.3 Variables
4-р хэсгийн хүснэгтээс өөрчлөх хэрэгтэйгээ л нэм (жишээ `BOT_TFS` = `1m,5m,15m,30m,1h`). Бусдыг хоосон орхиход анхдагч ажиллана.

### 7.4 Анх асаах
Actions → **OT Telegram bot** → **Run workflow** → `main` → Run. Telegram-д "эхэллээ" мессеж ирвэл болсон (chat ID-г ч мөн илгээнэ).

### 7.5 cron-job.org (5 мин тутам найдвартай асаах)
GitHub-ийн өөрийн cron (`*/5`) ихэвчлэн хоцордог/алгасдаг тул cron-job.org ашиглана.
1. **GitHub token:** github.com/settings/personal-access-tokens → **Generate new token (fine-grained)** → Repository access: *Only select* → `s-trader-app` → Permissions: **Actions → Read and write** → Generate → хуул.
2. **cron-job.org** → бүртгүүл → **Create cronjob**:
   - URL: `https://api.github.com/repos/umtdssurgalt-boop/s-trader-app/actions/workflows/ot-telegram-bot.yml/dispatches`
   - Schedule: **Every 5 minutes**
   - Advanced → Request method: **POST**
   - Headers:
     - `Authorization`: `Bearer ТАНЫ_TOKEN`
     - `Accept`: `application/vnd.github+json`
     - `X-GitHub-Api-Version`: `2022-11-28`
     - `Content-Type`: `application/json`
   - Request body: `{"ref":"main"}`
3. **Test run** → хариу **204** бол зөв. Actions таб дээр шинэ run гарч ирнэ.

### 7.5б MT5 үнэ дамжуулагч EA (OT_Feed) — TradingView OANDA-тай яг ижил үнэ
Дэлгэрэнгүй: `mt5/OT_Feed.md`. Товчоор:
1. MT5 → **Tools → Options → Expert Advisors** → ✅ *Allow WebRequest for listed URL* → `https://api.github.com` нэмнэ.
2. `mt5/OT_Feed.mq5`-г MetaEditor-оор compile хийнэ (MQL5\Experts).
3. XAUUSD chart дээр EA-г тавьж `InpToken` = §7.5-ийн token (**Actions: Read and write**) → OK. Chart-ын зүүн дээд буланд "✓ OK" гарна.
4. MT5 компьютер асаалттай байх хугацаанд бот MT5-ийн bid үнийг ашиглана (run логт `MT5 feed:` мөр). Унтарвал 3 минутын дараа Twelve Data руу автоматаар шилжинэ.

### 7.5в MT5 DEMO данс дээр арилжаалах EA (OT_Bridge)
`mt5/README.md`-ийн 7 алхам. WebRequest хаяг, token нь OT_Feed-ийнхтэй ижил. Зөвхөн DEMO, Hedging данс.

### 7.6 Утасны апп
Утасны browser-ээр аппыг нээ → **📱 App** → (Android) *Install* / (iPhone Safari) Share → **Add to Home Screen** → мэдэгдлийг зөвшөөр.

### 7.7 Нууц үгийн түгжээ (сонголттой)
1. `lock-setup.html` хуудсыг нээж нууц үгээ 2 удаа оруулаад **Hash үүсгэх** дарна (нууц үг хаашаа ч илгээгдэхгүй).
2. Гарсан `pbkdf2$…` мөрийг `lock.js` доторх `var S_LOCK = '';` хашилтын дунд тавьж commit хийнэ.
3. Төхөөрөмж бүр нэг удаа нууц үг асууж, дараа нь санана. **🔒 Түгжих** товч дахин түгжинэ.
4. Унтраах: `S_LOCK = ''`. Солих: шинэ hash үүсгэж солино (бүх төхөөрөмж дахин асууна).
5. Нууц үгээ мартвал: дахин hash үүсгээд `lock.js`-г солино. Энэ бол хөнгөн түгжээ: repo нээлттэй тул код, paper-data-г GitHub-аас харж болно.

---

## 8. Хэрэгтэй үед

| Асуудал | Шийдэл |
|---|---|
| Telegram мессеж ирэхгүй | Actions таб дээр сүүлийн run улаан эсэх → лог. Token хүчингүй бол BotFather-ээс шинэ token → secret шинэчил |
| Run огт гарахгүй | cron-job.org job идэвхтэй эсэх, PAT хугацаа дууссан эсэх (401/403) |
| Үнэ PAXG болчихсон | `TWELVEDATA_KEY` буруу/хязгаар хэтэрсэн (800/өдөр). Run логт "эх үүсвэр" мөрийг хар |
| MT5 үнэ ирэхгүй (логт "MT5 feed ирээгүй") | MT5 chart-ын зүүн дээд буланд алдааг хар: 4014 = WebRequest URL нэмээгүй, 401/403 = token, 422 = main хуучин |
| Paper дансыг 0-ээс эхлүүлэх | `paper-data` branch-ийг устга (Branches хуудас) |
| Апп хуучин хувилбар харуулна | Хуудсыг Ctrl+Shift+R (утсан дээр апп хааж нээх) |
| Тохиргоо алга болсон | 💾 Тохиргоо → Сэргээх (JSON файлаас) |

---

## 9. Хадгалах шалгах жагсаалт ✅

- [ ] Энэ `SETUP.md` файл
- [ ] Repo-ийн ZIP (GitHub → Code → Download ZIP)
- [ ] `s-trader-settings-*.json` (апп → 💾 Тохиргоо → Файл татах)
- [ ] `paper.json` (paper-data branch → Download raw) — paper түүхээ хадгалах бол
- [ ] Нууц үгийн менежерт: Telegram bot token, Twelve Data key, GitHub PAT (cron-job.org), cron-job.org нэвтрэх, (Claude API key)
- [ ] GitHub Variables хуудасны дэлгэцийн зураг (одоогийн утгууд)
