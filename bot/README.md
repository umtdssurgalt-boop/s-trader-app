# S Trader — OT Telegram дохио бот

Аппын OT (Ochiroo's Theory / A setup) илрүүлэлтийг **яг ижил кодоор** (`index.html`-ээс шууд уншина) 24/7 ажиллуулж, дохиог Telegram руу илгээнэ. Апп, компьютер хаалттай байсан ч ажиллана.

## Ямар мессеж ирэх вэ

| Дохио | Хэзээ |
|---|---|
| ⚡ OT эхэлж байна | Үндсэн хөдөлгөөний дараах pullback-аас шилжүүлэгч эхэлсэн (stage 1) |
| 📣 OT арилжааны дохио | Шилжүүлэгч үндсэн хөдөлгөөний оргил/ёроолыг эвдсэн — урьдчилсан limit, SL, TP3 |
| 📌 OT limit бэлэн | Шилжүүлэгч дуусч pullback эхэлсэн — эцсийн Entry (1), SL (Ш0), TP1/2/3, lot |
| 🎯 Entry идэвхжлээ | Pullback-ийн wick 1-д хүрсэн |
| ✅ TP1 / TP2 · 🏆 TP HIT · ⛔ SL | Арилжааны үр дүн |

Мессеж бүрт тухайн хүрээний сүүлийн ~1000 лааны backtest (win rate, нийт R) хавсарна.

## Тохируулах (5 минут)

### 1. Telegram бот үүсгэх
1. Telegram-аас **@BotFather**-ийг нээгээд `/newbot` гэж бич.
2. Ботын нэр (жишээ: `S Trader OT`), дараа нь `_bot`-оор төгссөн username өг (жишээ: `strader_ot_bot`).
3. BotFather өгсөн **token**-ийг (`123456789:AA...` хэлбэртэй) хуулж ав. Үүнийг хэнд ч бүү үзүүл.
4. Шинэ ботоо нээгээд **`/start`** гэж бич (бот таны чатыг ингэж олно).

### 2. GitHub-д token хадгалах
1. https://github.com/umtdssurgalt-boop/s-trader-app/settings/secrets/actions руу ор.
2. **New repository secret** → Name: `TELEGRAM_BOT_TOKEN`, Secret: token → **Add secret**.
3. (Заавал биш) `TELEGRAM_CHAT_ID` — хоосон орхивол бот `/start` бичсэн чатыг өөрөө олж, ID-г нь мессежээр илгээнэ.

### 3. Асаах
1. **Actions** таб → зүүн талд **OT Telegram bot** → **Run workflow** (эхний удаа гараар туршина).
2. Цаашид 5 минут тутам автоматаар ажиллана.

## Нэмэлт тохиргоо (Settings → Secrets and variables → Actions → **Variables**)

| Variable | Анхдагч | Тайлбар |
|---|---|---|
| `BOT_TFS` | `1m,5m,15m,30m,1h` | Шалгах хүрээ (`1m,5m,15m,30m,1h,4h`) |
| `BOT_EVENTS` | `start,signal,setup,entry,result` | Илгээх дохио. Жишээ нь зөвхөн арилжаа: `setup,entry,result` |
| `BOT_PROFIT_USD` | `150` | TP3 хүрэхэд олох ашиг ($) — lot үүгээр тооцогдоно (аппын OT дүрэм) |
| `BOT_SOURCE` | `auto` | `auto` = `TWELVEDATA_KEY` → `OANDA_TOKEN` → Binance дарааллаар · `td` · `oanda` · `xau` = Binance XAU/USDT futures · `paxg` = PAXG/USDT |
| `OANDA_ENV` | (автомат) | `practice` (demo данс) эсвэл `live`. Хоосон бол token-оор нь өөрөө танина |

## Бодит XAU/USD spot үнэ (Twelve Data) — санал болгох

PAXG/USDT нь спот алтнаас хэдэн доллар зөрдөг. Үнэгүй **Twelve Data** key нэмбэл бот, paper trading, dashboard бүгд XAU/USD spot лаагаар ажиллана (TradingView OANDA:XAUUSD-ээс ихэвчлэн ~$0.2–0.5 зөрүүтэй — брокер бүрийн үнэ бага зэрэг өөр байдаг тул тэгээс зөрүүгүй болох боломжгүй).

1. twelvedata.com дээр үнэгүй бүртгүүлж **API Keys**-ээс key ав.
2. Browser-т `https://api.twelvedata.com/time_series?symbol=XAU/USD&interval=1min&outputsize=3&timezone=UTC&apikey=KEY` нээж `"values"` гарч байгааг шалга.
3. GitHub → Settings → Secrets and variables → Actions → **New repository secret** → `TWELVEDATA_KEY`.

Үнэгүй багц 8 хүсэлт/мин, 800/өдөр тул бот 1м лааг кэшлэж (state), 5м/15м/30м/1ц-ийг 1м-ээс нийлүүлж бүтээнэ → 5 мин тутмын run бүр ихэвчлэн **1 хүсэлт** (≈288/өдөр). Ботын лаа `price-data` branch-ийн `bars.json`-д (нэг commit-оор дарж бичигдэнэ) нийтлэгдэж, dashboard-ын chart яг тэр лааг харуулна (5 мин тутам).

## OANDA v20 token (зөвхөн "OANDA Trade" данстай бол)

TradingView дээрх **OANDA:XAUUSD** chart нь OANDA-ийн **bid** үнээр зурагддаг. ⚠️ OANDA Global Markets-ийн **MT5** данс v20 API token өгдөггүй (MT5-ийн "MCP API Key" нь token биш). `OANDA_TOKEN` secret нэмбэл бот, paper trading, backtest бүгд OANDA-аас XAU/USD bid лаа (price=B) татдаг болж, Telegram дохионы Entry/SL/TP, "одоо" үнэ TradingView OANDA:XAUUSD-тэй яг таарна. Token байхгүй бол өмнөх шигээ Binance PAXG/USDT-ээр ажиллана (PAXG нь спот алтнаас хэдэн доллар зөрдөг).

1. OANDA дээр үнэгүй **demo (practice)** данс нээ (бодит данс байвал түүгээр ч болно).
2. Нэвтрээд **Manage API Access** (Tools → API) хэсгээс **Generate** дарж API token ав.
3. GitHub → Settings → Secrets and variables → Actions → **New repository secret** → Name: `OANDA_TOKEN`, Secret: token.
4. Actions → OT Telegram bot → Run workflow. Telegram мессежийн доор `OANDA XAU/USD` гэж гарвал болсон.

Dashboard-ын live chart дээр **🔑 OANDA үнэ** товчоор ижил token оруулбал chart ч мөн OANDA bid үнээр харагдана (token зөвхөн тухайн browser-т хадгалагдана). Эх үүсвэр PAXG → OANDA солигдоход нээлттэй paper арилжааг entry үнээр хаана (хуучин түвшинг шинэ үнээр дахин тооцож худал үр дүн гаргахгүйн тулд).

## Paper trading (хуурамч мөнгөөр автомат арилжаа)

Бот OT дохио илгээхээс гадна **виртуал данс** дээр өөрөө арилжаа нээж, хаана. Бодит мөнгө оролцохгүй — стратеги бодит цаг хугацаанд хэр ажиллаж байгааг шалгах зорилготой (MT5 руу шилжихээс өмнөх алхам).

| Дүрэм | Анхдагч |
|---|---|
| Арилжаа нээх | OT entry (1-ийн limit) идэвхжмэгц. Limit нь entry-ээс өмнө харагдаж байсан байх ёстой (backtest-тэй ижил, look-ahead-гүй) |
| Оролт (`PAPER_ENTRY=scale`, анхдагч) | **3 хэсэгчилсэн оролт**: ① **Эргэлт** — шилжүүлэгчийн дараах pullback ≥25% болоод арилжааны чиглэлийн лаа өмнөх лааны high/low-г давж хаагдахад · ② **Entry Zone** — pullback ⭐ OT Entry Zone-ийн голд хүрэхэд · ③ **1-ийн цэг** — pullback 1-ийг шалгахад. Бөглөгдсөн дарааллаар нь 1-р, 2-р, 3-р оролт гэж мэдэгдэнэ. Оролт бүр нийт ашгийн ⅓-ийг ($50) TP-үүд хүртэл олохоор lot-оо тооцно, нийт эрсдэл ≤ 5%. TP1 хүрвэл бөглөгдөөгүй оролтыг цуцална; P/L, BE нь дундаж entry-ээс. `single` = хуучин нэг оролт (1-ийн цэг) |
| SL / TP | SL = Ш0, TP1/TP2/TP3 = аппын OT түвшин (pullback гүнзгийрвэл TP3 шинэчлэгдэнэ) |
| Lot | TP1+TP2+TP3 бүгд хүрвэл **$150** ашиг гарахаар (⅓-оор хаадаг тул lot = 150 ÷ (⅔ × \|TP3 − entry\| × 100)). Гэхдээ SL-ийн эрсдэл дансны **5%**-аас хэтэрвэл lot-ыг 5%-д багасгана |
| Мэдээний шүүлтүүр | USD **High impact** мэдээний (ForexFactory + FOMC/CPI/NFP хуваарь) **±30 минутад** шинэ арилжаа нээхгүй. Telegram дохионд мөн анхааруулга нэмэгдэнэ |
| Удирдлага | ⅓ TP1 дээр хааж SL → entry (**break-even**), ⅓ TP2 дээр хааж SL → TP1, ⅓ TP3 |
| Өдрийн хязгаар | Тухайн өдөр (УБ цаг) −**10%** (2 бүтэн 5%-ийн SL) алдвал шинэ арилжаа нээхгүй |
| Нэг дор | ≤ **3** нээлттэй арилжаа |
| Амралтын өдөр | Баасан 17:00 – Ням 18:00 (NY) шинэ арилжаа нээхгүй |
| Шимтгэл | $0.30 үнэ (spread + commission) арилжаа бүрт |
| Хугацаа | 400 лаанд хаагдаагүй бол зах зээлийн үнээр хаана |

**Telegram мессеж:** 🧪📥 арилжаа нээлээ · ✅ TP1 (⅓ хаалаа, SL→entry) · ✅✅ TP2 (⅓ хаалаа, SL→TP1) · 🔒 TP1 дээр хаагдсан · 🏆 TP3 / ⛔ SL / ↩️ BE (үр дүн + данс) · 🛑 өдрийн хязгаар · 📰 мэдээний улмаас алгассан · 📊 **өдрийн тайлан** (УБ-ын шөнө дундын дараа: өдрийн P/L, 7 хоног, бүх үеийн win rate, PF, max DD, **хүрээ тус бүрийн** (1м/5м/15м/30м/1ц) үр дүн, данс).

**Апп дээр:** "🧪 Paper trading" хэсэг (Backtest-ийн доор) — данс, equity, өнөөдрийн P/L, win rate, PF, max DD, данс өсөлтийн график, нээлттэй арилжаа (апп-ын live үнээр P/L), өдөр тутмын болон хүрээ тус бүрийн үр дүн, арилжааны журнал. Минут тутам шинэчлэгдэнэ.

**🤖 Bot Dashboard:** `dashboard.html` (https://umtdssurgalt-boop.github.io/s-trader-app/dashboard.html, эсвэл Paper trading хэсгийн "🤖 Bot Dashboard нээх" товч) — ботын бүрэн хяналтын самбар: ботын төлөв / сүүлийн ажиллалт (GitHub Actions), live PAXG үнэ, данс/equity, цэвэр P/L, win rate, PF, expectancy, max/одоогийн drawdown, streak, дундаж хугацаа, equity + drawdown график, өдөр тутмын P/L, үр дүнгийн хуваарилалт, TP1/TP2/TP3 хүрэлт, нээлттэй арилжааны явц (SL→TP3 шугам дээр), хүрээ/загвар/сешн/чиглэл/гараг/цагаар задаргаа, хайлт+шүүлттэй журнал, CSV татах, тохиргоо. Хугацаа (өнөөдөр/7/30/бүх), хүрээ, чиглэл, загвар, сешнээр шүүнэ. `?demo` нэмбэл жишээ өгөгдлөөр харагдана.

**📺 Live chart + арилжааны шинжилгээ** (dashboard дээр): TradingView Lightweight Charts дээр ботын арилжаалдаг үнийн лаа (OANDA token оруулсан бол OANDA XAU/USD bid, 2 сек тутам; үгүй бол Binance PAXG/USDT websocket), ботын арилжааны entry ▲▼ / TP ● / гарсан ■ тэмдэг. Арилжаа сонговол (журналын мөр, нээлттэй арилжааны карт, эсвэл хажуугийн жагсаалтаас) Entry / SL / одоогийн SL / TP1–3 шугам зурагдаж, түвшин бүрийн зай, хүрсэн цаг, MFE/MAE, автомат дүгнэлт, явцын түүх гарна. "TradingView XAUUSD" горим нь TradingView-ийн албан ёсны chart widget (бодит алт, ботын түвшингүй).

**Хадгалалт:** данс `paper-data` branch-ийн `paper.json` файлд commit хийгдэнэ (cache биш тул алга болохгүй). Зөвхөн арилжааны үйл явдал болоход (болон цагт нэг удаа) commit гарна. Данс шинээр эхлүүлэх бол `paper-data` branch-ийг устгахад л хангалттай.
> ⚠️ Repo нээлттэй (public) тул `paper.json` (виртуал арилжааны түүх) хэн ч харж болно. Token, chat ID тэнд хадгалагдахгүй.

### Paper тохиргоо (Settings → Secrets and variables → Actions → **Variables**)

| Variable | Анхдагч | Тайлбар |
|---|---|---|
| `PAPER_ENABLED` | асаалттай | `0` = paper trading унтраах |
| `PAPER_BALANCE` | `10000` | Эхлэх данс ($) — зөвхөн анх үүсгэхэд |
| `PAPER_RISK_PCT` | `5` | Нэг арилжааны дээд эрсдэл (% данс) |
| `PAPER_PROFIT_USD` | `150` | Бүх TP хүрвэл олох ашиг ($) — lot үүгээр тооцогдоно |
| `PAPER_NEWS_MIN` | `30` | Мэдээний өмнө/хойно арилжаа нээхгүй хугацаа (мин), `0` = унтраах |
| `PAPER_DAILY_LOSS_PCT` | `10` | Өдрийн алдагдлын хязгаар (%) |
| `PAPER_MAX_OPEN` | `3` | Нэг дор нээлттэй арилжааны дээд тоо |
| `PAPER_MODE` | `part` | `part` = ⅓·⅓·⅓, SL: TP1→entry, TP2→TP1 · `be` = SL мөн адил зөөнө, хэсэгчлэхгүй · `full` = TP3 эсвэл SL |
| `PAPER_COST` | `0.3` | Spread/шимтгэл ($ үнэ) |
| `PAPER_ENTRY` | `scale` | `scale` = 3 хэсэгчилсэн оролт · `single` = зөвхөн 1-ийн цэгт |
| `PAPER_LEGS` | `f1,f2,f3` | `scale` горимд аль оролтыг ашиглах: `f1` = 1-ийн цэгийн setup-ын дараа pullback эргэх үед (эргэлтийн лаа) · `f2` = Entry Zone · `f3` = 1-ийн цэгийг шалгах үед. Жишээ `f2,f3` = эргэлтгүй. Ашиг/эрсдэл сонгосон оролтын тоонд хуваагдана |
| `PAPER_TFS` | ботын бүх хүрээ | Зөвхөн эдгээр хүрээнд арилжаа нээх, жишээ `15m,30m,1h` |
| `PAPER_REENTRY` | `on` | SL авсны дараа үнэ TP чиглэл рүү буцаж **1-ийн цэгт** ирэхэд дахин орох. SL = SL-ийн дараах хамгийн нам/өндөр цэг (−0.1R), TP = анхны TP1/TP2/TP3. Үнэ эхлээд SL-ээс цааш 1R явбал цуцална. RR < `PAPER_RE_MINRR` (0.5) бол орохгүй. `shadow` = зөвхөн тооцоолж тайлагнах, `off` = унтраах, `1h` / `30m,1h` = зөвхөн эдгээр хүрээнд |
| `PAPER_RE_BARS` | `60` | SL-ээс хойш хэдэн лааны дотор 1-ийн цэгт буцаж ирэхийг хүлээх |
| `PAPER_LEARN` | `note` | SL сургамж: `note` = шинэ арилжааны мессежид өмнөх ижил нөхцөлийн үр дүн, SL дүгнэлт · `adapt` = эсрэг чиглэлд голдуу SL авдаг нөхцөлд эрсдэлийг ½ болгох, хамгийн муу нөхцөлийг алгасах · `off` |

**Харьцуулалт:** Actions → **Paper оролтын харьцуулалт** → Run workflow (эсвэл `node bot/paper-bt.js 5m,15m 60 paxg`) — нэг оролт vs 3 хэсэгчилсэн оролтыг түүхэн өгөгдөл дээр paper ботын кодоор гүйлгэж win rate, PF, $, max DD-г хүснэгтээр гаргана.

### 🔬 SL дүн шинжилгээ ба сургамж (`lib/autopsy.js`)
SL авсан арилжаа бүрийн дараа үнийг 120 лаа ажиглаж Telegram-д дүгнэлт илгээнэ:
- 🎯 **Stop hunt** — SL-ийн дараа үнэ буцаж анхны TP1 (TP3) хүрсэн → чиглэл зөв, SL ойр / оролт эрт. SL-ээс хэр доош орж эргэсэн (R)-ийг хэлнэ.
- 🔁 **Эсрэг чиглэл** — SL-ээс цааш 1R+ үргэлжилсэн → чиглэл буруу; entry үеийн EMA50/EMA200, сешнийг заана.
- 〰️ **Хажуу зах** — аль нь ч болоогүй.

Шинэ арилжаа нээгдэхэд ижил нөхцөлтэй (хүрээ · сешн · EMA50 чиг) өмнөх арилжаануудын win %, R, SL-ийн төрлийг "🧠 Өмнөх SL-ийн сургамж" гэж хавсаргана. Өдрийн тайланд SL төрлүүдийн нийлбэр гарна.
Түүхэн судалгаа: `BT_DATA=dir node bot/sl-study.js 5m 15m 30m 1h` (өгөгдөл `bot/research/fetch.js`-ээр, PR #13).

VPS / компьютер дээр `node bot/bot.js --loop` ажиллуулбал данс `bot/paper.json`-д хадгалагдана (`PAPER_FILE`-ээр өөрчилнө).

## Анхаарах зүйл
- **GitHub-ийн сервер АНУ-д байдаг** тул Binance futures (XAU/USDT) хаагддаг → `OANDA_TOKEN` байхгүй бол бот **PAXG/USDT** (data-api.binance.vision) ашиглана, үнэ XAUUSD-ээс хэдэн доллар зөрнө. TradingView-тэй яг таарахын тулд дээрх OANDA тохиргоог хий.
- GitHub-ийн cron 5 минутаас олон болж хоцрох тохиолдол бий → 5м-ээс том хүрээ (15м, 1ц) илүү найдвартай.
- **Илүү хурдан / XAU/USDT үнээр** ажиллуулах бол Ази/Европт байрлах VPS эсвэл асаалттай компьютер дээр:
  ```bash
  git clone https://github.com/umtdssurgalt-boop/s-trader-app.git && cd s-trader-app
  export TELEGRAM_BOT_TOKEN=123456789:AA...
  node bot/bot.js --test     # туршилтын мессеж
  node bot/bot.js --loop     # 60 сек тутам тасралтгүй
  ```
  (Node.js 18+ хэрэгтэй, өөр сан суулгах шаардлагагүй.)
- Командын мөрөөс backtest: `node bot/backtest.js 15m 90 full` (`be`, `part` удирдлагатай).
- Бот бодит брокер дээр арилжаа нээхгүй — зөвхөн мэдэгдэл болон **хуурамч (paper)** данс. Өнгөрсөн үр дүн ирээдүйн баталгаа биш.
