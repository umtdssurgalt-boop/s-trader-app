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
| `BOT_SOURCE` | `auto` | `xau` = Binance XAU/USDT futures, `paxg` = PAXG/USDT |

## Анхаарах зүйл
- **GitHub-ийн сервер АНУ-д байдаг** тул Binance futures (XAU/USDT) хаагддаг → бот автоматаар **PAXG/USDT** (data-api.binance.vision) ашиглана. Үнэ XAUUSD-ээс бага зэрэг зөрж болно.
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
- Энэ бот зөвхөн **мэдэгдэл** илгээнэ, арилжаа автоматаар нээхгүй. Өнгөрсөн үр дүн ирээдүйн баталгаа биш.
