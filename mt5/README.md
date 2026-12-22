# MT5 DEMO данс холбох (OT_Bridge + OT_Feed)

```
MT5 (OT_Feed) ──1м лаа──▶ Бот (GitHub Actions) ──signals.csv──▶ MT5 (OT_Bridge) ──▶ DEMO арилжаа
```

- **OT_Feed**: MT5-ийн үнийг бот руу илгээнэ, арилжаа хийхгүй. Бот брокерын яг ижил үнээр шинжилж, минут тутам ажиллана.
- **OT_Bridge**: ботын дохиогоор DEMO дансанд арилжаална. REAL данс дээр асахгүй (`InpAllowReal = false`).

## Суулгах (нэг удаа)

1. **DEMO данс.** MT5 → **File → Open an Account** → брокероо сонгоод **Open a demo account**, төрөл нь **Hedging**. Байгаа demo данс бол **File → Login to Trade Account**.
2. **Файл.** MT5 → **File → Open Data Folder** → `MQL5\Experts\` дотор `OT_Bridge.mq5`, `OT_Feed.mq5` хоёрыг хуулна.
3. **Compile.** **F4** (MetaEditor) → файл тус бүрийг нээж **F7**. "0 errors" гарах ёстой. Алдаа гарвал тэр мөрийг хуулж ирүүлээрэй.
4. **Зөвшөөрөл.** **Tools → Options → Expert Advisors** → ✅ *Allow algorithmic trading*, ✅ *Allow WebRequest for listed URL* → `https://api.github.com` (хоёр EA-д нэг хаяг хангалттай).
5. **OT_Feed.** Алтны (XAUUSD / GOLD) chart нээж **OT_Feed**-ийг чирнэ → Inputs → `InpToken` = cron-job.org-д хэрэглэсэн GitHub token.
6. **OT_Bridge.** Алтны **хоёр дахь** chart нээж **OT_Bridge**-ийг чирнэ → Common → ✅ *Allow Algo Trading* → Inputs → `InpToken` = мөн тэр token.
7. Toolbar-ын **Algo Trading** товч ногоон байна. OT_Bridge-ийн chart-ын зүүн дээд буланд `DEMO`, `✅ Ажиллаж байна` гарвал холбогдсон.

Token-ыг чатад бүү бич. MT5 асаалттай үед л ажиллана. 24/7 бол Windows VPS эсвэл MQL5 Virtual Hosting хэрэгтэй.

## Арилжааны дүрэм (paper данстай ижил)

| | OT Setup, 2 оролт (1м, 5м, 15м) | A+ Setup, шилжүүлэгчийн эхэнд entry (1м) |
|---|---|---|
| Оролт | 1-ийн цэг + Entry Zone, limit | Market, лаа хаагдсанаас хойш ≤ 3 мин |
| SL | Ш0, нийт алдагдал ≤ $50 | Ш0, алдагдал ≤ $30 |
| Ашиг | TP2 дээр ашгийн 70%, TP3 дээр үлдсэн (нийт $100 хүртэл) | $90-ээс давсны дараа 5м лаа эсрэг хаагдахад |
| BE | TP1 хүрвэл entry + $1 | Ашиг ≈ $30 болж 1м лаа хаагдвал entry ± $0.3 |
| Хаах | Том цагийн лаа хаагдахаас 5 сек өмнө | 3 хоног |

Шүүлтүүр (нөхцөл, чиглэл, богино шилжүүлэгч), мэдээ, амралтын өдрийн дүрмийг бот талд paper-ийн кодоор шалгана. Paper-ийн дүрэм өөрчлөгдвөл lot, түвшин, шүүлтүүр MT5-д автоматаар дагана. BE, том цагийн лаа, 5м лааны гаралтыг EA өөрөө брокерын үнээр хянадаг тул бот тасарсан ч ажиллана (MT5 асаалттай байх ёстой). SL үргэлж брокерын сервер дээр байна.

**Paper-аас зөрөх шалтгаан:** дохио ойролцоогоор 1 минут хоцорно. 1м дээр хурдан хүрсэн entry-г EA амжихгүй байж болно. Үнэ entry-ээс холдсон бол араас нь орохгүй. Spread, slippage брокероос хамаарна.

## Inputs

| Нэр | Анхдагч | Тайлбар |
|---|---|---|
| `InpToken` | — | GitHub token. Хоосон бол дохиог 65 сек тутам татна |
| `InpPollSec` | 15 | Дохио татах давтамж (token-той үед) |
| `InpOT` / `InpSE` | true | OT Setup / A+ Setup-ыг арилжаалах эсэх |
| `InpLotMult` | 1.0 | Lot үржүүлэгч (0.5 = хагас эрсдэл) |
| `InpMaxLot` | 0.5 | Нэг захиалгын lot-ын дээд хязгаар |
| `InpMaxSetups` / `InpMaxSE` | 3 / 3 | Нэг дор нээлттэй арилжаа |
| `InpOffset` | 0 | Брокер − ботын үнэ. OT_Feed ажиллаж байвал 0 |
| `InpMaxSlip` | 0.5 | Limit амжаагүй үед entry-ээс зөвшөөрөх зай ($) |
| `InpSeSlipPct` | 20 | A+ Setup: үнэ SL-ийн зайн ийм %-иас холдсон бол орохгүй |
| `InpDailyLossUsd` / `InpDailyLossPct` | 600 / 30 | Өдрийн алдагдлын хязгаар, аль түрүүлж хүрсэн нь |
| `InpStaleMin` | 10 | Бот ийм удаан чимээгүй бол limit-үүдийг цуцална |

## Зогсоох

1. MT5-ийн **Algo Trading** товчийг унтраана. Шинэ захиалга зогсоно, тавьсан limit болон SL/TP брокер дээр үлдэнэ.
2. OT_Bridge-ийн Inputs → `InpKill = true`: limit цуцалж, позицийг хаана.
3. Хаанаас ч: GitHub → Settings → Secrets and variables → Actions → Variables → `MT5_KILL` = `1` (буцаах: `0`).

## GitHub Variables

| Variable | Анхдагч | Тайлбар |
|---|---|---|
| `MT5_ENABLED` | асаалттай | `0` = дохио илгээхгүй |
| `MT5_TFS` | paper-ийн хүрээ | Жишээ `5m,15m` |
| `MT5_SE` | асаалттай | `0` = A+ Setup-ыг MT5-д илгээхгүй |
| `MT5_KILL` | `0` | Алсын kill-switch |
| `MT5_EXP_MIN` | 10 | Дохионы хүчинтэй хугацаа (мин) |

## Алдаа

| Chart дээрх бичиг | Шийдэл |
|---|---|
| WebRequest зөвшөөрөгдөөгүй | 4-р алхам |
| HTTP 401 | Token буруу эсвэл хугацаа дууссан |
| HTTP 403 / 429 | `InpToken` оруулна |
| HTTP 404 | Энэ PR `main`-д ороогүй эсвэл бот хараахан ажиллаагүй |
| Hedging данс шаардлагатай | Demo дансаа Hedging төрлөөр нээнэ |
| Дохио хуучирсан | Бот (GitHub Actions, cron-job.org) зогссон эсэхийг шалгана |
